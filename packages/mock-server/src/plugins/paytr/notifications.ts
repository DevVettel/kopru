import { hmac } from '@kopru/core';

/** `createPaytrMockNotification` girdisi. */
export interface PaytrMockNotificationInput {
  /** Sipariş numarası (`merchant_oid`). */
  merchantOid: string;
  /** Varsayılan `success`. */
  status?: 'success' | 'failed';
  /** Tahsil edilen toplam, kuruş (100 ile çarpılmış). Başarısız bildirimde `0` gönderilir. */
  totalAmount: number;
  /** Sipariş tutarı, kuruş. Varsayılan `totalAmount`. */
  paymentAmount?: number;
  /** Varsayılan `TL`. */
  currency?: string;
  /** Varsayılan `0` (tek çekim). */
  installmentCount?: number;
  failedReasonCode?: string;
  failedReasonMsg?: string;
  /** İmzalama bilgileri (mock için `PAYTR_MOCK_MERCHANT_KEY` / `PAYTR_MOCK_MERCHANT_SALT`). */
  merchantKey: string;
  merchantSalt: string;
}

/** Sağlayıcı paketine verilecek bildirim isteği. */
export interface PaytrMockNotification {
  headers: Record<string, string>;
  body: string;
}

/**
 * PayTR'nin Bildirim URL'ine gönderdiği form POST'unu taklit eden imzalı istek üretir. Hash,
 * sağlayıcı paketinden bağımsız olarak dokümandaki formülle hesaplanır:
 * `base64(HMAC-SHA256(merchant_key, merchant_oid + merchant_salt + status + total_amount))`.
 */
export function createPaytrMockNotification(
  input: PaytrMockNotificationInput,
): PaytrMockNotification {
  const status = input.status ?? 'success';
  const totalAmount = status === 'success' ? String(input.totalAmount) : '0';
  const hash = hmac(
    'sha256',
    input.merchantKey,
    `${input.merchantOid}${input.merchantSalt}${status}${totalAmount}`,
    'base64',
  );
  const fields: Record<string, string> = {
    merchant_oid: input.merchantOid,
    status,
    total_amount: totalAmount,
    hash,
    test_mode: '1',
    payment_type: 'card',
    currency: input.currency ?? 'TL',
    payment_amount: String(input.paymentAmount ?? input.totalAmount),
    installment_count: String(input.installmentCount ?? 0),
    ...(status === 'failed'
      ? {
          failed_reason_code: input.failedReasonCode ?? '0',
          failed_reason_msg: input.failedReasonMsg ?? 'İşlem başarısız',
        }
      : {}),
  };
  return {
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams(fields).toString(),
  };
}
