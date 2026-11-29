import {
  createHttpClient,
  hmac,
  createPaymentClient,
  ok,
  type HttpClient,
  type HttpResponse,
} from '@kopru/core';
import {
  IYZICO_MOCK_NON_REFUNDABLE_CARD,
  IYZICO_MOCK_SECRET_KEY,
  IYZICO_MOCK_SETTLED_CARD,
  IYZICO_MOCK_SUCCESS_CARD,
  IYZICO_MOCK_THREEDS_INIT_FAIL_CARD,
  IYZICO_MOCK_THREEDS_MD0_CARD,
  IYZICO_MOCK_TIMEOUT_CARD,
} from '@kopru/mock-server';
import { describe, expect, it } from 'vitest';
import { iyzico } from '../src/index.js';
import {
  baseBuyer,
  buyer,
  chargeInput,
  mockConfig,
  notificationInput,
  threeDSInput,
} from './fixtures.js';

const client = (overrides: Parameters<typeof mockConfig>[0] = {}) =>
  createPaymentClient({ provider: iyzico(mockConfig(overrides)) });

/** Mock 3DS sayfasındaki gizli form alanlarını callback verisine çevirir (tarayıcının yapacağı POST). */
function callbackFields(html: string): Record<string, string> {
  const fields: Record<string, string> = {};
  for (const match of html.matchAll(/name="([^"]+)" value="([^"]*)"/g)) {
    const [, name, value] = match;
    if (name !== undefined && value !== undefined) fields[name] = value;
  }
  return fields;
}

/** Her isteğe aynı yanıtı veren sahte HTTP istemcisi. */
function stubHttp(response: HttpResponse): HttpClient & { paths: string[] } {
  const paths: string[] = [];
  return {
    paths,
    request(request) {
      paths.push(new URL(request.url).pathname);
      return Promise.resolve(ok(response));
    },
  };
}

