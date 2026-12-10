import { createPaymentClient, ok, type HttpClient } from '@kopru/core';
import { describe, expect, it } from 'vitest';
import { paytr } from '../src/index.js';

/** Her isteğe aynı ham yanıtı dönen HTTP istemcisi. */
function respondWith(status: number, body: string): HttpClient {
  return { request: () => Promise.resolve(ok({ status, headers: {}, body })) };
}

const config = { merchantId: '100001', merchantKey: 'key', merchantSalt: 'salt' };
const query = { bin: '43550843', amount: { value: 1000, currency: 'TRY' } } as const;

describe('callPaytr response handling', () => {
  it.each([
    [503, '<html>Service Unavailable</html>', 'PROVIDER_UNAVAILABLE'],
    [200, 'not json', 'PROVIDER_UNEXPECTED_RESPONSE'],
    [200, JSON.stringify({ status: 'success', oranlar: 'x' }), 'PROVIDER_UNEXPECTED_RESPONSE'],
  ])('HTTP %i %s → %s', async (status, body, code) => {
    const payments = createPaymentClient({
      provider: paytr(config),
      http: respondWith(status, body),
    });
    const result = await payments.refund({ transactionId: 'ORDER1' });
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.error.code).toBe(code);
  });

  it('sends form-encoded bodies and marks read-only services as idempotent', async () => {
    const requests: { body: string | undefined; idempotent: boolean | undefined; url: string }[] =
      [];
    const http: HttpClient = {
      request: (request) => {
        requests.push({ body: request.body, idempotent: request.idempotent, url: request.url });
        return Promise.resolve(ok({ status: 200, headers: {}, body: '{"status":"failed"}' }));
      },
    };
    const payments = createPaymentClient({ provider: paytr(config), http });
    await payments.queryInstallments(query);
    expect(requests).toHaveLength(1);
    expect(requests[0]?.url).toBe('https://www.paytr.com/odeme/api/bin-detail');
    expect(requests[0]?.idempotent).toBe(true);
    expect(new URLSearchParams(requests[0]?.body).get('bin_number')).toBe('43550843');
  });
});
