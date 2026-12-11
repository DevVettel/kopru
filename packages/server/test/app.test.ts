import { ConfigurationError, ERROR_CATALOG } from '@kopru/core';
import {
  IYZICO_MOCK_SECRET_KEY,
  YURTICI_MOCK_DELIVERED_KEY,
  createIyzicoMockNotification,
} from '@kopru/mock-server';
import { describe, expect, it, vi } from 'vitest';
import { createServer, type ServerLogEvent } from '../src/index.js';
import {
  API_KEY,
  AUTH,
  chargeBody,
  formFields,
  jsonRequest,
  providers,
  readJson,
  shipmentBody,
  testServer,
  threeDSBody,
} from './fixtures.js';

/** iyzico mock'unda yetersiz bakiye ile reddedilen kart. */
const DECLINED_CARD = '4111111111111129';

describe('createServer', () => {
  it('sağlayıcı, API anahtarı veya geçerli seçenek olmadan oluşturulmaz', () => {
    expect(() => createServer({ apiKeys: [API_KEY] })).toThrow(/At least one provider/);
    expect(() => createServer({ payment: providers.iyzico(), apiKeys: [] })).toThrow(
      ConfigurationError,
    );
    expect(() =>
      createServer({ payment: providers.iyzico(), apiKeys: [API_KEY], bodyLimitBytes: -1 }),
    ).toThrow(/Invalid server options/);
  });

  it('sağlayıcının türünü denetler', () => {
    // Elle yanlış türde sağlayıcı verilmesi (ör. JavaScript kullanıcıları) başlangıçta yakalanır.
    const cargoAsPayment = providers.yurtici() as unknown as ReturnType<typeof providers.iyzico>;
    expect(() => createServer({ payment: cargoAsPayment, apiKeys: [API_KEY] })).toThrow(
      /must be a payment provider/,
    );
  });

  it('insecureNoAuth ile anahtarsız çalışır ve uyarı loglar', async () => {
    const events: ServerLogEvent[] = [];
    const app = createServer({
      cargo: providers.yurtici(),
      insecureNoAuth: true,
      logger: (event) => events.push(event),
    });
    expect(events[0]).toMatchObject({ type: 'warning' });
    const response = await app.request(
      `/v1/cargo/shipments/${YURTICI_MOCK_DELIVERED_KEY}/tracking`,
    );
    expect(response.status).toBe(200);
  });
});

describe('kimlik doğrulama ve sistem uçları', () => {
  const app = testServer();

  it('API anahtarı olmadan 401 ve hata zarfı döner', async () => {
    const response = await app.request('/v1/payments/charge', { method: 'POST' });
    expect(response.status).toBe(401);
    expect(response.headers.get('WWW-Authenticate')).toBe('Bearer');
    const body = await readJson(response);
    expect(body).toMatchObject({
      error: {
        code: 'SERVER_UNAUTHORIZED',
        category: 'server',
        userMessage: ERROR_CATALOG.SERVER_UNAUTHORIZED.userMessage,
      },
    });
    expect(body.requestId).toBe(response.headers.get('X-Request-Id'));

    const wrong = await app.request('/v1/payments/charge', {
      method: 'POST',
      headers: { Authorization: 'Bearer wrong-key-wrong-key' },
    });
    expect(wrong.status).toBe(401);
  });

  it('/health, /ready ve /openapi.json kimlik doğrulamasızdır', async () => {
    const health = await app.request('/health');
    expect(await health.json()).toEqual({ status: 'ok' });
    const ready = await app.request('/ready');
    expect(ready.status).toBe(200);
    expect(await ready.json()).toEqual({
      status: 'ready',
      providers: { payment: 'iyzico', cargo: 'yurtici' },
    });
    const openapi = await app.request('/openapi.json');
    expect(await readJson(openapi)).toMatchObject({ openapi: '3.1.0' });
  });

  it('isReady false iken /ready 503 döner', async () => {
    const draining = testServer({ isReady: () => false });
    const response = await draining.request('/ready');
    expect(response.status).toBe(503);
    expect(await readJson(response)).toMatchObject({ status: 'draining' });
  });

  it('istemcinin geçerli X-Request-Id değerini kullanır, geçersizini değiştirir', async () => {
    const kept = await app.request('/health', { headers: { 'X-Request-Id': 'client-1.a:b' } });
    expect(kept.headers.get('X-Request-Id')).toBe('client-1.a:b');
    const replaced = await app.request('/health', { headers: { 'X-Request-Id': 'bad id\n' } });
    expect(replaced.headers.get('X-Request-Id')).toMatch(/^req_[0-9a-f]{24}$/);
  });

  it('bilinmeyen uçta SERVER_NOT_FOUND döner', async () => {
    const response = await jsonRequest(app, 'GET', '/v1/unknown');
    expect(response.status).toBe(404);
    expect(await readJson(response)).toMatchObject({ error: { code: 'SERVER_NOT_FOUND' } });
  });

  it('yapılandırılmamış alanın uçlarında SERVER_NOT_FOUND döner', async () => {
    const paymentOnly = createServer({ payment: providers.iyzico(), apiKeys: [API_KEY] });
    const response = await jsonRequest(paymentOnly, 'POST', '/v1/cargo/shipments', {});
    expect(response.status).toBe(404);
    expect(await readJson(response)).toMatchObject({
      error: {
        code: 'SERVER_NOT_FOUND',
        message: 'No cargo provider is configured on this server',
      },
    });
  });
});

