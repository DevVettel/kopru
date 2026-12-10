import { createKopruError, type KopruError, type KopruErrorCode } from '@kopru/core';

/** Sağlayıcı kimliği; hatalarda `provider` alanına yazılır. */
export const PAYTR_PROVIDER_ID = 'paytr';

/**
 * İade API'si (`/odeme/iade`) `err_no` → Köprü hata kodu. Kaynak: dev.paytr.com "Hata Kodları".
 * Tabloda olmayan kodlar ve `status: "failed"` (sipariş bulunamadı) `PAYMENT_REFUND_FAILED` olur.
 */
export const PAYTR_REFUND_ERROR_MAP: ReadonlyMap<string, KopruErrorCode> = new Map([
  ['000', 'PROVIDER_UNAVAILABLE'],
  ['001', 'PROVIDER_AUTHENTICATION_FAILED'],
  ['002', 'VALIDATION_FAILED'],
  ['003', 'VALIDATION_FAILED'],
  ['004', 'PROVIDER_AUTHENTICATION_FAILED'],
  ['005', 'PAYMENT_REFUND_FAILED'],
  ['006', 'PAYMENT_REFUND_FAILED'],
  ['007', 'PAYMENT_REFUND_FAILED'],
  ['008', 'PAYMENT_REFUND_FAILED'],
  ['009', 'PAYMENT_REFUND_FAILED'],
  ['010', 'PAYMENT_REFUND_FAILED'],
  ['011', 'PAYMENT_REFUND_FAILED'],
]);

/** Durum sorgu (`/odeme/durum-sorgu`) `err_no` değerleri. */
export const PAYTR_STATUS_NOT_FOUND = '004';

const STATUS_ERROR_MAP: ReadonlyMap<string, KopruErrorCode> = new Map([
  ['001', 'PROVIDER_AUTHENTICATION_FAILED'],
  ['002', 'VALIDATION_FAILED'],
  ['003', 'PROVIDER_AUTHENTICATION_FAILED'],
]);

/**
 * Bildirimdeki `failed_reason_code` → Köprü hata kodu. Kaynak: Direkt API 2. adım.
 * Tabloda olmayan kodlar `PROVIDER_UNEXPECTED_RESPONSE` olur.
 */
export const PAYTR_FAILED_REASON_MAP: ReadonlyMap<string, KopruErrorCode> = new Map([
  ['0', 'PAYMENT_CARD_DECLINED'],
  ['1', 'PAYMENT_THREEDS_FAILED'],
  ['2', 'PAYMENT_THREEDS_FAILED'],
  ['3', 'PAYMENT_FRAUD_SUSPECTED'],
  ['6', 'PAYMENT_THREEDS_FAILED'],
  ['8', 'PAYMENT_INSTALLMENT_NOT_AVAILABLE'],
  ['9', 'PAYMENT_CARD_DECLINED'],
  ['10', 'PAYMENT_THREEDS_FAILED'],
  ['11', 'PAYMENT_FRAUD_SUSPECTED'],
  ['99', 'PROVIDER_UNEXPECTED_RESPONSE'],
]);

/** Bildirimdeki başarısızlık nedenini Köprü hata koduna çevirir. */
export function mapPaytrFailedReason(code: string | undefined): KopruErrorCode {
  return (
    (code === undefined ? undefined : PAYTR_FAILED_REASON_MAP.get(code)) ??
    'PROVIDER_UNEXPECTED_RESPONSE'
  );
}

/** Hatanın döndüğü PayTR servisi. */
export type PaytrEndpointKind = 'status' | 'refund' | 'bin' | 'installmentRates';

/** İşlemin yapıldığı bağlam; aynı servis hatası bağlama göre farklı eşlenir. */
export type PaytrOperationKind = 'threeDS' | 'refund' | 'installments';

/** PayTR'nin başarısız JSON yanıtının alanları. */
export interface PaytrFailure {
  /** `error` veya `failed`. */
  status: string;
  errNo?: string | undefined;
  errMsg?: string | undefined;
}

function resolveCode(
  endpoint: PaytrEndpointKind,
  operation: PaytrOperationKind,
  failure: PaytrFailure,
): KopruErrorCode {
  switch (endpoint) {
    case 'refund':
      if (failure.errNo === undefined) return 'PAYMENT_REFUND_FAILED';
      return PAYTR_REFUND_ERROR_MAP.get(failure.errNo) ?? 'PAYMENT_REFUND_FAILED';
    case 'status': {
      const mapped = failure.errNo === undefined ? undefined : STATUS_ERROR_MAP.get(failure.errNo);
      if (mapped !== undefined) return mapped;
      if (operation === 'refund') return 'PAYMENT_REFUND_FAILED';
      // Başarısız veya henüz sonuçlanmamış ödemede durum sorgu `004` döner.
      if (failure.errNo === PAYTR_STATUS_NOT_FOUND) return 'PAYMENT_THREEDS_FAILED';
      return 'PROVIDER_UNEXPECTED_RESPONSE';
    }
    case 'bin':
      // Tanınmayan BIN (örn. yurt dışı kartı) `status: "failed"` ile döner.
      return failure.status === 'failed' ? 'PAYMENT_INVALID_CARD' : 'PROVIDER_UNEXPECTED_RESPONSE';
    case 'installmentRates':
      return 'PROVIDER_UNEXPECTED_RESPONSE';
  }
}

/**
 * PayTR'nin başarısız JSON yanıtını standart `KopruError`'a çevirir. Saf fonksiyondur.
 *
 * PayTR hata numaraları servise özgüdür (örn. `004` iadede "geçersiz token", durum sorguda
 * "işlem bulunamadı" demektir); bu yüzden eşleme servis ve işlem bağlamına göre yapılır.
 *
 * @param endpoint - Hatayı dönen servis
 * @param operation - Servisin çağrıldığı Köprü işlemi
 * @param failure - Yanıttaki `status`, `err_no`, `err_msg`
 */
export function mapPaytrError(
  endpoint: PaytrEndpointKind,
  operation: PaytrOperationKind,
  failure: PaytrFailure,
): KopruError {
  const code = resolveCode(endpoint, operation, failure);
  const label = [failure.status, failure.errNo].filter((part) => part !== undefined).join(' ');
  return createKopruError({
    code,
    message: `PayTR ${endpoint} request failed with ${label}`,
    provider: PAYTR_PROVIDER_ID,
    ...(failure.errNo === undefined ? {} : { providerCode: failure.errNo }),
    ...(failure.errMsg === undefined ? {} : { providerMessage: failure.errMsg }),
    details: { endpoint },
  });
}
