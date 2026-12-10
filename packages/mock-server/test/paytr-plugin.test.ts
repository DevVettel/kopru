import { ConfigurationError, hmac } from '@kopru/core';
import { describe, expect, it } from 'vitest';
import { z } from 'zod';
import {
  PAYTR_MOCK_DEBIT_CARD,
  PAYTR_MOCK_MERCHANT_ID,
  PAYTR_MOCK_MERCHANT_KEY,
  PAYTR_MOCK_MERCHANT_SALT,
  PAYTR_MOCK_SUCCESS_CARD,
  PAYTR_MOCK_THREEDS_PATH,
  createMockApp,
  createPaytrMockNotification,
  createPaytrMockPlugin,
  paytrPlugin,
  type MockPlugin,
} from '../src/index.js';

/** Sağlayıcı paketinden bağımsız token hesabı: `base64(HMAC-SHA256(key, mesaj + salt))`. */
const token = (message: string, key = PAYTR_MOCK_MERCHANT_KEY) =>
  hmac('sha256', key, `${message}${PAYTR_MOCK_MERCHANT_SALT}`, 'base64');

const form = (fields: Record<string, string>) => ({
  method: 'POST',
  headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
  body: new URLSearchParams(fields).toString(),
});

const Json = z.record(z.string(), z.unknown());

function setup(plugin: MockPlugin = paytrPlugin) {
  const { app } = createMockApp({ plugins: [plugin] });
  const post = (path: string, fields: Record<string, string>, init: RequestInit = {}) =>
    app.request(`/paytr${path}`, { ...form(fields), ...init });
  const json = async (path: string, fields: Record<string, string>) =>
    Json.parse(await (await post(path, fields)).json());
  return { post, json };
}

function paymentForm(
  merchantOid: string,
  cardNumber = PAYTR_MOCK_SUCCESS_CARD,
  overrides: Record<string, string> = {},
): Record<string, string> {
  const fields = {
    merchant_id: PAYTR_MOCK_MERCHANT_ID,
    user_ip: '127.0.0.1',
    merchant_oid: merchantOid,
    email: 'test@example.com',
    payment_amount: '10.50',
    payment_type: 'card',
    installment_count: '0',
    currency: 'TL',
    test_mode: '1',
    non_3d: '0',
    ...overrides,
  };
  const message = [
    fields.merchant_id,
    fields.user_ip,
    fields.merchant_oid,
    fields.email,
    fields.payment_amount,
    fields.payment_type,
    fields.installment_count,
    fields.currency,
    fields.test_mode,
    fields.non_3d,
  ].join('');
  return {
    ...fields,
    paytr_token: token(message),
    merchant_ok_url: `https://shop.example/ok?merchant_oid=${merchantOid}`,
    merchant_fail_url: `https://shop.example/fail?merchant_oid=${merchantOid}`,
    user_name: 'Test Kullanıcı',
    user_address: 'Örnek Sokak No: 1',
    user_phone: '+905320000000',
    user_basket: JSON.stringify([['Ürün', '10.50', 1]]),
    cc_owner: 'PAYTR TEST',
    card_number: cardNumber,
    expiry_month: '12',
    expiry_year: '30',
    cvv: '000',
  };
}

const statusFields = (oid: string, key?: string) => ({
  merchant_id: PAYTR_MOCK_MERCHANT_ID,
  merchant_oid: oid,
  paytr_token: token(`${PAYTR_MOCK_MERCHANT_ID}${oid}`, key),
});

const refundFields = (oid: string, amount: string) => ({
  merchant_id: PAYTR_MOCK_MERCHANT_ID,
  merchant_oid: oid,
  return_amount: amount,
  paytr_token: token(`${PAYTR_MOCK_MERCHANT_ID}${oid}${amount}`),
});

/** Bildirim gönderimlerini kaydeden `fetch`. */
function recordingFetch(calls: { url: string; body: string }[]): typeof fetch {
  return (url, init) => {
    calls.push({
      url: typeof url === 'string' ? url : '',
      body: typeof init?.body === 'string' ? init.body : '',
    });
    return Promise.resolve(new Response('OK'));
  };
}