describe('istek gövdesi', () => {
  const app = testServer({ bodyLimitBytes: 64 });

  it('JSON olmayan içerik tipini ve bozuk JSON gövdeyi 400 ile reddeder', async () => {
    const text = await app.request('/v1/payments/refunds', {
      method: 'POST',
      headers: { ...AUTH, 'Content-Type': 'text/plain' },
      body: '{}',
    });
    expect(text.status).toBe(400);
    expect(await readJson(text)).toMatchObject({ error: { code: 'SERVER_MALFORMED_REQUEST' } });

    const broken = await app.request('/v1/payments/refunds', {
      method: 'POST',
      headers: { ...AUTH, 'Content-Type': 'application/json' },
      body: '{',
    });
    expect(broken.status).toBe(400);
  });

  it('üst sınırı aşan gövdeyi 413 ile reddeder (Content-Length olmadan da)', async () => {
    const declared = await jsonRequest(app, 'POST', '/v1/payments/refunds', {
      transactionId: 'x'.repeat(100),
    });
    expect(declared.status).toBe(413);
    expect(await readJson(declared)).toMatchObject({ error: { code: 'SERVER_PAYLOAD_TOO_LARGE' } });

    const chunks = ['{"transactionId":"', 'y'.repeat(80), '"}'];
    const stream = new ReadableStream<Uint8Array>({
      start(controller) {
        for (const chunk of chunks) controller.enqueue(new TextEncoder().encode(chunk));
        controller.close();
      },
    });
    const streamed = await app.request('/v1/payments/refunds', {
      method: 'POST',
      headers: { ...AUTH, 'Content-Type': 'application/json' },
      body: stream,
      duplex: 'half',
    });
    expect(streamed.status).toBe(413);
  });

  it('şemaya uymayan gövdeyi 422 VALIDATION_FAILED ile döner', async () => {
    const response = await jsonRequest(testServer(), 'POST', '/v1/payments/charge', {
      orderId: '',
    });
    expect(response.status).toBe(422);
    const body = await readJson(response);
    expect(body).toMatchObject({ error: { code: 'VALIDATION_FAILED', category: 'validation' } });
    expect(JSON.stringify(body)).toContain('orderId');
  });
});

