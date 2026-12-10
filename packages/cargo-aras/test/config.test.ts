import { ConfigurationError } from '@kopru/core';
import { describe, expect, it } from 'vitest';
import {
  ARAS_PRODUCTION_BASE_URL,
  ARAS_SERVICE_PATH,
  ARAS_TEST_BASE_URL,
  ArasConfigSchema,
  aras,
} from '../src/index.js';

describe('ArasConfigSchema', () => {
  it('resolves the service endpoint from sandbox, production or a custom base URL', () => {
    const base = { username: 'u', password: 'p', customerCode: '42' };
    expect(ArasConfigSchema.parse(base)).toEqual({
      username: 'u',
      password: 'p',
      customerCode: '42',
      endpoint: 'https://customerws.araskargo.com.tr/arascargoservice.asmx',
    });
    expect(ArasConfigSchema.parse({ ...base, sandbox: true }).endpoint).toBe(
      'https://customerservicestest.araskargo.com.tr/arascargoservice/arascargoservice.asmx',
    );
    expect(`${ARAS_PRODUCTION_BASE_URL}${ARAS_SERVICE_PATH}`).toBe(
      ArasConfigSchema.parse(base).endpoint,
    );
    expect(ARAS_TEST_BASE_URL).toContain('customerservicestest');
    expect(
      ArasConfigSchema.parse({ ...base, sandbox: true, baseUrl: 'http://127.0.0.1:4010/aras/' })
        .endpoint,
    ).toBe(`http://127.0.0.1:4010/aras${ARAS_SERVICE_PATH}`);
  });

  it('throws ConfigurationError for invalid configuration without leaking the password', () => {
    expect(() => aras({ username: 'u', password: 'secret-value', customerCode: '' })).toThrow(
      ConfigurationError,
    );
    try {
      aras({ username: 'u', password: 'secret-value', customerCode: '1', baseUrl: 'ftp://x' });
    } catch (error) {
      expect(error).toBeInstanceOf(ConfigurationError);
      expect(JSON.stringify(error)).not.toContain('secret-value');
    }
  });
});
