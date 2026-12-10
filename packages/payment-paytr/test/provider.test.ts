import { createPaymentClient, type PaymentClient } from '@kopru/core';
import { createRecordingHttpClient } from '@kopru/core/testing';
import {
  PAYTR_MOCK_COMMERCIAL_CARD,
  PAYTR_MOCK_DEBIT_CARD,
  PAYTR_MOCK_SUCCESS_CARD,
  PAYTR_MOCK_TIMEOUT_BIN,
} from '@kopru/mock-server';
import { describe, expect, it } from 'vitest';
import { PAYTR_CALLBACK_ORDER_PARAM, paytr, type PaytrConfigInput } from '../src/index.js';
import {
  buyer,
  completeInBrowser,
  mockConfig,
  notificationInput,
  threeDSInput,
} from './fixtures.js';

function client(overrides: Partial<PaytrConfigInput> = {}): PaymentClient {
  return createPaymentClient({ provider: paytr(mockConfig(overrides)) });
}

/** 3DS akışını tarayıcı adımlarıyla birlikte tamamlar ve `completeThreeDS` sonucunu döner. */
async function payWith(payments: PaymentClient, cardNumber: string, installments = 1) {
  const init = await payments.initThreeDS(threeDSInput(cardNumber, { installments }));
  expect(init.ok, init.ok ? '' : init.error.message).toBe(true);
  if (!init.ok) throw init.error;
  const browser = await completeInBrowser(init.value);
  const completed = await payments.completeThreeDS({
    payload: { [PAYTR_CALLBACK_ORDER_PARAM]: init.value.orderId },
  });
  return { init: init.value, browser, completed };
}

describe('initThreeDS', () => {
  it('builds the browser form without any network call for single payments', async () => {
    const http = createRecordingHttpClient();
    const payments = createPaymentClient({ provider: paytr(mockConfig()), http });
    const input = threeDSInput();
    const result = await payments.initThreeDS(input);
    expect(http.requests).toHaveLength(0);
    expect(result.ok).toBe(true);
    if (!result.ok || result.value.action.type !== 'redirect') return;
    const { action } = result.value;
    expect(action.method).toBe('POST');
    expect(action.url).toBe(`${mockConfig().baseUrl ?? ''}/odeme`);
    expect(action.fields).toMatchObject({
      merchant_oid: input.orderId,
      payment_amount: '10.50',
      currency: 'TL',
      installment_count: '0',
      non_3d: '0',
      test_mode: '1',
      user_phone: '+905320000000',
      expiry_month: '12',
      expiry_year: '30',
    });
    expect(action.fields.card_type).toBeUndefined();
    expect(action.fields.user_basket).toBe(
      JSON.stringify([[`Sipariş ${input.orderId}`, '10.50', 1]]),
    );
    const okUrl = new URL(action.fields.merchant_ok_url ?? '');
    expect(okUrl.searchParams.get(PAYTR_CALLBACK_ORDER_PARAM)).toBe(input.orderId);
  });

  it('sends basket items when given', async () => {
    const result = await client().initThreeDS(
      threeDSInput(PAYTR_MOCK_SUCCESS_CARD, {
        items: [
          { id: 'A', name: 'Kalem', category: 'Kırtasiye', price: { value: 450, currency: 'TRY' } },
          {
            id: 'B',
            name: 'Defter',
            category: 'Kırtasiye',
            price: { value: 600, currency: 'TRY' },
          },
        ],
      }),
    );
    expect(result.ok).toBe(true);
    if (!result.ok || result.value.action.type !== 'redirect') return;
    expect(JSON.parse(result.value.action.fields.user_basket ?? '')).toEqual([
      ['Kalem', '4.50', 1],
      ['Defter', '6.00', 1],
    ]);
  });

  it.each([
    ['orderId with symbols', { orderId: 'ORDER-1' }],
    ['more than 12 installments', { installments: 18 }],
    ['missing buyer ip', { buyer: { ...buyer, ip: undefined } }],
    ['missing buyer phone', { buyer: { ...buyer, phone: undefined } }],
    ['missing address', { buyer: { ...buyer, address: undefined } }],
  ])('rejects %s with VALIDATION_FAILED', async (_, overrides) => {
    const http = createRecordingHttpClient();
    const payments = createPaymentClient({ provider: paytr(mockConfig()), http });
    const result = await payments.initThreeDS(threeDSInput(PAYTR_MOCK_SUCCESS_CARD, overrides));
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.error.code).toBe('VALIDATION_FAILED');
    expect(http.requests).toHaveLength(0);
  });

  it('looks up the card program for installment payments', async () => {
    const result = await client().initThreeDS(
      threeDSInput(PAYTR_MOCK_SUCCESS_CARD, { installments: 3 }),
    );
    expect(result.ok).toBe(true);
    if (!result.ok || result.value.action.type !== 'redirect') return;
    expect(result.value.action.fields).toMatchObject({
      installment_count: '3',
      card_type: 'world',
    });
  });

  it('returns PAYMENT_INSTALLMENT_NOT_AVAILABLE for a debit card with installments', async () => {
    const result = await client().initThreeDS(
      threeDSInput(PAYTR_MOCK_DEBIT_CARD, { installments: 3 }),
    );
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.error.code).toBe('PAYMENT_INSTALLMENT_NOT_AVAILABLE');
  });
});

