import {
  ProviderError,
  definePaymentProvider,
  err,
  type ChargeResult,
  type KopruError,
  type Money,
  type ProviderContext,
  type RefundResult,
  type Result,
} from '@kopru/core';
import { callIyzico, dropEnvelope } from './api.js';
import { IyzicoConfigSchema, type IyzicoConfig } from './config.js';
import { IYZICO_PROVIDER_ID, IYZICO_REQUIRES_DAY_END } from './errors.js';
import {
  toChargeResult,
  toIyzicoPaymentRequest,
  toIyzicoThreeDSInitRequest,
  toThreeDSInitResult,
} from './mappers/payment.js';
import { toInstallmentQueryResult, toIyzicoInstallmentRequest } from './mappers/installments.js';
import { parseIyzicoNotification } from './mappers/notification.js';
import { toIyzicoRefundRequest, toRefundResult } from './mappers/refund.js';
import { toThreeDSCompletion } from './mappers/three-ds.js';
import {
  IyzicoInstallmentResponseSchema,
  IyzicoPaymentResponseSchema,
  IyzicoRefundResponseSchema,
  IyzicoThreeDSInitResponseSchema,
} from './schemas/response.js';

/** iyzico uç noktaları. */
export const IYZICO_PATHS = {
  payment: '/payment/auth',
  threeDSInitialize: '/payment/3dsecure/initialize',
  threeDSAuth: '/payment/3dsecure/auth',
  paymentDetail: '/payment/detail',
  refund: '/v2/payment/refund',
  cancel: '/payment/cancel',
  installment: '/payment/iyzipos/installment',
} as const;

/**
 * İade: ödeme detayından tahsil edilen tutar alınır ve `/v2/payment/refund` çağrılır.
 * Tam iadede ödeme henüz gün sonundan geçmediyse (`10223`) aynı gün iptali
 * (`/payment/cancel`) yapılır. İptal kısmi tutar desteklemediğinden kısmi iadede `10223`
 * `PAYMENT_REFUND_FAILED` olarak döner.
 */
async function refundPayment(
  config: IyzicoConfig,
  ctx: ProviderContext,
  paymentId: string,
  amount: Money | undefined,
): Promise<Result<RefundResult, KopruError>> {
  const detail = await callIyzico(config, ctx, {
    path: IYZICO_PATHS.paymentDetail,
    body: { locale: config.locale, paymentId },
    responseSchema: IyzicoPaymentResponseSchema,
    operation: 'refund',
    idempotent: true,
  });
  if (!detail.ok) return dropEnvelope(detail);

  const plan = toIyzicoRefundRequest(detail.value, config, amount);
  if (!plan.ok) return plan;

  const refunded = await callIyzico(config, ctx, {
    path: IYZICO_PATHS.refund,
    body: plan.value.request,
    responseSchema: IyzicoRefundResponseSchema,
    operation: 'refund',
  });
  if (refunded.ok) return toRefundResult(refunded.value, paymentId, ctx.now());
  if (plan.value.partial || refunded.error.envelope?.errorCode !== IYZICO_REQUIRES_DAY_END) {
    return err(refunded.error.error);
  }

  const cancelled = await callIyzico(config, ctx, {
    path: IYZICO_PATHS.cancel,
    body: { locale: config.locale, paymentId },
    responseSchema: IyzicoRefundResponseSchema,
    operation: 'refund',
  });
  if (!cancelled.ok) return dropEnvelope(cancelled);
  return toRefundResult(cancelled.value, paymentId, ctx.now());
}

/**
 * Sipariş numarasını güven sırasına göre seçer. `basketId` 3DS başlatılırken sunucudan
 * gönderilir ve sunucu yanıtında geri gelir. Callback'teki `conversationId` kullanıcının
 * tarayıcısından geçtiği, yanıttaki `conversationId` ise onu yansıttığı için yalnızca
 * `basketId` yoksa kullanılır.
 */
function resolveOrderId(...candidates: readonly (string | undefined)[]): string | undefined {
  return candidates.find((candidate) => candidate !== undefined && candidate !== '');
}

function missingOrderId(paymentId: string): Result<ChargeResult, KopruError> {
  return err(
    new ProviderError({
      code: 'PROVIDER_UNEXPECTED_RESPONSE',
      message: 'iyzico 3DS response does not contain the order id',
      provider: IYZICO_PROVIDER_ID,
      details: { paymentId },
    }),
  );
}

/**
 * iyzico ödeme sağlayıcısı fabrikası. Konfigürasyon geçersizse `ConfigurationError` fırlatır.
 *
 * Yetenekler: `charge` (non-3DS), `threeDS`, `refund`, `refund.partial`, `installments`,
 * `installments.query` (BIN bazlı taksit sorgusu), `notifications` (webhook doğrulaması).
 *
 * @example
 * const payments = createPaymentClient({
 *   provider: iyzico({ apiKey: '…', secretKey: '…', sandbox: true }),
 * });
 */
export const iyzico = definePaymentProvider({
  id: IYZICO_PROVIDER_ID,
  configSchema: IyzicoConfigSchema,
  capabilities: [
    'charge',
    'threeDS',
    'refund',
    'refund.partial',
    'installments',
    'installments.query',
    'notifications',
  ],
  create: (config) => ({
    async charge(input, ctx) {
      const request = toIyzicoPaymentRequest(input, config);
      if (!request.ok) return request;
      const response = await callIyzico(config, ctx, {
        path: IYZICO_PATHS.payment,
        body: request.value,
        responseSchema: IyzicoPaymentResponseSchema,
        operation: 'payment',
      });
      if (!response.ok) return dropEnvelope(response);
      return toChargeResult(response.value, input.orderId, ctx.now());
    },

    async initThreeDS(input, ctx) {
      const request = toIyzicoThreeDSInitRequest(input, config);
      if (!request.ok) return request;
      const response = await callIyzico(config, ctx, {
        path: IYZICO_PATHS.threeDSInitialize,
        body: request.value,
        responseSchema: IyzicoThreeDSInitResponseSchema,
        operation: 'payment',
      });
      if (!response.ok) return dropEnvelope(response);
      return toThreeDSInitResult(response.value, input.orderId);
    },

    async completeThreeDS(input, ctx) {
      const completion = toThreeDSCompletion(input, config);
      if (!completion.ok) return completion;
      const response = await callIyzico(config, ctx, {
        path: IYZICO_PATHS.threeDSAuth,
        body: completion.value.request,
        responseSchema: IyzicoPaymentResponseSchema,
        operation: 'payment',
      });
      if (!response.ok) return dropEnvelope(response);
      const orderId = resolveOrderId(
        response.value.basketId,
        completion.value.callbackOrderId,
        response.value.conversationId,
      );
      if (orderId === undefined) return missingOrderId(response.value.paymentId);
      return toChargeResult(response.value, orderId, ctx.now());
    },

    refund(input, ctx) {
      return refundPayment(config, ctx, input.transactionId, input.amount);
    },

    async queryInstallments(input, ctx) {
      const request = toIyzicoInstallmentRequest(input, config);
      if (!request.ok) return request;
      const response = await callIyzico(config, ctx, {
        path: IYZICO_PATHS.installment,
        body: request.value,
        responseSchema: IyzicoInstallmentResponseSchema,
        operation: 'payment',
        idempotent: true,
      });
      if (!response.ok) return dropEnvelope(response);
      return toInstallmentQueryResult(response.value, input);
    },

    parseNotification(input) {
      return Promise.resolve(parseIyzicoNotification(input, config));
    },
  }),
});
