import {
  PaymentError,
  definePaymentProvider,
  err,
  ok,
  randomHex,
  type KopruError,
  type Money,
  type ProviderContext,
  type RefundResult,
  type Result,
} from '@kopru/core';
import { callPaytr } from './api.js';
import {
  createBinToken,
  createInstallmentRatesToken,
  createRefundToken,
  createStatusToken,
} from './auth.js';
import { PaytrConfigSchema, type PaytrConfig } from './config.js';
import { PAYTR_PROVIDER_ID, type PaytrOperationKind } from './errors.js';
import {
  isInstallmentEligible,
  toInstallmentQueryResult,
  toPaytrBinNumber,
} from './mappers/installments.js';
import { parsePaytrNotification } from './mappers/notification.js';
import { toPaytrRefundPlan, toRefundResult } from './mappers/refund.js';
import {
  isValidMerchantOid,
  toChargeResult,
  toPaytrCallbackOrderId,
  toPaytrThreeDSInitResult,
} from './mappers/three-ds.js';
import {
  PaytrBinResponseSchema,
  PaytrInstallmentRatesResponseSchema,
  PaytrRefundResponseSchema,
  PaytrStatusResponseSchema,
  type PaytrBinResponse,
  type PaytrStatusResponse,
} from './schemas/response.js';

function queryStatus(
  config: PaytrConfig,
  ctx: ProviderContext,
  merchantOid: string,
  operation: PaytrOperationKind,
): Promise<Result<PaytrStatusResponse, KopruError>> {
  return callPaytr(config, ctx, {
    endpoint: 'status',
    operation,
    fields: {
      merchant_id: config.merchantId,
      merchant_oid: merchantOid,
      paytr_token: createStatusToken(config, merchantOid),
    },
    responseSchema: PaytrStatusResponseSchema,
  });
}

function queryBin(
  config: PaytrConfig,
  ctx: ProviderContext,
  binNumber: string,
  operation: PaytrOperationKind,
): Promise<Result<PaytrBinResponse, KopruError>> {
  return callPaytr(config, ctx, {
    endpoint: 'bin',
    operation,
    fields: {
      merchant_id: config.merchantId,
      bin_number: binNumber,
      paytr_token: createBinToken(config, binNumber),
    },
    responseSchema: PaytrBinResponseSchema,
  });
}

/**
 * Taksitli ödemede PayTR'nin beklediği kart programını (`card_type`) BIN sorgusuyla bulur.
 * Programa dahil olmayan veya banka kartında `PAYMENT_INSTALLMENT_NOT_AVAILABLE` döner.
 */
async function resolveCardType(
  config: PaytrConfig,
  ctx: ProviderContext,
  cardNumber: string,
): Promise<Result<string, KopruError>> {
  const bin = await queryBin(config, ctx, cardNumber.slice(0, 8), 'threeDS');
  if (!bin.ok) return bin;
  const brand = bin.value.brand?.trim().toLowerCase();
  if (brand === undefined || !isInstallmentEligible(bin.value)) {
    return err(
      new PaymentError({
        code: 'PAYMENT_INSTALLMENT_NOT_AVAILABLE',
        message: 'PayTR reports that installments are not available for this card',
        provider: PAYTR_PROVIDER_ID,
      }),
    );
  }
  return ok(brand);
}

/**
 * İade: durum sorguyla tahsil edilen ve önceden iade edilen tutar bulunur, kalan tutar
 * denetlenir ve `/odeme/iade` çağrılır. `reference_no` her istekte yeni üretilir ve `refundId` olur.
 */
async function refundPayment(
  config: PaytrConfig,
  ctx: ProviderContext,
  merchantOid: string,
  requested: Money | undefined,
): Promise<Result<RefundResult, KopruError>> {
  if (!isValidMerchantOid(merchantOid)) {
    return err(
      new PaymentError({
        code: 'PAYMENT_REFUND_FAILED',
        message: 'PayTR transaction id (merchant_oid) must contain only letters and digits',
        provider: PAYTR_PROVIDER_ID,
      }),
    );
  }
  const status = await queryStatus(config, ctx, merchantOid, 'refund');
  if (!status.ok) return status;
  const plan = toPaytrRefundPlan(status.value, requested);
  if (!plan.ok) return plan;

  const referenceNo = randomHex(16);
  const refunded = await callPaytr(config, ctx, {
    endpoint: 'refund',
    operation: 'refund',
    fields: {
      merchant_id: config.merchantId,
      merchant_oid: merchantOid,
      return_amount: plan.value.returnAmount,
      reference_no: referenceNo,
      paytr_token: createRefundToken(config, merchantOid, plan.value.returnAmount),
    },
    responseSchema: PaytrRefundResponseSchema,
  });
  if (!refunded.ok) return refunded;
  return ok(toRefundResult(plan.value, merchantOid, referenceNo, ctx.now()));
}

/**
 * PayTR ödeme sağlayıcısı fabrikası (Direkt API). Konfigürasyon geçersizse
 * `ConfigurationError` fırlatır.
 *
 * Yetenekler: `threeDS`, `installments`, `refund`, `refund.partial`, `installments.query`,
 * `notifications`. Non-3DS tahsilat (`charge`) desteklenmez (bkz. NOTES.md §6).
 *
 * @example
 * const payments = createPaymentClient({
 *   provider: paytr({ merchantId: '123456', merchantKey: '…', merchantSalt: '…', testMode: true }),
 * });
 */
export const paytr = definePaymentProvider({
  id: PAYTR_PROVIDER_ID,
  configSchema: PaytrConfigSchema,
  capabilities: [
    'threeDS',
    'installments',
    'refund',
    'refund.partial',
    'installments.query',
    'notifications',
  ],
  create: (config) => ({
    async initThreeDS(input, ctx) {
      if (input.installments <= 1) return toPaytrThreeDSInitResult(input, config);
      // Taksit sayısı ve diğer alanlar BIN sorgusundan önce denetlenir.
      const checked = toPaytrThreeDSInitResult(input, config);
      if (!checked.ok) return checked;
      const cardType = await resolveCardType(config, ctx, input.card.number);
      if (!cardType.ok) return cardType;
      return toPaytrThreeDSInitResult(input, config, { cardType: cardType.value });
    },

    async completeThreeDS(input, ctx) {
      const orderId = toPaytrCallbackOrderId(input);
      if (!orderId.ok) return orderId;
      const status = await queryStatus(config, ctx, orderId.value, 'threeDS');
      if (!status.ok) return status;
      return toChargeResult(status.value, orderId.value, ctx.now());
    },

    refund(input, ctx) {
      return refundPayment(config, ctx, input.transactionId, input.amount);
    },

    async queryInstallments(input, ctx) {
      const binNumber = toPaytrBinNumber(input);
      if (!binNumber.ok) return binNumber;
      const bin = await queryBin(config, ctx, binNumber.value, 'installments');
      if (!bin.ok) return bin;
      if (!isInstallmentEligible(bin.value)) {
        return ok(toInstallmentQueryResult(input, bin.value, undefined));
      }
      const requestId = randomHex(16);
      const rates = await callPaytr(config, ctx, {
        endpoint: 'installmentRates',
        operation: 'installments',
        fields: {
          merchant_id: config.merchantId,
          request_id: requestId,
          paytr_token: createInstallmentRatesToken(config, requestId),
        },
        responseSchema: PaytrInstallmentRatesResponseSchema,
      });
      if (!rates.ok) return rates;
      return ok(toInstallmentQueryResult(input, bin.value, rates.value));
    },

    parseNotification(input) {
      return Promise.resolve(parsePaytrNotification(input, config));
    },
  }),
});
