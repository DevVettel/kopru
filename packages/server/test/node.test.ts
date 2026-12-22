import { ConfigurationError, createHttpClient } from '@kopru/core';
import { YURTICI_MOCK_DELIVERED_KEY } from '@kopru/mock-server';
import { describe, expect, it } from 'vitest';
import { startServer } from '../src/index.js';
import { API_KEY, AUTH, providers } from './fixtures.js';

describe('startServer', () => {
  it('boş portta dinler, /health yanıt verir ve kapanır', async () => {
    const server = await startServer({ cargo: providers.yurtici(), apiKeys: [API_KEY], port: 0 });
    expect(server.url).toBe(`http://127.0.0.1:${String(server.port)}`);
    const response = await fetch(`${server.url}/health`);
    expect(await response.json()).toEqual({ status: 'ok' });
    expect(response.headers.get('X-Request-Id')).toMatch(/^req_/);

    await server.stop();
    await expect(fetch(`${server.url}/health`)).rejects.toThrow();
    // İkinci kapatma çağrısı sorun çıkarmaz.
    await server.stop();
  });

  it('kullanılan portta ve geçersiz seçenekte ConfigurationError fırlatır', async () => {
    const first = await startServer({ cargo: providers.yurtici(), apiKeys: [API_KEY], port: 0 });
    try {
      await expect(
        startServer({ cargo: providers.yurtici(), apiKeys: [API_KEY], port: first.port }),
      ).rejects.toThrow(/could not listen/);
    } finally {
      await first.stop();
    }
    await expect(
      startServer({ cargo: providers.yurtici(), apiKeys: [API_KEY], port: 70_000 }),
    ).rejects.toBeInstanceOf(ConfigurationError);
  });

  it('kapanırken açık isteğin tamamlanmasını bekler', async () => {
    const base = createHttpClient();
    let release: () => void = () => undefined;
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    let calls = 0;
    const server = await startServer({
      cargo: providers.yurtici(),
      apiKeys: [API_KEY],
      port: 0,
      http: {
        request: async (request) => {
          calls += 1;
          await gate;
          return base.request(request);
        },
      },
    });

    const inFlight = fetch(
      `${server.url}/v1/cargo/shipments/${YURTICI_MOCK_DELIVERED_KEY}/tracking`,
      { headers: AUTH },
    );
    await expect.poll(() => calls).toBe(1);
    const startedAt = performance.now();
    const stopped = server.stop();
    release();
    expect((await inFlight).status).toBe(200);
    await stopped;
    // Boşta kalan keep-alive bağlantısı (Node varsayılanı 5 sn) beklenmez.
    expect(performance.now() - startedAt).toBeLessThan(1000);
  });
});
