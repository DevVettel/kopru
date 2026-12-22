import { execFile } from 'node:child_process';
import { resolve } from 'node:path';
import { promisify } from 'node:util';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createRestClient } from '../src/client.ts';
import { runFlow } from '../src/flow.ts';
import { EXAMPLE_API_KEY, startLocalStack, type LocalStack } from '../src/local-stack.ts';

const run = promisify(execFile);

let stack: LocalStack;

beforeEach(async () => {
  stack = await startLocalStack();
});
afterEach(() => stack.stop());

const chargeRequests = () =>
  stack.mock.requests.list({ plugin: 'iyzico' }).filter(({ path }) => path.endsWith('/auth'));

describe('REST flow', () => {
  it('runs end to end and charges the card only once', async () => {
    const lines: string[] = [];
    const api = createRestClient({ baseUrl: stack.url, apiKey: EXAMPLE_API_KEY });
    const result = await runFlow(api, 'REST-FLOW-1', (line) => lines.push(line));

    expect(result.ok, result.ok ? '' : JSON.stringify(result.error)).toBe(true);
    expect(lines).toHaveLength(6);
    expect(lines[2]).toContain('kayıttan mı: evet');
    expect(lines[5]).toContain('1249.90 TRY');
    expect(chargeRequests()).toHaveLength(1);
  });

  it('returns the error envelope with the HTTP status', async () => {
    const api = createRestClient({ baseUrl: stack.url, apiKey: 'wrong-api-key-0123456789' });
    const result = await api.trackShipment('REST-FLOW-2');

    expect(result).toMatchObject({
      ok: false,
      error: { status: 401, error: { code: 'SERVER_UNAUTHORIZED' } },
    });
  });
});

describe('retries', () => {
  it('repeats a write with the same key when the response is lost', async () => {
    const keys: (string | null)[] = [];
    const api = createRestClient({
      baseUrl: stack.url,
      apiKey: EXAMPLE_API_KEY,
      retryDelayMs: 1,
      fetch: async (url, init) => {
        const response = await fetch(url, init);
        keys.push(new Headers(init?.headers).get('Idempotency-Key'));
        // İlk yanıt istemciye ulaşmadan bağlantı kopar; işlem sunucuda yapılmıştır.
        if (keys.length === 1) throw new TypeError('connection reset');
        return response;
      },
    });
    const result = await api.createShipment(
      {
        referenceId: 'REST-RETRY-1',
        recipient: {
          name: 'Ada Yılmaz',
          phone: '+905320000000',
          address: { cityCode: '06', district: 'Çankaya', addressLine: 'Örnek Caddesi No: 1' },
        },
      },
      'REST-RETRY-1-shipment',
    );

    expect(result).toMatchObject({ ok: true, value: { replayed: true } });
    expect(keys).toEqual(['REST-RETRY-1-shipment', 'REST-RETRY-1-shipment']);
    expect(stack.mock.requests.list({ plugin: 'yurtici' })).toHaveLength(1);
  });

  it('does not repeat a write without a key and gives up after maxAttempts', async () => {
    let calls = 0;
    const api = createRestClient({
      baseUrl: stack.url,
      apiKey: EXAMPLE_API_KEY,
      retryDelayMs: 1,
      fetch: () => {
        calls += 1;
        return Promise.reject(new TypeError('connection refused'));
      },
    });

    await expect(
      api.queryInstallments({ bin: '552879', amount: { value: 1000, currency: 'TRY' } }),
    ).rejects.toThrow('connection refused');
    expect(calls).toBe(1);

    await expect(api.trackShipment('REST-RETRY-2')).rejects.toThrow('connection refused');
    expect(calls).toBe(4);
  });
});

describe.skipIf(process.platform === 'win32')('curl.sh', () => {
  it('runs against the local stack', async () => {
    const { stdout } = await run('bash', [resolve(import.meta.dirname, '../curl.sh')], {
      env: {
        ...process.env,
        KOPRU_URL: stack.url,
        KOPRU_API_KEY: EXAMPLE_API_KEY,
        ORDER_ID: 'CURL-TEST-1',
      },
    });

    expect(stdout).toMatch(/idempotent-replayed: true/i);
    expect(stdout).toContain('"status":"cancelled"');
    expect(stdout).toContain('"refundId"');
    expect(chargeRequests()).toHaveLength(1);
  });
});