describe('3DS flow and completeThreeDS', () => {
  it('completes a successful payment from the status query', async () => {
    const { init, browser, completed } = await payWith(client(), PAYTR_MOCK_SUCCESS_CARD);
    expect(browser.status).toBe(302);
    expect(browser.headers.get('location')).toContain(`merchant_oid=${init.orderId}`);
    expect(completed.ok, completed.ok ? '' : completed.error.message).toBe(true);
    if (!completed.ok) return;
    expect(completed.value).toMatchObject({
      transactionId: init.orderId,
      orderId: init.orderId,
      amount: { value: 1050, currency: 'TRY' },
      installments: 1,
      cardBin: '435508',
      cardLastFour: '4358',
      cardFamily: 'WORLD',
    });
    expect(completed.value.createdAt).toMatch(/\+03:00$/);
  });

  it('reports the installment count of an installment payment', async () => {
    const { completed } = await payWith(client(), PAYTR_MOCK_SUCCESS_CARD, 3);
    expect(completed.ok).toBe(true);
    if (completed.ok) expect(completed.value.installments).toBe(3);
  });

  it('returns PAYMENT_THREEDS_FAILED when the payment failed', async () => {
    const { browser, completed } = await payWith(client(), '4111110000000021');
    expect(browser.status).toBe(200);
    expect(await browser.text()).toContain('fail_message');
    expect(completed.ok).toBe(false);
    if (!completed.ok) {
      expect(completed.error.code).toBe('PAYMENT_THREEDS_FAILED');
      expect(completed.error.providerCode).toBe('004');
    }
  });

  it('rejects a callback without merchant_oid before any network call', async () => {
    const http = createRecordingHttpClient();
    const payments = createPaymentClient({ provider: paytr(mockConfig()), http });
    const result = await payments.completeThreeDS({ payload: { fail_message: 'x' } });
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.error.code).toBe('VALIDATION_FAILED');
    expect(http.requests).toHaveLength(0);
  });

  it('maps an invalid token to PROVIDER_AUTHENTICATION_FAILED', async () => {
    const result = await client({ merchantKey: 'wrong' }).completeThreeDS({
      payload: { merchant_oid: 'ORDER1' },
    });
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.error.code).toBe('PROVIDER_AUTHENTICATION_FAILED');
  });
});

