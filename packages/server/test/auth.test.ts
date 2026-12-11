import { ConfigurationError } from '@kopru/core';
import { describe, expect, it } from 'vitest';
import { authenticate, createApiKeyEntries } from '../src/auth.js';

const KEY_A = 'aaaaaaaaaaaaaaaa-key-a';
const KEY_B = 'bbbbbbbbbbbbbbbb-key-b';

describe('API anahtarları', () => {
  it('anahtarı yalnızca özet olarak tutar ve kararlı bir kimlik üretir', () => {
    const [entry] = createApiKeyEntries([KEY_A]);
    expect(entry?.id).toMatch(/^key_[0-9a-f]{12}$/);
    expect(JSON.stringify(entry)).not.toContain(KEY_A);
    expect(createApiKeyEntries([KEY_A])[0]?.id).toBe(entry?.id);
  });

  it('boş listeyi ve kısa anahtarı reddeder', () => {
    expect(() => createApiKeyEntries([])).toThrow(ConfigurationError);
    expect(() => createApiKeyEntries(['short'])).toThrow(/shorter than 16/);
  });

  it('Bearer başlığını tanımlı anahtarlarla eşler', () => {
    const entries = createApiKeyEntries([KEY_A, KEY_B]);
    expect(authenticate(`Bearer ${KEY_B}`, entries)?.id).toBe(entries[1]?.id);
    expect(authenticate(`bearer  ${KEY_A} `, entries)?.id).toBe(entries[0]?.id);
    expect(authenticate(`Bearer ${KEY_A}x`, entries)).toBeUndefined();
    expect(authenticate(`Basic ${KEY_A}`, entries)).toBeUndefined();
    expect(authenticate('Bearer', entries)).toBeUndefined();
    expect(authenticate(undefined, entries)).toBeUndefined();
  });
});