describe('iyzico provider against the mock server', () => {
  it('charges a card (non-3DS)', async () => {
    const result = await client().charge(chargeInput());
    expect(result.ok, result.ok ? '' : result.error.message).toBe(true);
    if (!result.ok) return;
    expect(result.value).toMatchObject({
      orderId: 'ORDER-1',
      amount: { value: 1050, currency: 'TRY' },
      installments: 1,
      cardBin: '552879',
      cardLastFour: '0008',
    });
  });

  it.each([
    ['4111111111111129', 'PAYMENT_INSUFFICIENT_FUNDS', '10051'],
    ['4129111111111111', 'PAYMENT_CARD_DECLINED', '10005'],
    ['4125111111111115', 'PAYMENT_CARD_EXPIRED', '10054'],
    ['4124111111111116', 'PAYMENT_INVALID_CARD', '10084'],
    ['4121111111111119', 'PAYMENT_FRAUD_SUSPECTED', '10034'],
  ])('maps the failure card %s to %s', async (card, code, providerCode) => {
    const result = await client().charge(chargeInput(card));
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.error).toMatchObject({ code, providerCode, provider: 'iyzico' });
  });

  it('supports installments', async () => {
    const result = await client().charge({ ...chargeInput(), installments: 3 });
    expect(result.ok && result.value.installments).toBe(3);
  });

  it('returns VALIDATION_FAILED without a network call when iyzico-required fields are missing', async () => {
    const http = stubHttp({ status: 200, headers: {}, body: '{}' });
    const payments = createPaymentClient({ provider: iyzico(mockConfig()), http });
    const result = await payments.charge({
      ...chargeInput(),
      buyer: { ...baseBuyer, address: buyer.address },
    });
    expect(!result.ok && result.error.code).toBe('VALIDATION_FAILED');
    expect(http.paths).toHaveLength(0);
  });

  it('fails with PROVIDER_AUTHENTICATION_FAILED for wrong credentials', async () => {
    const result = await client({ secretKey: 'wrong' }).charge(chargeInput());
    expect(!result.ok && result.error.code).toBe('PROVIDER_AUTHENTICATION_FAILED');
  });

  it('times out with NETWORK_TIMEOUT', async () => {
    const payments = createPaymentClient({
      provider: iyzico(mockConfig()),
      http: { timeoutMs: 200 },
    });
    const result = await payments.charge(chargeInput(IYZICO_MOCK_TIMEOUT_CARD));
    expect(!result.ok && result.error.code).toBe('NETWORK_TIMEOUT');
  });

  describe('3D Secure', () => {
    it('initializes, then completes with the callback payload', async () => {
      const payments = client();
      const init = await payments.initThreeDS(threeDSInput());
      expect(init.ok, init.ok ? '' : init.error.message).toBe(true);
      if (!init.ok || init.value.action.type !== 'html') return;
      expect(init.value.transactionId).toBeDefined();

      const payload = callbackFields(init.value.action.html);
      expect(payload).toMatchObject({ status: 'success', mdStatus: '1' });
      const completed = await payments.completeThreeDS({ payload });
      expect(completed.ok, completed.ok ? '' : completed.error.message).toBe(true);
      if (!completed.ok) return;
      expect(completed.value).toMatchObject({
        transactionId: init.value.transactionId,
        orderId: 'ORDER-1',
        amount: { value: 1050, currency: 'TRY' },
      });
    });

    it('takes the order id from the server response, not from the tamperable callback', async () => {
      const payments = client();
      const init = await payments.initThreeDS(threeDSInput());
      if (!init.ok || init.value.action.type !== 'html') throw new Error('init failed');
      const completed = await payments.completeThreeDS({
        payload: { ...callbackFields(init.value.action.html), conversationId: 'ANOTHER-ORDER' },
      });
      expect(completed.ok && completed.value.orderId).toBe('ORDER-1');
    });

    it('falls back to the callback order id when the response has no basket id', async () => {
      const http = stubHttp({
        status: 200,
        headers: {},
        body: JSON.stringify({
          status: 'success',
          paymentId: '1',
          basketId: '',
          price: 1,
          paidPrice: 1,
          currency: 'TRY',
          installment: 1,
        }),
      });
      const payments = createPaymentClient({ provider: iyzico(mockConfig()), http });
      const completed = await payments.completeThreeDS({
        payload: { status: 'success', paymentId: '1', mdStatus: '1', conversationId: 'ORDER-7' },
      });
      expect(completed.ok && completed.value.orderId).toBe('ORDER-7');
    });

    it('fails with PAYMENT_THREEDS_FAILED when mdStatus is not 1 (no auth call)', async () => {
      const payments = client();
      const init = await payments.initThreeDS(threeDSInput(IYZICO_MOCK_THREEDS_MD0_CARD));
      if (!init.ok || init.value.action.type !== 'html') throw new Error('init failed');
      const result = await payments.completeThreeDS({
        payload: callbackFields(init.value.action.html),
      });
      expect(result.ok).toBe(false);
      if (result.ok) return;
      expect(result.error).toMatchObject({ code: 'PAYMENT_THREEDS_FAILED', providerCode: '0' });
    });

    it('maps card errors returned by the 3DS auth call', async () => {
      const payments = client();
      const init = await payments.initThreeDS(threeDSInput('4111111111111129'));
      if (!init.ok || init.value.action.type !== 'html') throw new Error('init failed');
      const result = await payments.completeThreeDS({
        payload: callbackFields(init.value.action.html),
      });
      expect(!result.ok && result.error.code).toBe('PAYMENT_INSUFFICIENT_FUNDS');
    });

    it('returns the initialization failure', async () => {
      const result = await client().initThreeDS(threeDSInput(IYZICO_MOCK_THREEDS_INIT_FAIL_CARD));
      expect(!result.ok && result.error.providerCode).toBe('10202');
    });

    it('fails when neither the callback nor the response carries the order id', async () => {
      const http = stubHttp({
        status: 200,
        headers: {},
        body: JSON.stringify({
          status: 'success',
          paymentId: '1',
          price: 1,
          paidPrice: 1,
          currency: 'TRY',
          installment: 1,
        }),
      });
      const payments = createPaymentClient({ provider: iyzico(mockConfig()), http });
      const result = await payments.completeThreeDS({
        payload: { status: 'success', paymentId: '1', mdStatus: '1' },
      });
      expect(!result.ok && result.error.code).toBe('PROVIDER_UNEXPECTED_RESPONSE');
      expect(http.paths).toEqual(['/iyzico/payment/3dsecure/auth']);
    });
  });

  describe('refund', () => {
    it('cancels a same-day payment after the refund endpoint asks for day end', async () => {
      const payments = client();
      const charged = await payments.charge(chargeInput());
      if (!charged.ok) throw new Error(charged.error.message);
      const refunded = await payments.refund({ transactionId: charged.value.transactionId });
      expect(refunded.ok, refunded.ok ? '' : refunded.error.message).toBe(true);
      if (!refunded.ok) return;
      expect(refunded.value).toMatchObject({
        refundId: `mock-cancel-${charged.value.transactionId}`,
        transactionId: charged.value.transactionId,
        amount: { value: 1050, currency: 'TRY' },
      });
    });

    it('refunds a settled payment with the amount-based refund endpoint', async () => {
      const payments = client();
      const charged = await payments.charge(chargeInput(IYZICO_MOCK_SETTLED_CARD));
      if (!charged.ok) throw new Error(charged.error.message);
      const refunded = await payments.refund({ transactionId: charged.value.transactionId });
      expect(refunded.ok && refunded.value.refundId).toBe(
        `mock-refund-${charged.value.transactionId}`,
      );
      const again = await payments.refund({ transactionId: charged.value.transactionId });
      expect(!again.ok && again.error.code).toBe('PAYMENT_REFUND_FAILED');
    });

    it('fails with PAYMENT_REFUND_FAILED for unknown or non-refundable payments', async () => {
      const payments = client();
      const unknown = await payments.refund({ transactionId: '1' });
      expect(!unknown.ok && unknown.error).toMatchObject({
        code: 'PAYMENT_REFUND_FAILED',
        providerCode: '5087',
      });

      const charged = await payments.charge(chargeInput(IYZICO_MOCK_NON_REFUNDABLE_CARD));
      if (!charged.ok) throw new Error(charged.error.message);
      const refunded = await payments.refund({ transactionId: charged.value.transactionId });
      expect(!refunded.ok && refunded.error.code).toBe('PAYMENT_REFUND_FAILED');
    });

    it('stops when the cancel fallback fails', async () => {
      const responses = [
        {
          status: 'success',
          paymentId: '1',
          price: 1,
          paidPrice: 1,
          currency: 'TRY',
          installment: 1,
        },
        { status: 'failure', errorCode: '10223' },
        { status: 'failure', errorCode: '10202' },
      ];
      const http: HttpClient = {
        request: () =>
          Promise.resolve(
            ok({ status: 200, headers: {}, body: JSON.stringify(responses.shift()) }),
          ),
      };
      const payments = createPaymentClient({ provider: iyzico(mockConfig()), http });
      const result = await payments.refund({ transactionId: '1' });
      expect(!result.ok && result.error).toMatchObject({
        code: 'PAYMENT_REFUND_FAILED',
        providerCode: '10202',
      });
    });

    it('rejects payment details in an unsupported currency', async () => {
      const http = stubHttp({
        status: 200,
        headers: {},
        body: JSON.stringify({
          status: 'success',
          paymentId: '1',
          price: 1,
          paidPrice: 1,
          currency: 'GBP',
          installment: 1,
        }),
      });
      const payments = createPaymentClient({ provider: iyzico(mockConfig()), http });
      const result = await payments.refund({ transactionId: '1' });
      expect(!result.ok && result.error.code).toBe('PROVIDER_UNEXPECTED_RESPONSE');
      expect(http.paths).toEqual(['/iyzico/payment/detail']);
    });
  });

  describe('response handling', () => {
    const chargeWith = (response: HttpResponse) =>
      createPaymentClient({ provider: iyzico(mockConfig()), http: stubHttp(response) }).charge(
        chargeInput(),
      );

    it('maps non-JSON 5xx responses to PROVIDER_UNAVAILABLE', async () => {
      const result = await chargeWith({ status: 503, headers: {}, body: '<html>down</html>' });
      expect(!result.ok && result.error.code).toBe('PROVIDER_UNAVAILABLE');
    });

    it('maps unrecognized responses to PROVIDER_UNEXPECTED_RESPONSE', async () => {
      const result = await chargeWith({ status: 200, headers: {}, body: '{"foo":1}' });
      expect(!result.ok && result.error.code).toBe('PROVIDER_UNEXPECTED_RESPONSE');
    });

    it('maps successful responses that miss required fields to PROVIDER_UNEXPECTED_RESPONSE', async () => {
      const result = await chargeWith({ status: 200, headers: {}, body: '{"status":"success"}' });
      expect(result.ok).toBe(false);
      if (result.ok) return;
      expect(result.error.code).toBe('PROVIDER_UNEXPECTED_RESPONSE');
      expect(JSON.stringify(result.error.details)).toContain('"path":"paymentId"');
    });

    it('sends a signed JSON request and never logs card data or secrets', async () => {
      const logged: string[] = [];
      const http = createHttpClient({
        hooks: {
          onRequest: (event) => {
            logged.push(JSON.stringify(event));
          },
        },
      });
      const payments = createPaymentClient({ provider: iyzico(mockConfig()), http });
      await payments.charge(chargeInput());
      const log = logged.join('\n');
      expect(log).toContain('/iyzico/payment/auth');
      expect(log).not.toContain('5528790000000008');
      expect(log).not.toContain('10000000146');
      expect(log).not.toMatch(/IYZWSv2 [A-Za-z0-9+/=]{20,}/);
      expect(log).not.toContain('"cvc":"123"');
    });
  });
});