async function pay(
  mock: ReturnType<typeof setup>,
  oid: string,
  card?: string,
  overrides?: Record<string, string>,
) {
  const page = await mock.post('/odeme', paymentForm(oid, card, overrides));
  expect(page.status).toBe(200);
  expect(await page.text()).toContain(PAYTR_MOCK_THREEDS_PATH);
  return mock.post(PAYTR_MOCK_THREEDS_PATH, { merchant_oid: oid }, { redirect: 'manual' });
}

describe('PayTR mock: payment form and 3DS', () => {
  it('redirects to merchant_ok_url after a successful payment', async () => {
    const mock = setup();
    const result = await pay(mock, 'OK1');
    expect(result.status).toBe(302);
    expect(result.headers.get('location')).toBe('https://shop.example/ok?merchant_oid=OK1');
  });

  it('posts fail_message to merchant_fail_url for failure cards', async () => {
    const result = await pay(setup(), 'FAIL1', '4111110000000013');
    expect(result.status).toBe(200);
    const html = await result.text();
    expect(html).toContain('https://shop.example/fail?merchant_oid=FAIL1');
    expect(html).toContain('Yetersiz bakiye');
  });

  it.each([
    ['an invalid token', { ...paymentForm('BAD1'), paytr_token: 'bozuk' }, 'paytr_token gecersiz'],
    ['a non-3D request', paymentForm('BAD1', undefined, { non_3d: '1' }), 'Non3D'],
    ['a missing field', { ...paymentForm('BAD1'), email: '' }, 'Zorunlu alan'],
  ])('rejects %s', async (_, fields, message) => {
    const response = await setup().post('/odeme', fields);
    expect(response.status).toBe(400);
    expect(await response.text()).toContain(message);
  });

  it('rejects a second payment for a paid order and an unknown 3DS completion', async () => {
    const mock = setup();
    await pay(mock, 'DUP1');
    expect((await mock.post('/odeme', paymentForm('DUP1'))).status).toBe(400);
    expect((await mock.post(PAYTR_MOCK_THREEDS_PATH, { merchant_oid: 'NOPE' })).status).toBe(400);
  });

  it('fails installment payments on a debit card with reason 8', async () => {
    const calls: { url: string; body: string }[] = [];
    const plugin = createPaytrMockPlugin({
      notificationUrl: 'https://shop.example/paytr/notify',
      fetch: recordingFetch(calls),
    });
    await pay(setup(plugin), 'INST1', PAYTR_MOCK_DEBIT_CARD, { installment_count: '3' });
    const body = new URLSearchParams(calls[0]?.body);
    expect(body.get('status')).toBe('failed');
    expect(body.get('failed_reason_code')).toBe('8');
  });
});

describe('PayTR mock: notifications', () => {
  it('posts a signed notification with the interest-inclusive total', async () => {
    const calls: { url: string; body: string }[] = [];
    const plugin = createPaytrMockPlugin({
      notificationUrl: 'https://shop.example/paytr/notify',
      fetch: recordingFetch(calls),
    });
    await pay(setup(plugin), 'NOTIFY1', PAYTR_MOCK_SUCCESS_CARD, {
      installment_count: '3',
      card_type: 'world',
    });
    expect(calls).toHaveLength(1);
    expect(calls[0]?.url).toBe('https://shop.example/paytr/notify');
    const body = new URLSearchParams(calls[0]?.body);
    // 3 taksit: %2,5 vade farkı → 1050 + 26 = 1076 kuruş.
    expect(body.get('total_amount')).toBe('1076');
    expect(body.get('payment_amount')).toBe('1050');
    expect(body.get('hash')).toBe(
      hmac(
        'sha256',
        PAYTR_MOCK_MERCHANT_KEY,
        `NOTIFY1${PAYTR_MOCK_MERCHANT_SALT}success1076`,
        'base64',
      ),
    );
  });

  it('ignores delivery failures', async () => {
    const plugin = createPaytrMockPlugin({
      notificationUrl: 'https://shop.example/paytr/notify',
      fetch: () => Promise.reject(new Error('connection refused')),
    });
    expect((await pay(setup(plugin), 'NOTIFY2')).status).toBe(302);
  });

  it('createPaytrMockNotification sends total_amount 0 on failure', () => {
    const notification = createPaytrMockNotification({
      merchantOid: 'X1',
      status: 'failed',
      totalAmount: 1050,
      merchantKey: 'k',
      merchantSalt: 's',
    });
    const body = new URLSearchParams(notification.body);
    expect(body.get('total_amount')).toBe('0');
    expect(body.get('payment_amount')).toBe('1050');
    expect(body.get('failed_reason_code')).toBe('0');
  });

  it('validates plugin options', () => {
    expect(() => createPaytrMockPlugin({ notificationUrl: 'ftp://x' })).toThrow(ConfigurationError);
  });
});