describe('refund', () => {
  it('refunds the full remaining amount', async () => {
    const payments = client();
    const { init } = await payWith(payments, PAYTR_MOCK_SUCCESS_CARD);
    const refunded = await payments.refund({ transactionId: init.orderId });
    expect(refunded.ok, refunded.ok ? '' : refunded.error.message).toBe(true);
    if (!refunded.ok) return;
    expect(refunded.value).toMatchObject({
      transactionId: init.orderId,
      amount: { value: 1050, currency: 'TRY' },
    });
    expect(refunded.value.refundId).toMatch(/^[0-9a-f]{32}$/);

    const again = await payments.refund({ transactionId: init.orderId });
    expect(again.ok).toBe(false);
    if (!again.ok) expect(again.error.code).toBe('PAYMENT_REFUND_FAILED');
  });

  it('supports consecutive partial refunds and refunds the rest in full', async () => {
    const payments = client();
    const { init } = await payWith(payments, PAYTR_MOCK_SUCCESS_CARD);
    const partial = await payments.refund({
      transactionId: init.orderId,
      amount: { value: 300, currency: 'TRY' },
    });
    expect(partial.ok).toBe(true);

    const tooMuch = await payments.refund({
      transactionId: init.orderId,
      amount: { value: 800, currency: 'TRY' },
    });
    expect(tooMuch.ok).toBe(false);
    if (!tooMuch.ok) {
      expect(tooMuch.error.code).toBe('PAYMENT_REFUND_FAILED');
      expect(tooMuch.error.details).toMatchObject({ refundable: 750, requested: 800 });
    }

    const rest = await payments.refund({ transactionId: init.orderId });
    expect(rest.ok).toBe(true);
    if (rest.ok) expect(rest.value.amount.value).toBe(750);
  });

  it('rejects a refund in another currency', async () => {
    const payments = client();
    const { init } = await payWith(payments, PAYTR_MOCK_SUCCESS_CARD);
    const result = await payments.refund({
      transactionId: init.orderId,
      amount: { value: 100, currency: 'USD' },
    });
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.error.code).toBe('VALIDATION_FAILED');
  });

  it('returns PAYMENT_REFUND_FAILED for unknown or malformed orders', async () => {
    const unknown = await client().refund({ transactionId: 'UNKNOWN1' });
    expect(unknown.ok).toBe(false);
    if (!unknown.ok) expect(unknown.error.code).toBe('PAYMENT_REFUND_FAILED');

    const http = createRecordingHttpClient();
    const payments = createPaymentClient({ provider: paytr(mockConfig()), http });
    const malformed = await payments.refund({ transactionId: 'ORDER-1' });
    expect(malformed.ok).toBe(false);
    if (!malformed.ok) expect(malformed.error.code).toBe('PAYMENT_REFUND_FAILED');
    expect(http.requests).toHaveLength(0);
  });
});

describe('queryInstallments', () => {
  const amount = { value: 10_000, currency: 'TRY' } as const;

  it('limits personal cards to max_inst_non_bus and applies the rate', async () => {
    const result = await client().queryInstallments({
      bin: PAYTR_MOCK_SUCCESS_CARD.slice(0, 8),
      amount,
    });
    expect(result.ok, result.ok ? '' : result.error.message).toBe(true);
    if (!result.ok) return;
    expect(result.value).toMatchObject({
      bankName: 'Mock Bank A',
      bankCode: '67',
      cardType: 'credit',
      cardScheme: 'visa',
      cardFamily: 'world',
      commercial: false,
    });
    expect(result.value.options.map((o) => o.installments)).toEqual([1, 2, 3, 4, 5, 6, 7, 8, 9]);
    expect(result.value.options[0]?.totalAmount).toEqual(amount);
    // 3 taksit: %2,5 → 10 250 kuruş, aylık 3 417 kuruş.
    expect(result.value.options[2]).toEqual({
      installments: 3,
      installmentAmount: { value: 3417, currency: 'TRY' },
      totalAmount: { value: 10_250, currency: 'TRY' },
    });
  });

  it('does not limit commercial cards', async () => {
    const result = await client().queryInstallments({
      bin: PAYTR_MOCK_COMMERCIAL_CARD.slice(0, 6),
      amount,
    });
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.value.commercial).toBe(true);
    expect(result.value.cardScheme).toBe('mastercard');
    expect(result.value.options.at(-1)?.installments).toBe(12);
  });

  it('returns only the single payment option for a debit card', async () => {
    const result = await client().queryInstallments({
      bin: PAYTR_MOCK_DEBIT_CARD.slice(0, 7),
      amount,
    });
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.value.bin).toBe(PAYTR_MOCK_DEBIT_CARD.slice(0, 7));
    expect(result.value.cardType).toBe('debit');
    expect(result.value.cardScheme).toBe('troy');
    expect(result.value.cardFamily).toBeUndefined();
    expect(result.value.options).toEqual([
      { installments: 1, installmentAmount: amount, totalAmount: amount },
    ]);
  });

  it('returns PAYMENT_INVALID_CARD for an unknown BIN', async () => {
    const result = await client().queryInstallments({ bin: '12345678', amount });
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.error.code).toBe('PAYMENT_INVALID_CARD');
  });

  it('rejects other currencies without a network call', async () => {
    const http = createRecordingHttpClient();
    const payments = createPaymentClient({ provider: paytr(mockConfig()), http });
    const result = await payments.queryInstallments({
      bin: '43550843',
      amount: { value: 100, currency: 'EUR' },
    });
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.error.code).toBe('VALIDATION_FAILED');
    expect(http.requests).toHaveLength(0);
  });

  it('maps an invalid token to PROVIDER_UNEXPECTED_RESPONSE with the PayTR message', async () => {
    const result = await client({ merchantKey: 'wrong' }).queryInstallments({
      bin: '43550843',
      amount,
    });
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.error.code).toBe('PROVIDER_UNEXPECTED_RESPONSE');
      expect(result.error.providerMessage).toBe('paytr_token gecersiz');
    }
  });

  it('times out with NETWORK_TIMEOUT', async () => {
    const payments = createPaymentClient({
      provider: paytr(mockConfig()),
      http: { timeoutMs: 200, retry: { retries: 0 } },
    });
    const result = await payments.queryInstallments({ bin: PAYTR_MOCK_TIMEOUT_BIN, amount });
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.error.code).toBe('NETWORK_TIMEOUT');
  });
});