describe('iyzico partial refund', () => {
  const tl = (value: number) => ({ value, currency: 'TRY' as const });

  it('refunds a settled payment in several parts and stops at the paid amount', async () => {
    const payments = client();
    const charged = await payments.charge(chargeInput(IYZICO_MOCK_SETTLED_CARD));
    if (!charged.ok) throw new Error(charged.error.message);
    const { transactionId } = charged.value;

    const first = await payments.refund({ transactionId, amount: tl(400) });
    expect(first.ok && first.value).toMatchObject({
      refundId: `mock-refund-${transactionId}`,
      transactionId,
      amount: tl(400),
    });
    const second = await payments.refund({ transactionId, amount: tl(600) });
    expect(second.ok && second.value.refundId).toBe(`mock-refund-${transactionId}-1000`);

    const over = await payments.refund({ transactionId, amount: tl(100) });
    expect(!over.ok && over.error).toMatchObject({
      code: 'PAYMENT_REFUND_FAILED',
      providerCode: '10245',
    });
  });

  it('treats an amount equal to the paid amount as a full refund (same-day cancel fallback)', async () => {
    const payments = client();
    const charged = await payments.charge(chargeInput());
    if (!charged.ok) throw new Error(charged.error.message);
    const refunded = await payments.refund({
      transactionId: charged.value.transactionId,
      amount: tl(1050),
    });
    expect(refunded.ok && refunded.value.refundId).toBe(
      `mock-cancel-${charged.value.transactionId}`,
    );
  });

  it('does not cancel a same-day payment for a partial refund', async () => {
    const payments = client();
    const charged = await payments.charge(chargeInput(IYZICO_MOCK_SUCCESS_CARD));
    if (!charged.ok) throw new Error(charged.error.message);
    const refunded = await payments.refund({
      transactionId: charged.value.transactionId,
      amount: tl(500),
    });
    expect(!refunded.ok && refunded.error).toMatchObject({
      code: 'PAYMENT_REFUND_FAILED',
      providerCode: '10223',
    });
    // Ödeme iptal edilmemiş olmalı: tam iade hâlâ iptal yoluyla yapılabilir.
    const full = await payments.refund({ transactionId: charged.value.transactionId });
    expect(full.ok).toBe(true);
  });

  it('rejects amounts above the paid amount or in another currency before calling refund', async () => {
    const detail = {
      status: 200,
      headers: {},
      body: JSON.stringify({
        status: 'success',
        paymentId: '1',
        price: 10.5,
        paidPrice: 10.5,
        currency: 'TRY',
        installment: 1,
      }),
    };
    const http = stubHttp(detail);
    const payments = createPaymentClient({ provider: iyzico(mockConfig()), http });
    const tooMuch = await payments.refund({ transactionId: '1', amount: tl(1051) });
    expect(!tooMuch.ok && tooMuch.error).toMatchObject({
      code: 'PAYMENT_REFUND_FAILED',
      details: { requested: 1051, paid: 1050 },
    });
    const currency = await payments.refund({
      transactionId: '1',
      amount: { value: 100, currency: 'USD' },
    });
    expect(!currency.ok && currency.error.code).toBe('VALIDATION_FAILED');
    expect(http.paths).toEqual(['/iyzico/payment/detail', '/iyzico/payment/detail']);
  });
});

