import {
  PaymentError,
  ValidationError,
  err,
  formatIstanbulDateTime,
  ok,
  toDecimalString,
  type KopruError,
  type Money,
  type RefundResult,
  type Result,
} from '@kopru/core';
import { PAYTR_PROVIDER_ID } from '../errors.js';
import type { PaytrStatusResponse } from '../schemas/response.js';
import { fromPaytrDecimal } from './amount.js';

/** İade planı: PayTR'ye gönderilecek tutar. */
export interface PaytrRefundPlan {
  /** `return_amount` alanı (örn. `"10.50"`). */
  returnAmount: string;
  /** İade edilecek tutar. */
  amount: Money;
}

function refundFailed(message: string, details?: Record<string, unknown>): PaymentError {
  return new PaymentError({
    code: 'PAYMENT_REFUND_FAILED',
    message,
    provider: PAYTR_PROVIDER_ID,
    ...(details === undefined ? {} : { details }),
  });
}

/**
 * Durum sorgu yanıtından iade edilebilir kalan tutarı hesaplar ve iade planını çıkarır.
 * Saf fonksiyondur.
 *
 * - Kalan tutar = sipariş tutarı (`payment_amount`) − önceki iadelerin toplamı (`returns`).
 * - Tutar verilmezse kalan tutarın tamamı iade edilir; kalan yoksa `PAYMENT_REFUND_FAILED`.
 * - Farklı para birimi `VALIDATION_FAILED`, kalanı aşan tutar ağ isteği yapılmadan
 *   `PAYMENT_REFUND_FAILED` olur.
 */
export function toPaytrRefundPlan(
  status: PaytrStatusResponse,
  requested: Money | undefined,
): Result<PaytrRefundPlan, KopruError> {
  const paid = fromPaytrDecimal(status.payment_amount, status.currency);
  if (!paid.ok) return paid;

  let refunded = 0;
  for (const entry of status.returns ?? []) {
    const amount = fromPaytrDecimal(entry.return_amount, status.currency);
    if (!amount.ok) return amount;
    refunded += amount.value.value;
  }
  const remaining = paid.value.value - refunded;

  if (requested === undefined) {
    if (remaining <= 0) {
      return err(refundFailed('PayTR payment has already been fully refunded'));
    }
    const amount = { value: remaining, currency: paid.value.currency };
    return ok({ returnAmount: toDecimalString(amount), amount });
  }

  if (requested.currency !== paid.value.currency) {
    return err(
      new ValidationError({
        message: `Refund currency ${requested.currency} does not match the payment currency ${paid.value.currency}`,
        provider: PAYTR_PROVIDER_ID,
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
  if (requested.value > remaining) {
    return err(
      refundFailed('Refund amount exceeds the refundable amount of the PayTR payment', {
        refundable: Math.max(remaining, 0),
        requested: requested.value,
      }),
    );
  }
  return ok({ returnAmount: toDecimalString(requested), amount: requested });
}

/**
 * Başarılı iadeyi `RefundResult`'a çevirir. PayTR iade için ayrı bir kimlik vermez;
 * `refundId`, istekte gönderilen `reference_no`'dur.
 */
export function toRefundResult(
  plan: PaytrRefundPlan,
  merchantOid: string,
  referenceNo: string,
  now: Date,
): RefundResult {
  return {
    refundId: referenceNo,
    transactionId: merchantOid,
    amount: plan.amount,
    createdAt: formatIstanbulDateTime(now),
  };
}
