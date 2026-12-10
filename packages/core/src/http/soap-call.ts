import type { z } from 'zod';
import { ProviderError, type KopruError } from '../errors/kopru-error.js';
import { toValidationIssues } from '../errors/from-zod.js';
import type { ProviderContext } from '../provider/context.js';
import { err, ok, type Result } from '../result/result.js';
import { parseSoapEnvelope, type SoapVersion } from '../utils/xml.js';

const CONTENT_TYPES: Record<SoapVersion, string> = {
  '1.1': 'text/xml; charset=utf-8',
  '1.2': 'application/soap+xml; charset=utf-8',
};

/** `callSoapOperation` seçenekleri. */
export interface SoapOperationCall<S extends z.ZodType> {
  /** Hatalara yazılacak sağlayıcı kimliği (örn. `yurtici`). */
  provider: string;
  /** Hata mesajlarında kullanılacak görünen ad (örn. `Yurtiçi`). */
  providerName: string;
  /** Servis adresi. */
  url: string;
  /** Operasyon adı; hata mesajlarında ve varsayılan yanıt elemanı adında kullanılır. */
  operation: string;
  /** `buildSoapEnvelope` ile üretilmiş istek zarfı. */
  envelope: string;
  /** SOAP 1.1 `SOAPAction` başlığının değeri (tırnaklar dâhil, örn. `"http://tempuri.org/X"`). */
  soapAction: string;
  /** Gövdede doğrulanacak yanıt elemanının adı. Varsayılan: `<operation>Response`. */
  responseElement?: string;
  /** Yanıt elemanının içeriğinin şeması. */
  responseSchema: S;
  /** İstek tekrar edilebilir mi? Yalnızca okuma işlemlerinde `true` verilir. */
  idempotent?: boolean;
  /** Varsayılan: `1.1`. */
  version?: SoapVersion;
}

/** Hataya eklenecek, sağlayıcıdan gelen ek bilgiler. */
interface ErrorExtra {
  providerCode?: string | undefined;
  providerMessage?: string | undefined;
  details?: Readonly<Record<string, unknown>> | undefined;
}

function providerError(
  provider: string,
  code: 'PROVIDER_UNAVAILABLE' | 'PROVIDER_UNEXPECTED_RESPONSE',
  message: string,
  extra: ErrorExtra = {},
): ProviderError {
  return new ProviderError({
    code,
    message,
    provider,
    ...(extra.providerCode === undefined ? {} : { providerCode: extra.providerCode }),
    ...(extra.providerMessage === undefined ? {} : { providerMessage: extra.providerMessage }),
    ...(extra.details === undefined ? {} : { details: { ...extra.details } }),
  });
}

/**
 * Bir SOAP operasyonunu çağırır ve yanıt elemanını Zod şemasıyla doğrular
 * (ARCHITECTURE.md §4.3). SOAP tabanlı sağlayıcıların ortak taşıma katmanıdır.
 *
 * - Ağ hataları `NetworkError` olarak döner.
 * - SOAP Fault, sağlayıcının hata kodu ve mesajı korunarak `PROVIDER_UNEXPECTED_RESPONSE` olur.
 * - SOAP zarfı olmayan 5xx yanıtlar `PROVIDER_UNAVAILABLE`, diğer çözülemeyen yanıtlar
 *   `PROVIDER_UNEXPECTED_RESPONSE` olur.
 * - İş hataları (sonuç kodları) burada değil, sağlayıcının mapper'larında yorumlanır.
 *
 * @param ctx - Sağlayıcı bağlamı; istek `ctx.http` üzerinden (maskeli log ile) gönderilir
 * @param call - Operasyon, zarf ve yanıt şeması
 * @returns Doğrulanmış yanıt elemanı veya standart Köprü hatası
 */
export async function callSoapOperation<S extends z.ZodType>(
  ctx: ProviderContext,
  call: SoapOperationCall<S>,
): Promise<Result<z.output<S>, KopruError>> {
  const version = call.version ?? '1.1';
  const headers: Record<string, string> = {
    'Content-Type': CONTENT_TYPES[version],
    Accept: version === '1.1' ? 'text/xml' : 'application/soap+xml',
  };
  if (version === '1.1') headers.SOAPAction = call.soapAction;

  const response = await ctx.http.request({
    method: 'POST',
    url: call.url,
    headers,
    body: call.envelope,
    idempotent: call.idempotent ?? false,
    ...(ctx.signal === undefined ? {} : { signal: ctx.signal }),
  });
  if (!response.ok) return response;

  const { status, body } = response.value;
  const envelope = parseSoapEnvelope(body);
  if (!envelope.ok) {
    const fault = envelope.error.details?.fault;
    if (fault === undefined && status >= 500) {
      return err(
        providerError(
          call.provider,
          'PROVIDER_UNAVAILABLE',
          `${call.providerName} responded with HTTP ${String(status)}`,
        ),
      );
    }
    return err(
      providerError(
        call.provider,
        'PROVIDER_UNEXPECTED_RESPONSE',
        `${call.providerName} ${call.operation} failed: ${envelope.error.message}`,
        envelope.error,
      ),
    );
  }

  const element = call.responseElement ?? `${call.operation}Response`;
  const parsed = call.responseSchema.safeParse(envelope.value.body[element]);
  if (!parsed.success) {
    return err(
      providerError(
        call.provider,
        'PROVIDER_UNEXPECTED_RESPONSE',
        `${call.providerName} ${call.operation} response did not match the expected schema`,
        { details: { issues: toValidationIssues(parsed.error) } },
      ),
    );
  }
  return ok(parsed.data);
}
