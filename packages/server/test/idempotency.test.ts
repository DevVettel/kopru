import { createHttpClient, type HttpClient } from '@kopru/core';
import { describe, expect, it } from 'vitest';
import {
  createMemoryIdempotencyStore,
  type IdempotencyStore,
  type ServerLogEvent,
} from '../src/index.js';
import {
  API_KEY,
  chargeBody,
  jsonRequest,
  providers,
  readJson,
  shipmentBody,
  testServer,
  threeDSBody,
} from './fixtures.js';

/** iyzico mock'unda yetersiz bakiye ile reddedilen kart. */
const DECLINED_CARD = '4111111111111129';

const SECOND_API_KEY = 'second-api-key-0123456789abcdef';

/** Sağlayıcı isteklerini `open()` çağrılana kadar bekleten HTTP istemcisi. */
function gatedHttpClient(): { http: HttpClient; open: () => void; calls: () => number } {
  const base = createHttpClient();
  let release: () => void = () => undefined;
  const gate = new Promise<void>((resolve) => {
    release = resolve;
  });
  let count = 0;
  return {
    http: {
      request: async (request) => {
        count += 1;
        await gate;
        return base.request(request);
      },
    },
    open: () => {
      release();
    },
    calls: () => count,
  };
}

describe('Idempotency-Key (uçtan uca)', () => {
  it('aynı anahtar ve aynı gövdeyle kayıtlı yanıtı tekrar verir', async () => {
    const events: ServerLogEvent[] = [];
    const app = testServer({ logger: (event) => events.push(event) });
    const headers = { 'Idempotency-Key': 'charge-replay-1' };
    const body = chargeBody(undefined, 'ORDER-IDEM-1');

    const first = await jsonRequest(app, 'POST', '/v1/payments/charge', body, headers);
    expect(first.status).toBe(200);
    expect(first.headers.get('Idempotent-Replayed')).toBeNull();
    const firstBody = await first.text();

    const second = await jsonRequest(app, 'POST', '/v1/payments/charge', body, headers);
    expect(second.status).toBe(200);
    expect(second.headers.get('Idempotent-Replayed')).toBe('true');
    expect(await second.text()).toBe(firstBody);

    // Tekrar sağlayıcıya gitmez: yalnızca ilk istekte upstream olayı vardır.
    expect(events.filter((event) => event.type === 'upstream')).toHaveLength(1);
    expect(events.filter((event) => event.type === 'request').at(-1)).toMatchObject({
      idempotentReplay: true,
    });
  });

  it('başarısız iş sonucunu da kaydeder ve aynı hatayı tekrar verir', async () => {
    const app = testServer();
    const headers = { 'Idempotency-Key': 'charge-declined-1' };
    const body = chargeBody(DECLINED_CARD, 'ORDER-IDEM-2');

    const first = await jsonRequest(app, 'POST', '/v1/payments/charge', body, headers);
    expect(first.status).toBe(402);
    const second = await jsonRequest(app, 'POST', '/v1/payments/charge', body, headers);
    expect(second.status).toBe(402);
    expect(second.headers.get('Idempotent-Replayed')).toBe('true');
    expect(await readJson(second)).toMatchObject({
      error: { code: 'PAYMENT_INSUFFICIENT_FUNDS' },
    });
  });

  it('aynı anahtar farklı gövdeyle 422 IDEMPOTENCY_KEY_CONFLICT döner', async () => {
    const app = testServer();
    const headers = { 'Idempotency-Key': 'charge-conflict-1' };

    const first = await jsonRequest(
      app,
      'POST',
      '/v1/payments/charge',
      chargeBody(undefined, 'ORDER-IDEM-3'),
      headers,
    );
    expect(first.status).toBe(200);

    const conflict = await jsonRequest(
      app,
      'POST',
      '/v1/payments/charge',
      chargeBody(undefined, 'ORDER-IDEM-4'),
      headers,
    );
    expect(conflict.status).toBe(422);
    expect(await readJson(conflict)).toMatchObject({
      error: { code: 'IDEMPOTENCY_KEY_CONFLICT', category: 'server' },
    });
  });

  it('ilk istek sürerken aynı anahtarla gelen istek 409 alır; sağlayıcı bir kez çağrılır', async () => {
    const gated = gatedHttpClient();
    const app = testServer({ http: gated.http });
    const headers = { 'Idempotency-Key': 'charge-race-1' };
    const body = chargeBody(undefined, 'ORDER-IDEM-5');

    const first = jsonRequest(app, 'POST', '/v1/payments/charge', body, headers);
    // İlk istek sağlayıcı çağrısında bekler; ikinci istek bu sırada gelir.
    await expect.poll(() => gated.calls()).toBe(1);
    const second = await jsonRequest(app, 'POST', '/v1/payments/charge', body, headers);
    expect(second.status).toBe(409);
    expect(await readJson(second)).toMatchObject({
      error: { code: 'IDEMPOTENCY_REQUEST_IN_PROGRESS', retryable: true },
    });

    gated.open();
    expect((await first).status).toBe(200);
    expect(gated.calls()).toBe(1);

    const replay = await jsonRequest(app, 'POST', '/v1/payments/charge', body, headers);
    expect(replay.headers.get('Idempotent-Replayed')).toBe('true');
  });

  it('eşzamanlı aynı istekler arasından yalnızca biri işlenir', async () => {
    const gated = gatedHttpClient();
    const app = testServer({ http: gated.http });
    const headers = { 'Idempotency-Key': 'shipment-race-1' };
    const body = shipmentBody('KOPRU-IDEM-RACE');

    const responses = Promise.all(
      Array.from({ length: 5 }, () =>
        jsonRequest(app, 'POST', '/v1/cargo/shipments', body, headers),
      ),
    );
    await expect.poll(() => gated.calls()).toBe(1);
    gated.open();
    const statuses = (await responses).map((response) => response.status).sort();
    expect(statuses).toEqual([201, 409, 409, 409, 409]);
    expect(gated.calls()).toBe(1);
  });

  it('anahtarlar API anahtarı ve uç bazında ayrıdır', async () => {
    const app = testServer({ apiKeys: [API_KEY, SECOND_API_KEY] });
    const key = { 'Idempotency-Key': 'shared-key-1' };

    const first = await jsonRequest(
      app,
      'POST',
      '/v1/cargo/shipments',
      shipmentBody('KOPRU-IDEM-A'),
      key,
    );
    expect(first.status).toBe(201);

    // Başka bir API anahtarı aynı Idempotency-Key ile farklı gövde gönderebilir.
    const otherClient = await jsonRequest(
      app,
      'POST',
      '/v1/cargo/shipments',
      shipmentBody('KOPRU-IDEM-B'),
      { ...key, Authorization: `Bearer ${SECOND_API_KEY}` },
    );
    expect(otherClient.status).toBe(201);
    expect(otherClient.headers.get('Idempotent-Replayed')).toBeNull();

    // Aynı anahtar başka bir uçta (iptal) bağımsızdır.
    const cancelled = await jsonRequest(
      app,
      'DELETE',
      '/v1/cargo/shipments/KOPRU-IDEM-A',
      undefined,
      key,
    );
    expect(cancelled.status).toBe(200);
  });

  it('geçersiz anahtarı 400 ile reddeder; idempotent olmayan uçlarda başlığı yok sayar', async () => {
    const app = testServer();
    const invalid = await jsonRequest(
      app,
      'POST',
      '/v1/payments/charge',
      chargeBody(undefined, 'ORDER-IDEM-6'),
      { 'Idempotency-Key': 'x'.repeat(256) },
    );
    expect(invalid.status).toBe(400);
    expect(await readJson(invalid)).toMatchObject({ error: { code: 'SERVER_MALFORMED_REQUEST' } });

    const query = { bin: '552879', amount: { value: 10_000, currency: 'TRY' } };
    const headers = { 'Idempotency-Key': 'installments-1' };
    await jsonRequest(app, 'POST', '/v1/payments/installments/query', query, headers);
    const again = await jsonRequest(app, 'POST', '/v1/payments/installments/query', query, headers);
    expect(again.status).toBe(200);
    expect(again.headers.get('Idempotent-Replayed')).toBeNull();
  });

  it('kart verisi taşıyabilen 3ds/init yanıtını depoya hiç yazmaz (PayTR)', async () => {
    const memory = createMemoryIdempotencyStore();
    const calls: string[] = [];
    const store: IdempotencyStore = {
      begin: (...args) => {
        calls.push('begin');
        return memory.begin(...args);
      },
      complete: (...args) => {
        calls.push('complete');
        return memory.complete(...args);
      },
      release: (...args) => {
        calls.push('release');
        return memory.release(...args);
      },
    };
    const app = testServer({ payment: providers.paytr(), idempotencyStore: store });
    const headers = { 'Idempotency-Key': 'three-ds-init-1' };
    const body = threeDSBody('ORDER3DS1');

    for (let attempt = 0; attempt < 2; attempt += 1) {
      const response = await jsonRequest(app, 'POST', '/v1/payments/3ds/init', body, headers);
      expect(response.status).toBe(200);
      expect(response.headers.get('Idempotent-Replayed')).toBeNull();
      // Yanıtın kart numarasını gerçekten taşıdığı da denetlenir; aksi halde test anlamsız olur.
      expect(await response.text()).toContain(body.card.number);
    }
    expect(calls).toEqual([]);
  });

  it('beklenmeyen istisnada kilidi bırakır; anahtar yeniden kullanılabilir', async () => {
    let throwOnce = true;
    const base = createHttpClient();
    const app = testServer({
      http: {
        request: (request) => {
          if (throwOnce) {
            throwOnce = false;
            throw new Error('unexpected');
          }
          return base.request(request);
        },
      },
    });
    const headers = { 'Idempotency-Key': 'release-1' };
    const body = shipmentBody('KOPRU-IDEM-REL');

    const crashed = await jsonRequest(app, 'POST', '/v1/cargo/shipments', body, headers);
    expect(crashed.status).toBe(500);

    const retried = await jsonRequest(app, 'POST', '/v1/cargo/shipments', body, headers);
    expect(retried.status).toBe(201);
    expect(retried.headers.get('Idempotent-Replayed')).toBeNull();
  });

  it('depo yanıtı kaydedemezse işlemin sonucunu yine döner ve hatayı loglar', async () => {
    const memory = createMemoryIdempotencyStore();
    const store: IdempotencyStore = {
      begin: (...args) => memory.begin(...args),
      release: (...args) => memory.release(...args),
      complete: () => Promise.reject(new Error('redis down: password=hunter2')),
    };
    const events: ServerLogEvent[] = [];
    const app = testServer({ idempotencyStore: store, logger: (event) => events.push(event) });
    const headers = { 'Idempotency-Key': 'store-down-1' };
    const body = chargeBody(undefined, 'ORDER-IDEM-7');

    const response = await jsonRequest(app, 'POST', '/v1/payments/charge', body, headers);
    // Tahsilat yapıldı; 500 dönmek istemciyi tekrar denemeye ve çift tahsilata yöneltirdi.
    expect(response.status).toBe(200);
    const errorEvent = events.find((event) => event.type === 'error');
    expect(errorEvent?.type === 'error' ? errorEvent.message : '').toContain('Idempotency store');
    expect(JSON.stringify(events)).not.toContain('hunter2');

    // Kilit kalır: aynı anahtarla tekrar deneme işlemi ikinci kez yapmaz.
    const retried = await jsonRequest(app, 'POST', '/v1/payments/charge', body, headers);
    expect(retried.status).toBe(409);
  });
});
