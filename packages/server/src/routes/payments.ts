import {
  ChargeRequestSchema,
  InstallmentQueryRequestSchema,
  RefundRequestSchema,
  ThreeDSCallbackSchema,
  ThreeDSInitRequestSchema,
  validate,
  type PaymentClient,
} from '@kopru/core';
import type { Operation } from '../operation.js';

/** Ödeme uçlarının yolları. */
export const PAYMENT_PATHS = {
  charge: '/v1/payments/charge',
  threeDSInit: '/v1/payments/3ds/init',
  threeDSComplete: '/v1/payments/3ds/complete',
  refunds: '/v1/payments/refunds',
  installmentsQuery: '/v1/payments/installments/query',
  notifications: '/v1/payments/notifications/:provider',
} as const;

/**
 * Ödeme uçlarının işlemleri. Gövde, uç sınırında core şemasıyla doğrulanır; istemci
 * yetenek kontrolünü ve sağlayıcı çıktısının doğrulamasını yapar.
 *
 * @param payments - Yapılandırılmış ödeme istemcisi
 */
export function paymentOperations(
  payments: PaymentClient,
): Record<Exclude<keyof typeof PAYMENT_PATHS, 'notifications'>, Operation> {
  const write = { hasBody: true, idempotent: true, successStatus: 200 } as const;
  return {
    charge: {
      ...write,
      run: async ({ body }) => {
        const input = validate(ChargeRequestSchema, body);
        return input.ok ? payments.charge(input.value) : input;
      },
    },
    threeDSInit: {
      // Yanıt, tarayıcının sağlayıcıya göndereceği formu ve onunla kart verisini taşıyabilir
      // (örn. PayTR); depoya yazılmaması için idempotency kaydı tutulmaz (ADR-0009).
      // Başlatma para çekmez, tekrarlanması güvenlidir.
      hasBody: true,
      idempotent: false,
      successStatus: 200,
      run: async ({ body }) => {
        const input = validate(ThreeDSInitRequestSchema, body);
        return input.ok ? payments.initThreeDS(input.value) : input;
      },
    },
    threeDSComplete: {
      ...write,
      run: async ({ body }) => {
        const input = validate(ThreeDSCallbackSchema, body);
        return input.ok ? payments.completeThreeDS(input.value) : input;
      },
    },
    refunds: {
      ...write,
      run: async ({ body }) => {
        const input = validate(RefundRequestSchema, body);
        return input.ok ? payments.refund(input.value) : input;
      },
    },
    installmentsQuery: {
      // Sorgu yan etkisizdir; idempotency kaydı tutulmaz.
      hasBody: true,
      idempotent: false,
      successStatus: 200,
      run: async ({ body }) => {
        const input = validate(InstallmentQueryRequestSchema, body);
        return input.ok ? payments.queryInstallments(input.value) : input;
      },
    },
  };
}