describe('iyzico installment query', () => {
  const amount = { value: 10_000, currency: 'TRY' as const };

  it('returns card information and sorted options for a known BIN', async () => {
    const result = await client().queryInstallments({ bin: '5528 7900', amount });
    expect(result.ok, result.ok ? '' : result.error.message).toBe(true);
    if (!result.ok) return;
    expect(result.value).toEqual({
      bin: '55287900',
      bankName: 'Halkbank',
      bankCode: '12',
      cardType: 'credit',
      cardScheme: 'mastercard',
      cardFamily: 'Paraf',
      commercial: false,
      options: [
        { installments: 1, installmentAmount: amount, totalAmount: amount },
        {
          installments: 2,
          installmentAmount: { value: 5125, currency: 'TRY' },
          totalAmount: { value: 10_250, currency: 'TRY' },
        },
        {
          installments: 3,
          installmentAmount: { value: 3450, currency: 'TRY' },
          totalAmount: { value: 10_350, currency: 'TRY' },
        },
        {
          installments: 6,
          installmentAmount: { value: 1775, currency: 'TRY' },
          totalAmount: { value: 10_650, currency: 'TRY' },
        },
        {
          installments: 9,
          installmentAmount: { value: 1217, currency: 'TRY' },
          totalAmount: { value: 10_950, currency: 'TRY' },
        },
      ],
    });
  });

  it('returns only the single payment option for a debit card', async () => {
    const result = await client().queryInstallments({ bin: '460345', amount });
    expect(result.ok && result.value).toMatchObject({
      cardType: 'debit',
      cardScheme: 'visa',
      options: [{ installments: 1 }],
    });
  });

  it('sends the first six digits of a 7-digit BIN', async () => {
    const result = await client().queryInstallments({ bin: '5400360', amount });
    expect(result.ok && result.value).toMatchObject({ bin: '5400360', cardFamily: 'Bonus' });
  });

  it('fails with PAYMENT_INVALID_CARD for an unknown BIN', async () => {
    const result = await client().queryInstallments({ bin: '999999', amount });
    expect(!result.ok && result.error).toMatchObject({
      code: 'PAYMENT_INVALID_CARD',
      provider: 'iyzico',
    });
  });

  it('rejects non-TRY amounts without a network call', async () => {
    const http = stubHttp({ status: 200, headers: {}, body: '{}' });
    const payments = createPaymentClient({ provider: iyzico(mockConfig()), http });
    const result = await payments.queryInstallments({
      bin: '552879',
      amount: { value: 100, currency: 'EUR' },
    });
    expect(!result.ok && result.error.code).toBe('VALIDATION_FAILED');
    expect(http.paths).toEqual([]);
  });

  it('accepts string amounts, drops zero-priced and duplicate options, adds the single payment', async () => {
    const http = stubHttp({
      status: 200,
      headers: {},
      body: JSON.stringify({
        status: 'success',
        installmentDetails: [
          {
            cardAssociation: 'DINERS',
            installmentPrices: [
              { installmentNumber: 3, installmentPrice: '34.50', totalPrice: '103.50' },
              { installmentNumber: 3, installmentPrice: '35.00', totalPrice: '105.00' },
              { installmentNumber: 6, installmentPrice: 0, totalPrice: 0 },
            ],
          },
        ],
      }),
    });
    const payments = createPaymentClient({ provider: iyzico(mockConfig()), http });
    const result = await payments.queryInstallments({ bin: '123456', amount });
    expect(result.ok && result.value).toEqual({
      bin: '123456',
      cardScheme: 'other',
      options: [
        { installments: 1, installmentAmount: amount, totalAmount: amount },
        {
          installments: 3,
          installmentAmount: { value: 3450, currency: 'TRY' },
          totalAmount: { value: 10_350, currency: 'TRY' },
        },
      ],
    });
    expect(http.paths).toEqual(['/iyzico/payment/iyzipos/installment']);
  });

  it('maps unparseable installment amounts to PROVIDER_UNEXPECTED_RESPONSE', async () => {
    const http = stubHttp({
      status: 200,
      headers: {},
      body: JSON.stringify({
        status: 'success',
        installmentDetails: [
          {
            installmentPrices: [
              { installmentNumber: 2, installmentPrice: 'abc', totalPrice: '1.00' },
            ],
          },
        ],
      }),
    });
    const payments = createPaymentClient({ provider: iyzico(mockConfig()), http });
    const result = await payments.queryInstallments({ bin: '123456', amount });
    expect(!result.ok && result.error.code).toBe('PROVIDER_UNEXPECTED_RESPONSE');
  });
});

