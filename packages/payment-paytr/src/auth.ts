import { hmac } from '@kopru/core';
import type { PaytrConfig } from './config.js';

/** Token üretiminde kullanılan mağaza bilgileri. */
export type PaytrCredentials = Pick<PaytrConfig, 'merchantId' | 'merchantKey' | 'merchantSalt'>;

/**
 * PayTR token'ı: `base64(HMAC-SHA256(merchant_key, mesaj))`. Mesajın içeriği ve sırası
 * uç noktaya göre değişir; aşağıdaki fonksiyonlar dokümandaki formülleri uygular.
 */
export function paytrToken(merchantKey: string, message: string): string {
  return hmac('sha256', merchantKey, message, 'base64');
}

/** Direkt API ödeme formunun token'ına giren alanlar. */
export interface PaytrPaymentTokenFields {
  user_ip: string;
  merchant_oid: string;
  email: string;
  payment_amount: string;
  payment_type: string;
  installment_count: string;
  currency: string;
  test_mode: string;
  non_3d: string;
}

/**
 * Ödeme formu token'ı:
 * `merchant_id + user_ip + merchant_oid + email + payment_amount + payment_type +
 * installment_count + currency + test_mode + non_3d + merchant_salt`.
 */
export function createPaymentToken(
  credentials: PaytrCredentials,
  fields: PaytrPaymentTokenFields,
): string {
  const message = [
    credentials.merchantId,
    fields.user_ip,
    fields.merchant_oid,
    fields.email,
    fields.payment_amount,
    fields.payment_type,
    fields.installment_count,
    fields.currency,
    fields.test_mode,
    fields.non_3d,
    credentials.merchantSalt,
  ].join('');
  return paytrToken(credentials.merchantKey, message);
}

/** Bildirim hash'i: `merchant_oid + merchant_salt + status + total_amount`. */
export function createNotificationHash(
  credentials: Pick<PaytrCredentials, 'merchantKey' | 'merchantSalt'>,
  fields: { merchant_oid: string; status: string; total_amount: string },
): string {
  return paytrToken(
    credentials.merchantKey,
    `${fields.merchant_oid}${credentials.merchantSalt}${fields.status}${fields.total_amount}`,
  );
}

/** İade token'ı: `merchant_id + merchant_oid + return_amount + merchant_salt`. */
export function createRefundToken(
  credentials: PaytrCredentials,
  merchantOid: string,
  returnAmount: string,
): string {
  return paytrToken(
    credentials.merchantKey,
    `${credentials.merchantId}${merchantOid}${returnAmount}${credentials.merchantSalt}`,
  );
}

/** Durum sorgu token'ı: `merchant_id + merchant_oid + merchant_salt`. */
export function createStatusToken(credentials: PaytrCredentials, merchantOid: string): string {
  return paytrToken(
    credentials.merchantKey,
    `${credentials.merchantId}${merchantOid}${credentials.merchantSalt}`,
  );
}

/** BIN sorgu token'ı: `bin_number + merchant_id + merchant_salt`. */
export function createBinToken(credentials: PaytrCredentials, binNumber: string): string {
  return paytrToken(
    credentials.merchantKey,
    `${binNumber}${credentials.merchantId}${credentials.merchantSalt}`,
  );
}

/** Taksit oranları token'ı: `merchant_id + request_id + merchant_salt`. */
export function createInstallmentRatesToken(
  credentials: PaytrCredentials,
  requestId: string,
): string {
  return paytrToken(
    credentials.merchantKey,
    `${credentials.merchantId}${requestId}${credentials.merchantSalt}`,
  );
}
