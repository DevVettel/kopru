import { describe, expect, it } from 'vitest';
import { ARAS_ERROR_MAP } from '../src/index.js';
import { mapArasError } from '../src/errors.js';

describe('mapArasError', () => {
  it.each([
    ['1000', 'PROVIDER_AUTHENTICATION_FAILED', 'ProviderError'],
    ['938', 'CARGO_ADDRESS_INVALID', 'CargoError'],
    ['940', 'CARGO_ADDRESS_INVALID', 'CargoError'],
    ['941', 'CARGO_ADDRESS_INVALID', 'CargoError'],
    ['935', 'VALIDATION_FAILED', 'ValidationError'],
    ['937', 'VALIDATION_FAILED', 'ValidationError'],
    ['70027', 'VALIDATION_FAILED', 'ValidationError'],
    ['1006', 'PROVIDER_UNEXPECTED_RESPONSE', 'ProviderError'],
  ])('maps %s to %s', (ResultCode, code, name) => {
    const error = mapArasError({ ResultCode, ResultMessage: 'Mesaj' }, 'SetOrder');
    expect(error).toMatchObject({
      code,
      name,
      provider: 'aras',
      providerCode: ResultCode,
      providerMessage: 'Mesaj',
      message: `Aras SetOrder failed with result code ${ResultCode}`,
    });
  });

  it('handles failures without a result code or message', () => {
    const error = mapArasError({ ResultCode: '', ResultMessage: '' }, 'CancelDispatch');
    expect(error.code).toBe('PROVIDER_UNEXPECTED_RESPONSE');
    expect(error.providerCode).toBeUndefined();
    expect(error.providerMessage).toBeUndefined();
    expect(error.message).toBe('Aras CancelDispatch returned no result code');
  });

  it('contains only documented result codes', () => {
    expect([...ARAS_ERROR_MAP.keys()].sort()).toEqual(
      ['1000', '70022', '70027', '70030', '935', '937', '938', '939', '940', '941'].sort(),
    );
  });
});
