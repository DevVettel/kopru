import {
  ValidationError,
  err,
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
import type { PaytrConfig } from '../config.js';
import { PAYTR_PROVIDER_ID, mapPaytrFailedReason } from '../errors.js';
import { PaytrNotificationSchema } from '../schemas/response.js';
import { fromPaytrMinorUnits } from './amount.js';

/**
 * PayTR bildirimi yalnızca düz metin `OK` yanıtıyla tamamlanmış sayar; aksi halde bildirimi
 * tekrarlar ve sipariş panelde "Devam Ediyor" olarak kalır.
 */
export const PAYTR_NOTIFICATION_ACKNOWLEDGEMENT: NotificationAcknowledgement = {
  status: 200,
  contentType: 'text/plain; charset=utf-8',
  body: 'OK',
};

function invalidSignature(reason: string): ValidationError {
  return new ValidationError({
    code: 'WEBHOOK_SIGNATURE_INVALID',
    message: `PayTR notification hash is invalid: ${reason}`,
    provider: PAYTR_PROVIDER_ID,
  });
}

/**
 * `success` → `succeeded`, `failed` → `failed`. Başka bir değer belgelenmemiştir ve
 * hiçbir zaman başarı sayılmaz (`pending`).
 */
function toStatus(status: string): PaymentNotificationStatus {
  if (status === 'success') return 'succeeded';
  if (status === 'failed') return 'failed';
  return 'pending';
}

/**
 * PayTR bildirimini (Bildirim URL'ine gelen form POST'u) doğrular ve `PaymentNotification`'a
 * çevirir. Saf fonksiyondur.
 *
 * - Gövde `application/x-www-form-urlencoded` olarak çözülür. `hash` alanı yoksa veya
 *   `base64(HMAC-SHA256(merchant_key, merchant_oid + merchant_salt + status + total_amount))`
 *   ile uyuşmazsa `WEBHOOK_SIGNATURE_INVALID` döner; karşılaştırma sabit sürelidir.
 * - Zorunlu alanları eksik gövde `VALIDATION_FAILED` olur.
 * - `orderId` ve `transactionId` = `merchant_oid`. Tutar, imzaya dahil olan `total_amount`'tan
 *   (100 ile çarpılmış, vade farkı dahil) alınır; imzasız `payment_amount` kullanılmaz.
 * - Başarısız bildirimde `failed_reason_code` Köprü hata koduna eşlenir.
 */
export function parsePaytrNotification(
  input: NotificationRequest,
  config: Pick<PaytrConfig, 'merchantKey' | 'merchantSalt'>,
): Result<PaymentNotificationResult, KopruError> {
  const form = Object.fromEntries(new URLSearchParams(input.body));
  const hash = form.hash;
  if (hash === undefined || hash.trim() === '') {
    return err(invalidSignature('missing hash field'));
  }

  const parsed = PaytrNotificationSchema.safeParse(form);
  if (!parsed.success) {
    return err(
      new ValidationError({
        message: 'PayTR notification body is not a recognized notification payload',
        provider: PAYTR_PROVIDER_ID,
        details: { issues: toValidationIssues(parsed.error) },
      }),
    );
  }
  const notification = parsed.data;
  const valid = verifyHmacSignature({
    algorithm: 'sha256',
    key: config.merchantKey,
    data: `${notification.merchant_oid}${config.merchantSalt}${notification.status}${notification.total_amount}`,
    signature: hash,
    encoding: 'base64',
  });
  if (!valid) return err(invalidSignature('hash mismatch'));

  const status = toStatus(notification.status);
  const amount =
    status === 'succeeded' && notification.currency !== undefined
      ? fromPaytrMinorUnits(notification.total_amount, notification.currency)
      : undefined;

  return ok({
    notification: {
      orderId: notification.merchant_oid,
      transactionId: notification.merchant_oid,
      status,
      providerStatus: notification.status,
      ...(amount === undefined || amount.value === 0 ? {} : { amount }),
      ...(status === 'failed'
        ? {
            failure: {
              code: mapPaytrFailedReason(notification.failed_reason_code),
              ...(notification.failed_reason_code === undefined
                ? {}
                : { providerCode: notification.failed_reason_code }),
              ...(notification.failed_reason_msg === undefined
                ? {}
                : { providerMessage: notification.failed_reason_msg }),
            },
          }
        : {}),
    },
    acknowledgement: PAYTR_NOTIFICATION_ACKNOWLEDGEMENT,
  });
}