describe('PayTR mock: status query and refunds', () => {
  it('reports a paid order and its refunds', async () => {
    const mock = setup();
    await pay(mock, 'REF1');
    expect(await mock.json('/odeme/iade', refundFields('REF1', '3.00'))).toMatchObject({
      status: 'success',
      merchant_oid: 'REF1',
      return_amount: '3.00',
    });
    const status = await mock.json('/odeme/durum-sorgu', statusFields('REF1'));
    expect(status).toMatchObject({
      status: 'success',
      payment_amount: '10,50',
      currency: 'TL',
      taksit: '0',
      kart_marka: 'WORLD',
      masked_pan: '435508****4358',
      returns: [{ return_amount: '3,00' }],
    });
    expect(String(status.payment_date)).toMatch(/^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}$/);
  });

  it('rejects refunds above the remaining amount, unknown orders and bad tokens', async () => {
    const mock = setup();
    await pay(mock, 'REF2');
    expect(await mock.json('/odeme/iade', refundFields('REF2', '10.51'))).toMatchObject({
      err_no: '009',
    });
    expect(await mock.json('/odeme/iade', refundFields('REF2', '0'))).toMatchObject({
      err_no: '003',
    });
    expect(await mock.json('/odeme/iade', refundFields('NOPE', '1.00'))).toMatchObject({
      err_no: '005',
    });
    expect(
      await mock.json('/odeme/iade', { ...refundFields('REF2', '1.00'), paytr_token: 'x' }),
    ).toMatchObject({ err_no: '004' });
    expect(await mock.json('/odeme/iade', {})).toMatchObject({ err_no: '001' });
  });

  it('returns 004 for unpaid orders and 003 for bad tokens', async () => {
    const mock = setup();
    expect(await mock.json('/odeme/durum-sorgu', statusFields('NOPE'))).toMatchObject({
      err_no: '004',
    });
    expect(await mock.json('/odeme/durum-sorgu', statusFields('NOPE', 'wrong'))).toMatchObject({
      err_no: '003',
    });
    expect(await mock.json('/odeme/durum-sorgu', {})).toMatchObject({ err_no: '001' });
  });
});

describe('PayTR mock: BIN and installment rates', () => {
  const binFields = (bin: string) => ({
    merchant_id: PAYTR_MOCK_MERCHANT_ID,
    bin_number: bin,
    paytr_token: token(`${bin}${PAYTR_MOCK_MERCHANT_ID}`),
  });

  it('answers known and unknown BINs', async () => {
    const mock = setup();
    expect(await mock.json('/odeme/api/bin-detail', binFields('43550843'))).toMatchObject({
      status: 'success',
      brand: 'world',
      schema: 'VISA',
      businessCard: 'n',
    });
    expect(await mock.json('/odeme/api/bin-detail', binFields('123456'))).toEqual({
      status: 'failed',
    });
    expect(
      await mock.json('/odeme/api/bin-detail', { ...binFields('435508'), paytr_token: 'x' }),
    ).toMatchObject({ status: 'error' });
    expect(await mock.json('/odeme/api/bin-detail', {})).toMatchObject({ status: 'error' });
  });

  it('returns rate tables per card program', async () => {
    const mock = setup();
    const fields = {
      merchant_id: PAYTR_MOCK_MERCHANT_ID,
      request_id: 'req1',
      paytr_token: token(`${PAYTR_MOCK_MERCHANT_ID}req1`),
    };
    const rates = await mock.json('/odeme/taksit-oranlari', fields);
    expect(rates).toMatchObject({
      status: 'success',
      request_id: 'req1',
      max_inst_non_bus: '9',
      oranlar: { world: { taksit_2: 1.25, taksit_12: 13.75 } },
    });
    expect(
      await mock.json('/odeme/taksit-oranlari', { ...fields, paytr_token: 'x' }),
    ).toMatchObject({ status: 'error' });
    expect(await mock.json('/odeme/taksit-oranlari', {})).toMatchObject({ status: 'error' });
  });
});
