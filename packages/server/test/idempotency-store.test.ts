import { describe, expect, it } from 'vitest';
import { createMemoryIdempotencyStore, IdempotencyKeySchema } from '../src/index.js';

const RESPONSE = { status: 200, contentType: 'application/json', body: '{}' };

describe('bellek içi idempotency deposu', () => {
  it('kilitler, işlemde durumunu ve kayıtlı yanıtı döner', async () => {
    const store = createMemoryIdempotencyStore();
    expect(await store.begin('k', 'f1', 1000)).toEqual({ state: 'acquired' });
    expect(await store.begin('k', 'f1', 1000)).toEqual({ state: 'in_progress', fingerprint: 'f1' });
    await store.complete('k', RESPONSE, 1000);
    expect(await store.begin('k', 'f2', 1000)).toEqual({
      state: 'completed',
      fingerprint: 'f1',
      response: RESPONSE,
    });
  });

  it('süresi dolan kaydı siler', async () => {
    let now = 0;
    const store = createMemoryIdempotencyStore({ now: () => now });
    await store.begin('k', 'f', 100);
    await store.complete('k', RESPONSE, 100);
    now = 100;
    expect(await store.begin('k', 'f', 100)).toEqual({ state: 'acquired' });
  });

  it('release işlemdeki kilidi bırakır, tamamlanmış kaydı silmez', async () => {
    const store = createMemoryIdempotencyStore();
    await store.begin('a', 'f', 1000);
    await store.release('a');
    expect(await store.begin('a', 'f', 1000)).toEqual({ state: 'acquired' });
    await store.complete('a', RESPONSE, 1000);
    await store.release('a');
    expect((await store.begin('a', 'f', 1000)).state).toBe('completed');
    await store.complete('missing', RESPONSE, 1000);
    expect(await store.begin('missing', 'f', 1000)).toEqual({ state: 'acquired' });
  });

  it('sınır aşılınca önce süresi dolan, sonra en eski tamamlanmış kayıtları siler', async () => {
    let now = 0;
    const store = createMemoryIdempotencyStore({ now: () => now, maxEntries: 3 });
    await store.begin('expired', 'f', 10);
    await store.begin('done-1', 'f', 1000);
    await store.complete('done-1', RESPONSE, 1000);
    await store.begin('pending', 'f', 1000);
    now = 20;
    await store.begin('new-1', 'f', 1000); // süresi dolan silinir
    await store.begin('new-2', 'f', 1000); // en eski tamamlanmış (done-1) silinir
    expect((await store.begin('pending', 'f', 1000)).state).toBe('in_progress');
    expect((await store.begin('done-1', 'f', 1000)).state).toBe('acquired');
  });

  it('Idempotency-Key biçimini doğrular', () => {
    expect(IdempotencyKeySchema.safeParse('order-1:charge').success).toBe(true);
    expect(IdempotencyKeySchema.safeParse('').success).toBe(false);
    expect(IdempotencyKeySchema.safeParse('has space').success).toBe(false);
    expect(IdempotencyKeySchema.safeParse('x'.repeat(256)).success).toBe(false);
  });
});