describe('ödeme uçları (iyzico mock)', () => {
  const app = testServer();

  it('tahsilat yapar ve iade eder', async () => {
    const charged = await jsonRequest(app, 'POST', '/v1/payments/charge', chargeBody());
    expect(charged.status).toBe(200);
    const charge = await readJson(charged);
    expect(charge).toMatchObject({ orderId: 'ORDER-1', amount: { value: 1050, currency: 'TRY' } });

    const refunded = await jsonRequest(app, 'POST', '/v1/payments/refunds', {
      transactionId: charge.transactionId,
    });
    expect(refunded.status).toBe(200);
    expect(await readJson(refunded)).toMatchObject({ transactionId: charge.transactionId });
  });

  it('kart reddini 402 ve sağlayıcı koduyla döner', async () => {
    const response = await jsonRequest(
      app,
      'POST',
      '/v1/payments/charge',
      chargeBody(DECLINED_CARD),
    );
    expect(response.status).toBe(402);
    expect(await readJson(response)).toMatchObject({
      error: {
        code: 'PAYMENT_INSUFFICIENT_FUNDS',
        category: 'payment',
        provider: 'iyzico',
        providerCode: '10051',
        retryable: false,
      },
    });
  });

  it('3D Secure başlatır ve callback verisiyle tamamlar', async () => {
    const init = await jsonRequest(app, 'POST', '/v1/payments/3ds/init', threeDSBody());
    expect(init.status).toBe(200);
    const initBody = await readJson(init);
    const action = initBody.action as { type: string; html: string };
    expect(action.type).toBe('html');

    const completed = await jsonRequest(app, 'POST', '/v1/payments/3ds/complete', {
      payload: formFields(action.html),
    });
    expect(completed.status).toBe(200);
    expect(await readJson(completed)).toMatchObject({
      orderId: 'ORDER-3DS',
      transactionId: initBody.transactionId,
    });
  });

  it('taksit seçeneklerini sorgular', async () => {
    const response = await jsonRequest(app, 'POST', '/v1/payments/installments/query', {
      bin: '552879',
      amount: { value: 10_000, currency: 'TRY' },
    });
    expect(response.status).toBe(200);
    const body = await readJson(response);
    expect(body.bin).toBe('552879');
    expect(Array.isArray(body.options)).toBe(true);
  });

  it('desteklenmeyen yetenekte 501 döner', async () => {
    const paytrApp = createServer({ payment: providers.paytr(), apiKeys: [API_KEY] });
    const response = await jsonRequest(paytrApp, 'POST', '/v1/payments/charge', chargeBody());
    expect(response.status).toBe(501);
    expect(await readJson(response)).toMatchObject({
      error: { code: 'PROVIDER_CAPABILITY_NOT_SUPPORTED' },
    });
  });
});

