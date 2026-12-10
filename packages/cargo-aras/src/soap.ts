import {
  buildSoapEnvelope,
  callSoapOperation,
  type KopruError,
  type ProviderContext,
  type Result,
} from '@kopru/core';
import type { z } from 'zod';
import type { ArasConfig } from './config.js';
import { ARAS_PROVIDER_ID } from './errors.js';

/** ASMX servisinin hedef namespace'i; `SOAPAction` değerleri de bununla başlar (`NOTES.md` §2). */
export const ARAS_NAMESPACE = 'http://tempuri.org/';

/** Kullanılan SOAP operasyonları. */
export type ArasOperation =
  | 'SetOrder'
  | 'CancelDispatch'
  | 'GetOrderWithIntegrationCode'
  | 'GetCargoInfo'
  | 'GetCargoTransaction';

/** `callAras` seçenekleri. */
export interface ArasCall<S extends z.ZodType> {
  operation: ArasOperation;
  /**
   * Operasyon elemanının alt alanları (kimlik bilgileri dâhil). Aras operasyonları kullanıcı
   * adı alanını farklı yazar (`userName` / `username`); bu yüzden alanlar çağıran tarafta kurulur.
   */
  fields: Record<string, unknown>;
  /** `<operation>Response` elemanının içeriğinin şeması. */
  responseSchema: S;
  /** İstek tekrar edilebilir mi? Yalnızca okuma işlemlerinde `true` verilir. */
  idempotent?: boolean;
}

/**
 * Operasyonun SOAP 1.1 zarfını oluşturur. ASMX servisleri `elementFormDefault="qualified"`
 * olduğundan alt elemanlar da hedef namespace'te olmalıdır; bu, operasyon elemanına
 * varsayılan namespace (`xmlns`) yazılarak sağlanır.
 */
export function buildArasEnvelope(
  operation: ArasOperation,
  fields: Record<string, unknown>,
): string {
  return buildSoapEnvelope({
    body: { [operation]: { '@_xmlns': ARAS_NAMESPACE, ...fields } },
  });
}

/**
 * Aras web servisine SOAP isteği gönderir ve `<operation>Response` elemanını doğrular. Taşıma
 * ve hata eşlemesi core'daki `callSoapOperation` ile yapılır; iş hataları (`ResultCode`)
 * operasyonun kendisinde yorumlanır.
 */
export function callAras<S extends z.ZodType>(
  config: Pick<ArasConfig, 'endpoint'>,
  ctx: ProviderContext,
  call: ArasCall<S>,
): Promise<Result<z.output<S>, KopruError>> {
  return callSoapOperation(ctx, {
    provider: ARAS_PROVIDER_ID,
    providerName: 'Aras',
    url: config.endpoint,
    operation: call.operation,
    envelope: buildArasEnvelope(call.operation, call.fields),
    soapAction: `"${ARAS_NAMESPACE}${call.operation}"`,
    responseSchema: call.responseSchema,
    idempotent: call.idempotent ?? false,
  });
}
