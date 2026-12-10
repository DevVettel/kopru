import { ConfigurationError } from '@kopru/core';
import { describe, expect, it } from 'vitest';
import { PAYTR_BASE_URL, PaytrConfigSchema, paytr } from '../src/index.js';

const base = { merchantId: '100001', merchantKey: 'key', merchantSalt: 'salt' };

describe('PaytrConfigSchema', () => {
  it('applies defaults and the production base URL', () => {
    expect(PaytrConfigSchema.parse(base)).toEqual({
      ...base,
      testMode: false,
      debug: false,
      language: 'tr',
      baseUrl: PAYTR_BASE_URL,
    });
  });

  it('accepts a numeric merchant id and trims the base URL', () => {
    const config = PaytrConfigSchema.parse({
      ...base,
      merchantId: 100001,
      baseUrl: 'http://127.0.0.1:4010/paytr/',
    });
    expect(config.merchantId).toBe('100001');
    expect(config.baseUrl).toBe('http://127.0.0.1:4010/paytr');
  });

  it('throws ConfigurationError for invalid configuration', () => {
    expect(() => paytr({ ...base, merchantId: 'abc' })).toThrow(ConfigurationError);
    expect(() => paytr({ ...base, merchantSalt: ' ' })).toThrow(ConfigurationError);
  });
});
