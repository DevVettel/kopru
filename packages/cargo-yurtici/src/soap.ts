import {
  buildSoapEnvelope,
  callSoapOperation,
  type KopruError,
  type ProviderContext,
  type Result,
} from '@kopru/core';
import type { z } from 'zod';
import type { YurticiConfig } from './config.js';
import { YURTICI_PROVIDER_ID } from './errors.js';

/** Gönderi web servisinin XML namespace'i (`NOTES.md` §2). */
export const YURTICI_NAMESPACE = 'http://yurticikargo.com.tr/ShippingOrderDispatcherServices';

/** Kullanılan SOAP operasyonları. */
export type YurticiOperation = 'createShipment' | 'cancelShipment' | 'queryShipment';

/** `callYurtici` seçenekleri. */
export interface YurticiCall<S extends z.ZodType> {
  operation: YurticiOperation;
  /** Operasyon elemanının alt alanları (kimlik bilgileri hariç; onlar otomatik eklenir). */
  fields: Record<string, unknown>;
  /** `<operation>Response` elemanının içeriğinin şeması. */
  responseSchema: S;
  /** İstek tekrar edilebilir mi? Yalnızca okuma işlemlerinde `true` verilir. */
  idempotent?: boolean;
}

/**
 * Operasyonun SOAP zarfını oluşturur. Kimlik bilgileri her operasyonun gövdesinde gider;
 * `queryShipment` dil alanı için `wsLanguage`, diğerleri `userLanguage` kullanır.
 */
export function buildYurticiEnvelope(
  config: Pick<YurticiConfig, 'username' | 'password' | 'language'>,
  operation: YurticiOperation,
  fields: Record<string, unknown>,
): string {
  const languageField = operation === 'queryShipment' ? 'wsLanguage' : 'userLanguage';
  return buildSoapEnvelope({
    namespaces: { ship: YURTICI_NAMESPACE },
    body: {
      [`ship:${operation}`]: {
        wsUserName: config.username,
        wsPassword: config.password,
        [languageField]: config.language,
        ...fields,
      },
    },
  });
}

/**
 * Yurtiçi web servisine SOAP isteği gönderir ve yanıt gövdesini doğrular. Taşıma ve
 * hata eşlemesi core'daki `callSoapOperation` ile yapılır; iş hataları (`outFlag`,
 * `errCode`) operasyonun kendisinde yorumlanır.
 */
export function callYurtici<S extends z.ZodType>(
  config: YurticiConfig,
  ctx: ProviderContext,
  call: YurticiCall<S>,
): Promise<Result<z.output<S>, KopruError>> {
  return callSoapOperation(ctx, {
    provider: YURTICI_PROVIDER_ID,
    providerName: 'Yurtiçi',
    url: config.endpoint,
    operation: call.operation,
    envelope: buildYurticiEnvelope(config, call.operation, call.fields),
    soapAction: '""',
    responseSchema: call.responseSchema,
    idempotent: call.idempotent ?? false,
  });
}