describe('parseNotification', () => {
  it('parses a successful notification with the signed total amount', async () => {
    const result = await client().parseNotification(
      notificationInput({ totalAmount: 1100, paymentAmount: 1050 }),
    );
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.value.notification).toEqual({
      orderId: 'ORDER1',
      transactionId: 'ORDER1',
      status: 'succeeded',
      providerStatus: 'success',
      amount: { value: 1100, currency: 'TRY' },
    });
    expect(result.value.acknowledgement).toEqual({
      status: 200,
      contentType: 'text/plain; charset=utf-8',
      body: 'OK',
    });
  });

  it.each([
    ['0', 'PAYMENT_CARD_DECLINED'],
    ['2', 'PAYMENT_THREEDS_FAILED'],
    ['8', 'PAYMENT_INSTALLMENT_NOT_AVAILABLE'],
    ['11', 'PAYMENT_FRAUD_SUSPECTED'],
    ['42', 'PROVIDER_UNEXPECTED_RESPONSE'],
  ])('maps failed_reason_code %s to %s', async (failedReasonCode, code) => {
    const result = await client().parseNotification(
      notificationInput({ status: 'failed', failedReasonCode, failedReasonMsg: 'Neden' }),
    );
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.value.notification.status).toBe('failed');
    expect(result.value.notification.amount).toBeUndefined();
    expect(result.value.notification.failure).toEqual({
      code,
      providerCode: failedReasonCode,
      providerMessage: 'Neden',
    });
  });

  it('rejects a missing or wrong hash with WEBHOOK_SIGNATURE_INVALID', async () => {
    const valid = notificationInput();
    const withoutHash = new URLSearchParams(valid.body);
    withoutHash.delete('hash');
    const missing = await client().parseNotification({ body: withoutHash.toString() });
    const wrongKey = await client({ merchantKey: 'other' }).parseNotification(valid);
    for (const result of [missing, wrongKey]) {
      expect(result.ok).toBe(false);
      if (!result.ok) expect(result.error.code).toBe('WEBHOOK_SIGNATURE_INVALID');
    }
  });

  it('rejects a body without required fields with VALIDATION_FAILED', async () => {
    const result = await client().parseNotification({ body: 'hash=abc&status=success' });
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.error.code).toBe('VALIDATION_FAILED');
  });
});