describe('iyzico notifications', () => {
  const payments = createPaymentClient({
    provider: iyzico({ apiKey: 'k', secretKey: IYZICO_MOCK_SECRET_KEY }),
  });

  it('accepts a signed notification and acknowledges with 200', async () => {
    const result = await payments.parseNotification(notificationInput());
    expect(result.ok, result.ok ? '' : result.error.message).toBe(true);
    if (!result.ok) return;
    expect(result.value).toEqual({
      notification: {
        orderId: 'ORDER-1',
        transactionId: '10000001',
        status: 'succeeded',
        providerStatus: 'SUCCESS',
        occurredAt: '2026-11-21T13:00:00+03:00',
      },
      acknowledgement: { status: 200, contentType: 'text/plain; charset=utf-8', body: 'OK' },
    });
  });

  it.each([
    ['FAILURE', 'failed'],
    ['INIT_THREEDS', 'pending'],
    ['CALLBACK_THREEDS', 'pending'],
    ['SOMETHING_NEW', 'pending'],
  ])('maps status %s to %s', async (status, expected) => {
    const result = await payments.parseNotification(
      notificationInput({ status, iyziEventType: 'THREE_DS_AUTH' }),
    );
    expect(result.ok && result.value.notification).toMatchObject({
      status: expected,
      providerStatus: status,
    });
  });

  it('reads second-based event times', async () => {
    const result = await payments.parseNotification(
      notificationInput({ iyziEventTime: Date.parse('2026-11-21T10:00:00Z') / 1000 }),
    );
    expect(result.ok && result.value.notification.occurredAt).toBe('2026-11-21T13:00:00+03:00');
  });

  it('rejects tampered bodies, wrong keys and missing signatures', async () => {
    const valid = notificationInput();
    const tampered = await payments.parseNotification({
      ...valid,
      body: valid.body.replace('ORDER-1', 'ORDER-2'),
    });
    expect(!tampered.ok && tampered.error).toMatchObject({
      code: 'WEBHOOK_SIGNATURE_INVALID',
      provider: 'iyzico',
    });

    const wrongKey = await payments.parseNotification(notificationInput({ secretKey: 'other' }));
    expect(!wrongKey.ok && wrongKey.error.code).toBe('WEBHOOK_SIGNATURE_INVALID');

    const missing = await payments.parseNotification({ body: valid.body });
    expect(!missing.ok && missing.error.code).toBe('WEBHOOK_SIGNATURE_INVALID');
  });

  it('accepts the signature header in any case and an upper-case hex signature', async () => {
    const valid = notificationInput();
    const signature = valid.headers?.['X-IYZ-SIGNATURE-V3'] ?? '';
    const result = await payments.parseNotification({
      headers: { 'x-iyz-Signature-V3': signature.toUpperCase() },
      body: valid.body,
    });
    expect(result.ok).toBe(true);
  });

  it('verifies the hosted payment page (token) format', async () => {
    const secret = IYZICO_MOCK_SECRET_KEY;
    const body = {
      paymentConversationId: 'ORDER-9',
      token: 'tok-1',
      iyziPaymentId: 42,
      status: 'SUCCESS',
      iyziEventType: 'CHECKOUT_FORM_AUTH',
    };
    const signature = hmac('sha256', secret, `${secret}CHECKOUT_FORM_AUTH42tok-1ORDER-9SUCCESS`);
    const result = await payments.parseNotification({
      headers: { 'X-IYZ-SIGNATURE-V3': signature },
      body: JSON.stringify(body),
    });
    expect(result.ok && result.value.notification).toMatchObject({
      orderId: 'ORDER-9',
      transactionId: '42',
      status: 'succeeded',
    });

    const withoutId = await payments.parseNotification({
      headers: { 'X-IYZ-SIGNATURE-V3': signature },
      body: JSON.stringify({ ...body, iyziPaymentId: undefined }),
    });
    expect(!withoutId.ok && withoutId.error.code).toBe('WEBHOOK_SIGNATURE_INVALID');
  });

  it('returns VALIDATION_FAILED for bodies that are not iyzico webhooks', async () => {
    const headers = { 'X-IYZ-SIGNATURE-V3': 'abc' };
    const notJson = await payments.parseNotification({ headers, body: 'status=SUCCESS' });
    expect(!notJson.ok && notJson.error.code).toBe('VALIDATION_FAILED');
    const incomplete = await payments.parseNotification({ headers, body: '{"status":"SUCCESS"}' });
    expect(!incomplete.ok && incomplete.error.code).toBe('VALIDATION_FAILED');
  });

  it('rejects signed events that are not payment results', async () => {
    const result = await payments.parseNotification(
      notificationInput({ iyziEventType: 'CONTACTLESS_REFUND' }),
    );
    expect(!result.ok && result.error).toMatchObject({
      code: 'PROVIDER_UNEXPECTED_RESPONSE',
      details: { iyziEventType: 'CONTACTLESS_REFUND' },
    });
  });
});
