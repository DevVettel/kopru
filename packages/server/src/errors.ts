import {
  KopruErrorJSONSchema,
  ServerError,
  isKopruError,
  type ErrorCategory,
  type KopruError,
  type KopruErrorCode,
} from '@kopru/core';
import { z } from 'zod';

/** Sunucunun hata yanıtlarında kullandığı HTTP durum kodları. */
export type ErrorHttpStatus = 400 | 401 | 402 | 404 | 409 | 413 | 422 | 500 | 501 | 502 | 504;

/**
 * Kategori → HTTP durum kodu tablosu (ARCHITECTURE §6.4). Koda özgü istisnalar
 * `CODE_HTTP_STATUS` tablosundadır; eşleme yalnızca bu iki tabloda yapılır.
 */
export const CATEGORY_HTTP_STATUS = {
  validation: 422,
  payment: 402,
  cargo: 422,
  provider: 502,
  network: 502,
  config: 500,
  server: 500,
} as const satisfies Record<ErrorCategory, ErrorHttpStatus>;

/** Kategorisinden farklı bir HTTP durum koduyla dönen hata kodları. */
export const CODE_HTTP_STATUS: Readonly<Partial<Record<KopruErrorCode, ErrorHttpStatus>>> = {
  WEBHOOK_SIGNATURE_INVALID: 401,
  NETWORK_TIMEOUT: 504,
  PROVIDER_CAPABILITY_NOT_SUPPORTED: 501,
  CARGO_SHIPMENT_NOT_FOUND: 404,
  CARGO_CANCELLATION_NOT_ALLOWED: 409,
  SERVER_UNAUTHORIZED: 401,
  SERVER_NOT_FOUND: 404,
  SERVER_MALFORMED_REQUEST: 400,
  SERVER_PAYLOAD_TOO_LARGE: 413,
  IDEMPOTENCY_KEY_CONFLICT: 422,
  IDEMPOTENCY_REQUEST_IN_PROGRESS: 409,
};

/**
 * Hatanın HTTP durum kodunu döner: önce koda özgü tablo, yoksa kategori tablosu.
 *
 * @param error - Köprü hatası
 */
export function httpStatusOf(error: Pick<KopruError, 'code' | 'category'>): ErrorHttpStatus {
  return CODE_HTTP_STATUS[error.code] ?? CATEGORY_HTTP_STATUS[error.category];
}

/** Hata zarfındaki hata nesnesi: `KopruError` JSON'u, `name` alanı olmadan. */
export const ErrorBodySchema = KopruErrorJSONSchema.omit({ name: true });

/** Sunucunun tüm hata yanıtlarının zarfı (ARCHITECTURE §6.4). */
export const ErrorEnvelopeSchema = z.object({
  error: ErrorBodySchema,
  /** İsteğin kimliği; `X-Request-Id` yanıt başlığıyla aynıdır. */
  requestId: z.string(),
});

/** Sunucunun hata yanıtı zarfı. */
export type ErrorEnvelope = z.infer<typeof ErrorEnvelopeSchema>;

/**
 * Köprü hatasını hata zarfına çevirir. `cause` ve yığın izi zarfa girmez.
 *
 * @param error - Köprü hatası
 * @param requestId - İsteğin kimliği
 */
export function toErrorEnvelope(error: KopruError, requestId: string): ErrorEnvelope {
  // `toJSON` çıktısı şemayla uyumludur; `parse` yalnızca `name` alanını ayıklar.
  return { error: ErrorBodySchema.parse(error.toJSON()), requestId };
}

/**
 * Beklenmeyen bir istisnayı Köprü hatasına çevirir. Köprü hatası değilse ayrıntı
 * dışarı sızdırılmaz; `SERVER_INTERNAL_ERROR` döner.
 *
 * @param error - Yakalanan değer
 */
export function toKopruError(error: unknown): KopruError {
  if (isKopruError(error)) return error;
  return new ServerError({
    code: 'SERVER_INTERNAL_ERROR',
    message: 'An unexpected error occurred while handling the request',
    cause: error,
  });
}