describe('sağlayıcı bildirimleri', () => {
  function signedNotification(): { headers: Record<string, string>; body: string } {
    const notification = createIyzicoMockNotification({
      paymentId: '10000001',
      paymentConversationId: 'ORDER-1',
      iyziEventTime: Date.parse('2026-11-21T10:00:00Z'),
      secretKey: IYZICO_MOCK_SECRET_KEY,
    });
    return { headers: { ...notification.headers }, body: notification.body };
  }

  it('imzayı doğrular, kancayı çağırır ve sağlayıcının onayını döner (API anahtarsız)', async () => {
    const onPaymentNotification = vi.fn();
    const app = testServer({ onPaymentNotification });
    const { headers, body } = signedNotification();
    const response = await app.request('/v1/payments/notifications/iyzico', {
      method: 'POST',
      headers: { ...headers, 'Content-Type': 'application/json' },
      body,
    });
    expect(response.status).toBe(200);
    expect(onPaymentNotification).toHaveBeenCalledTimes(1);
    expect(onPaymentNotification.mock.calls[0]?.[0]).toMatchObject({
      provider: 'iyzico',
      requestId: response.headers.get('X-Request-Id'),
      notification: { orderId: 'ORDER-1', status: 'succeeded' },
    });
  });

  it('geçersiz imzada 401 WEBHOOK_SIGNATURE_INVALID döner', async () => {
    const { headers, body } = signedNotification();
    const response = await testServer().request('/v1/payments/notifications/iyzico', {
      method: 'POST',
      headers,
      body: body.replace('ORDER-1', 'ORDER-2'),
    });
    expect(response.status).toBe(401);
    expect(await readJson(response)).toMatchObject({
      error: { code: 'WEBHOOK_SIGNATURE_INVALID' },
    });
  });

  it('PayTR onayını düz metin olarak döner', async () => {
    const { PAYTR_MOCK_MERCHANT_KEY, PAYTR_MOCK_MERCHANT_SALT, createPaytrMockNotification } =
      await import('@kopru/mock-server');
    const app = createServer({ payment: providers.paytr(), apiKeys: [API_KEY] });
    const notification = createPaytrMockNotification({
      merchantOid: 'ORDER1',
      totalAmount: 1050,
      merchantKey: PAYTR_MOCK_MERCHANT_KEY,
      merchantSalt: PAYTR_MOCK_MERCHANT_SALT,
    });
    const response = await app.request('/v1/payments/notifications/paytr', {
      method: 'POST',
      headers: notification.headers,
      body: notification.body,
    });
    expect(response.status).toBe(200);
    expect(await response.text()).toBe('OK');
  });

  it('yapılandırılmamış sağlayıcı için 404, kanca hatasında 500 döner', async () => {
    const { headers, body } = signedNotification();
    const unknown = await testServer().request('/v1/payments/notifications/paytr', {
      method: 'POST',
      headers,
      body,
    });
    expect(unknown.status).toBe(404);

    const events: ServerLogEvent[] = [];
    const failing = testServer({
      onPaymentNotification: () => {
        throw new Error('db down: password=hunter2');
      },
      logger: (event) => events.push(event),
    });
    const response = await failing.request('/v1/payments/notifications/iyzico', {
      method: 'POST',
      headers,
      body,
    });
    expect(response.status).toBe(500);
    expect(await readJson(response)).toMatchObject({
      error: { code: 'SERVER_INTERNAL_ERROR', retryable: true },
    });
    const errorEvent = events.find((event) => event.type === 'error');
    expect(errorEvent).toBeDefined();
    expect(JSON.stringify(errorEvent)).not.toContain('hunter2');
  });
});

describe('kargo uçları (Yurtiçi mock)', () => {
  const app = testServer();

  it('gönderi oluşturur (201), takip eder ve iptal eder', async () => {
    const created = await jsonRequest(
      app,
      'POST',
      '/v1/cargo/shipments',
      shipmentBody('KOPRU-SRV-1'),
    );
    expect(created.status).toBe(201);
    expect(await readJson(created)).toMatchObject({ referenceId: 'KOPRU-SRV-1' });

    const cancelled = await jsonRequest(app, 'DELETE', '/v1/cargo/shipments/KOPRU-SRV-1');
    expect(cancelled.status).toBe(200);
    expect(await readJson(cancelled)).toMatchObject({ status: 'cancelled' });
  });

  it('teslim edilmiş gönderinin hareketlerini döner', async () => {
    const response = await jsonRequest(
      app,
      'GET',
      `/v1/cargo/shipments/${YURTICI_MOCK_DELIVERED_KEY}/tracking`,
    );
    expect(response.status).toBe(200);
    const body = await readJson(response);
    expect(body).toMatchObject({ referenceId: YURTICI_MOCK_DELIVERED_KEY, status: 'delivered' });
    expect(Array.isArray(body.events)).toBe(true);
  });

  it('bilinmeyen gönderide 404, geçersiz `by` değerinde 422 döner', async () => {
    const missing = await jsonRequest(app, 'GET', '/v1/cargo/shipments/NOPE-404/tracking');
    expect(missing.status).toBe(404);
    expect(await readJson(missing)).toMatchObject({ error: { code: 'CARGO_SHIPMENT_NOT_FOUND' } });

    const invalid = await jsonRequest(app, 'GET', '/v1/cargo/shipments/X/tracking?by=phone');
    expect(invalid.status).toBe(422);
  });
});
