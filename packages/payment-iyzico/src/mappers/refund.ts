import {
  PaymentError,
  ValidationError,
  err,
  ok,
  toDecimalString,
  type KopruError,
  type Money,
  type RefundResult,
  type Result,
} from '@kopru/core';
import type { IyzicoConfig } from '../config.js';
import { IYZICO_PROVIDER_ID } from '../errors.js';
import type { IyzicoRefundRequest } from '../schemas/request.js';
import type { IyzicoPaymentResponse, IyzicoRefundResponse } from '../schemas/response.js';
import { fromIyzicoAmount, fromIyzicoSystemTime } from './amount.js';

/** `toIyzicoRefundRequest` sonucu. */
export interface IyzicoRefundPlan {
  request: IyzicoRefundRequest;
  /** İade tutarı tahsil edilen tutardan küçükse `true`. Kısmi iade aynı gün iptale çevrilemez. */
  partial: boolean;
}

/**
 * Ödeme detayından iade isteğini (`POST /v2/payment/refund`) üretir. Saf fonksiyondur.
 *
 * Tutar verilmezse müşteriden tahsil edilen tutar (`paidPrice`) iade edilir. Verilirse para
 * birimi ödemeninkiyle aynı olmalıdır (`VALIDATION_FAILED`) ve tahsil edilen tutarı
 * aşamaz (`PAYMENT_REFUND_FAILED`). Daha önce yapılmış kısmi iadeler ödeme detayında
 * görünmediğinden kalan tutar kontrolü iyzico'ya bırakılır.
 */
export function toIyzicoRefundRequest(
  payment: IyzicoPaymentResponse,
  config: Pick<IyzicoConfig, 'locale'>,
  amount?: Money,
): Result<IyzicoRefundPlan, KopruError> {
  const paid = fromIyzicoAmount(payment.paidPrice, payment.currency);
  if (!paid.ok) return paid;
  const requested = amount ?? paid.value;
  if (requested.currency !== paid.value.currency) {
    return err(
      new ValidationError({
        message: `Refund currency ${requested.currency} does not match the payment currency ${paid.value.currency}`,
        provider: IYZICO_PROVIDER_ID,
        details: {
          issues: [
            {
              path: 'amount.currency',
              code: 'invalid_value',
              message: `Expected ${paid.value.currency}`,
            },
          ],
        },
      }),
    );
  }
  if (requested.value > paid.value.value) {
    return err(
      new PaymentError({
        code: 'PAYMENT_REFUND_FAILED',
        message: 'Refund amount exceeds the paid amount',
        provider: IYZICO_PROVIDER_ID,
        details: { requested: requested.value, paid: paid.value.value },
      }),
    );
  }
  return ok({
    request: {
      locale: config.locale,
      paymentId: payment.paymentId,
      price: toDecimalString(requested),
      currency: requested.currency,
    },
    partial: requested.value < paid.value.value,
  });
}

/**
 * Başarılı iade veya iptal yanıtını `RefundResult`'a çevirir. iyzico ayrı bir iade kimliği
 * vermediğinden banka referansı (`refundHostReference` / `cancelHostReference` /
 * `hostReference`) kullanılır; hiçbiri yoksa ödeme kimliği kullanılır.
 *
 * @param response - Doğrulanmış iade/iptal yanıtı
 * @param transactionId - İade edilen tahsilatın işlem kimliği
 * @param now - `systemTime` yoksa kullanılacak zaman
 */
export function toRefundResult(
  response: IyzicoRefundResponse,
  transactionId: string,
  now: Date,
): Result<RefundResult, KopruError> {
  const amount = fromIyzicoAmount(response.price, response.currency);
  if (!amount.ok) return amount;
  return ok({
    refundId:
      response.refundHostReference ??
      response.cancelHostReference ??
      response.hostReference ??
      response.paymentId,
    transactionId,
    amount: amount.value,
    createdAt: fromIyzicoSystemTime(response.systemTime, now),
  });
}
