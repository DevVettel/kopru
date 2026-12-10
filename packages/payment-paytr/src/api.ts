import {
  ProviderError,
  err,
  ok,
  toValidationIssues,
  type KopruError,
  type ProviderContext,
  type Result,
} from '@kopru/core';
import type { z } from 'zod';
import type { PaytrConfig } from './config.js';
import {
  PAYTR_PROVIDER_ID,
  mapPaytrError,
  type PaytrEndpointKind,
  type PaytrOperationKind,
} from './errors.js';
import { PaytrEnvelopeSchema } from './schemas/response.js';

/** PayTR uç noktaları. */
export const PAYTR_PATHS = {
  payment: '/odeme',
  status: '/odeme/durum-sorgu',
  refund: '/odeme/iade',
  bin: '/odeme/api/bin-detail',
  installmentRates: '/odeme/taksit-oranlari',
} as const;

/** `callPaytr` seçenekleri. */
export interface PaytrCall<S extends z.ZodType> {
  endpoint: PaytrEndpointKind;
  /** Hata eşleme bağlamı. */
  operation: PaytrOperationKind;
  /** `application/x-www-form-urlencoded` olarak gönderilecek alanlar (`paytr_token` dahil). */
  fields: Readonly<Record<string, string>>;
  /** Başarılı (`status: "success"`) yanıtın şeması. */
  responseSchema: S;
}

const PATHS_BY_ENDPOINT: Readonly<Record<PaytrEndpointKind, string>> = {
  status: PAYTR_PATHS.status,
  refund: PAYTR_PATHS.refund,
  bin: PAYTR_PATHS.bin,
  installmentRates: PAYTR_PATHS.installmentRates,
};

/** Yalnızca okuma yapan servisler güvenle tekrar denenebilir. */
const IDEMPOTENT_ENDPOINTS: ReadonlySet<PaytrEndpointKind> = new Set([
  'status',
  'bin',
  'installmentRates',
]);

function parseJson(text: string): unknown {
  try {
    const value: unknown = JSON.parse(text);
    return value;
  } catch {
    return undefined;
  }
}

function unexpected(message: string, details?: Record<string, unknown>): ProviderError {
  return new ProviderError({
    code: 'PROVIDER_UNEXPECTED_RESPONSE',
    message,
    provider: PAYTR_PROVIDER_ID,
    ...(details === undefined ? {} : { details }),
  });
}

/**
 * PayTR servislerine form gövdeli POST isteği gönderir ve JSON yanıtı doğrular
 * (ARCHITECTURE.md §4.3, adım 4–5).
 *
 * - Ağ hataları `NetworkError` olarak döner. Yalnızca okuma servisleri yeniden denenir.
 * - JSON olmayan 5xx yanıtlar `PROVIDER_UNAVAILABLE`, diğer çözülemeyen yanıtlar
 *   `PROVIDER_UNEXPECTED_RESPONSE` olur.
 * - `status` `success` değilse hata, servis ve işleme göre eşlenir (`mapPaytrError`).
 */
export async function callPaytr<S extends z.ZodType>(
  config: PaytrConfig,
  ctx: ProviderContext,
  call: PaytrCall<S>,
): Promise<Result<z.output<S>, KopruError>> {
  const path = PATHS_BY_ENDPOINT[call.endpoint];
  const response = await ctx.http.request({
    method: 'POST',
    url: `${config.baseUrl}${path}`,
    headers: {
      'Content-Type': 'application/x-www-form-urlencoded',
      Accept: 'application/json',
    },
    body: new URLSearchParams(call.fields).toString(),
    idempotent: IDEMPOTENT_ENDPOINTS.has(call.endpoint),
    ...(ctx.signal === undefined ? {} : { signal: ctx.signal }),
  });
  if (!response.ok) return response;

  const { status } = response.value;
  const json = parseJson(response.value.body);
  const envelope = PaytrEnvelopeSchema.safeParse(json);
  if (!envelope.success) {
    if (status >= 500) {
      return err(
        new ProviderError({
          code: 'PROVIDER_UNAVAILABLE',
          message: `PayTR responded with HTTP ${String(status)}`,
          provider: PAYTR_PROVIDER_ID,
        }),
      );
    }
    return err(unexpected(`PayTR returned an unrecognized response (HTTP ${String(status)})`));
  }

  if (envelope.data.status !== 'success') {
    return err(
      mapPaytrError(call.endpoint, call.operation, {
        status: envelope.data.status,
        errNo: envelope.data.err_no,
        errMsg: envelope.data.err_msg,
      }),
    );
  }

  const parsed = call.responseSchema.safeParse(json);
  if (!parsed.success) {
    return err(
      unexpected(`PayTR response for ${path} did not match the expected schema`, {
        issues: toValidationIssues(parsed.error),
      }),
    );
  }
  return ok(parsed.data);
}
