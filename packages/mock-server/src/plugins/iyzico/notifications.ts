import { hmac } from '@kopru/core';

/** `createIyzicoMockNotification` girdisi (doğrudan API biçimi). */
export interface IyzicoMockNotificationInput {
  /** Ödeme kimliği (`paymentId`). */
  paymentId: string;
  /** Sipariş numarası (`paymentConversationId`). */
  paymentConversationId: string;
  /** Varsayılan `SUCCESS`. */
  status?: string;
  /** Varsayılan `API_AUTH`. */
  iyziEventType?: string;
  /** Olay zamanı (epoch ms). Varsayılan `Date.now()`. */
  iyziEventTime?: number;
  /** İmzalama anahtarı (mock için `IYZICO_MOCK_SECRET_KEY`). */
  secretKey: string;
}

/** Sağlayıcı paketine verilecek webhook isteği. */
export interface IyzicoMockNotification {
  headers: Record<string, string>;
  body: string;
}

/**
 * iyzico'nun doğrudan API webhook'unu taklit eden imzalı istek üretir. İmza, sağlayıcı
 * paketinden bağımsız olarak dokümandaki formülle hesaplanır:
 * `hex(HMAC-SHA256(secretKey, secretKey + iyziEventType + paymentId + paymentConversationId + status))`.
 */
export function createIyzicoMockNotification(
  input: IyzicoMockNotificationInput,
): IyzicoMockNotification {
  const status = input.status ?? 'SUCCESS';
  const iyziEventType = input.iyziEventType ?? 'API_AUTH';
  const payload = {
    paymentConversationId: input.paymentConversationId,
    merchantId: 'mock-merchant',
    paymentId: input.paymentId,
    status,
    iyziReferenceCode: `mock-ref-${input.paymentId}`,
    iyziEventType,
    iyziEventTime: input.iyziEventTime ?? Date.now(),
    iyziPaymentId: Number(input.paymentId),
  };
  const signature = hmac(
    'sha256',
    input.secretKey,
    `${input.secretKey}${iyziEventType}${input.paymentId}${input.paymentConversationId}${status}`,
    'hex',
  );
  return {
    headers: { 'Content-Type': 'application/json', 'X-IYZ-SIGNATURE-V3': signature },
    body: JSON.stringify(payload),
  };
}
