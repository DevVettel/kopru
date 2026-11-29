import {
  ProviderError,
  ValidationError,
  err,
  formatIstanbulDateTime,
  ok,
  toValidationIssues,
  verifyHmacSignature,
  type KopruError,
  type NotificationAcknowledgement,
  type NotificationRequest,
  type PaymentNotificationResult,
  type PaymentNotificationStatus,
  type Result,
} from '@kopru/core';
import type { IyzicoConfig } from '../config.js';
import { IYZICO_PROVIDER_ID } from '../errors.js';
import { IyzicoNotificationSchema, type IyzicoNotification } from '../schemas/response.js';

/** iyzico webhook imzasının geldiği başlık (küçük harf). */
export const IYZICO_SIGNATURE_HEADER = 'x-iyz-signature-v3';

/** iyzico herhangi bir 2xx yanıtı kabul eder; aksi halde bildirimi tekrarlar. */
export const IYZICO_NOTIFICATION_ACKNOWLEDGEMENT: NotificationAcknowledgement = {
  status: 200,
  contentType: 'text/plain; charset=utf-8',
  body: 'OK',
};

/** Ödeme sonucu dışındaki (örn. temassız iade) olay tipleri bu sözleşmeyle taşınmaz. */
const UNSUPPORTED_EVENT_MARKER = 'REFUND';

/** Milisaniye ile saniye cinsinden zaman damgalarını ayırmak için eşik (2001-09-09). */
const MILLISECONDS_THRESHOLD = 1_000_000_000_000;

function invalidSignature(reason: string): ValidationError {
  return new ValidationError({
    code: 'WEBHOOK_SIGNATURE_INVALID',
    message: `iyzico notification signature is invalid: ${reason}`,
    provider: IYZICO_PROVIDER_ID,
  });
}

function parseJson(text: string): unknown {
  try {
    const value: unknown = JSON.parse(text);
    return value;
  } catch {
    return undefined;
  }
}

/**
 * İmzalanan metni bildirim biçimine göre üretir:
 * - Ortak ödeme sayfası (`token` var): `secretKey + iyziEventType + iyziPaymentId + token + paymentConversationId + status`
 * - Doğrudan API: `secretKey + iyziEventType + paymentId + paymentConversationId + status`
 */
export function iyzicoNotificationSigningString(
  secretKey: string,
  notification: IyzicoNotification,
): string | undefined {
  const { iyziEventType, paymentConversationId, status, token } = notification;
  if (token !== undefined) {
    if (notification.iyziPaymentId === undefined) return undefined;
    return `${secretKey}${iyziEventType}${notification.iyziPaymentId}${token}${paymentConversationId}${status}`;
  }
  if (notification.paymentId === undefined) return undefined;
  return `${secretKey}${iyziEventType}${notification.paymentId}${paymentConversationId}${status}`;
}

/**
 * `SUCCESS` → `succeeded`, `FAILURE` → `failed`. Ara durumlar (`INIT_THREEDS`,
 * `CALLBACK_THREEDS`, `INIT_APM` …) ve bilinmeyen değerler `pending` olur; hiçbir zaman başarı
 * olarak yorumlanmaz.
 */
function toStatus(status: string): PaymentNotificationStatus {
  if (status === 'SUCCESS') return 'succeeded';
  if (status === 'FAILURE') return 'failed';
  return 'pending';
}

function toOccurredAt(eventTime: number | undefined): string | undefined {
  if (eventTime === undefined) return undefined;
  return formatIstanbulDateTime(
    new Date(eventTime >= MILLISECONDS_THRESHOLD ? eventTime : eventTime * 1000),
  );
}

/**
 * iyzico webhook isteğini doğrular ve `PaymentNotification`'a çevirir. Saf fonksiyondur.
 *
 * - İmza `X-IYZ-SIGNATURE-V3` başlığından alınır ve gizli anahtarla HMAC-SHA256 (hex) olarak
 *   sabit sürede karşılaştırılır. Başlık yoksa veya imza uyuşmazsa `WEBHOOK_SIGNATURE_INVALID`.
 * - JSON olmayan veya zorunlu alanları eksik gövde `VALIDATION_FAILED` olur.
 * - Sipariş numarası `paymentConversationId`'dir (Köprü tahsilatta `conversationId` olarak
 *   `orderId`'yi gönderir). Gövdede tutar ve hata kodu bulunmaz; `amount` ve `failure` boş kalır.
 * - İade gibi ödeme sonucu olmayan olaylar `PROVIDER_UNEXPECTED_RESPONSE` döner.
 */
export function parseIyzicoNotification(
  input: NotificationRequest,
  config: Pick<IyzicoConfig, 'secretKey'>,
): Result<PaymentNotificationResult, KopruError> {
  const signature = input.headers[IYZICO_SIGNATURE_HEADER];
  if (signature === undefined || signature.trim() === '') {
    return err(invalidSignature(`missing ${IYZICO_SIGNATURE_HEADER} header`));
  }

  const parsed = IyzicoNotificationSchema.safeParse(parseJson(input.body));
  if (!parsed.success) {
    return err(
      new ValidationError({
        message: 'iyzico notification body is not a recognized webhook payload',
        provider: IYZICO_PROVIDER_ID,
        details: { issues: toValidationIssues(parsed.error) },
      }),
    );
  }
  const notification = parsed.data;
  const signingString = iyzicoNotificationSigningString(config.secretKey, notification);
  if (signingString === undefined) {
    return err(invalidSignature('payment id required for the signature is missing'));
  }
  const valid = verifyHmacSignature({
    algorithm: 'sha256',
    key: config.secretKey,
    data: signingString,
    signature,
    encoding: 'hex',
  });
  if (!valid) return err(invalidSignature('signature mismatch'));

  if (notification.iyziEventType.includes(UNSUPPORTED_EVENT_MARKER)) {
    return err(
      new ProviderError({
        code: 'PROVIDER_UNEXPECTED_RESPONSE',
        message: `iyzico notification event type ${notification.iyziEventType} is not a payment result`,
        provider: IYZICO_PROVIDER_ID,
        details: { iyziEventType: notification.iyziEventType },
      }),
    );
  }

  const transactionId = notification.paymentId ?? notification.iyziPaymentId;
  const occurredAt = toOccurredAt(notification.iyziEventTime);
  return ok({
    notification: {
      orderId: notification.paymentConversationId,
      ...(transactionId === undefined ? {} : { transactionId }),
      status: toStatus(notification.status),
      providerStatus: notification.status,
      ...(occurredAt === undefined ? {} : { occurredAt }),
    },
    acknowledgement: IYZICO_NOTIFICATION_ACKNOWLEDGEMENT,
  });
}
