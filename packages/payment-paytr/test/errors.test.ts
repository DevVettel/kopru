import { describe, expect, it } from 'vitest';
import { mapPaytrError, mapPaytrFailedReason } from '../src/errors.js';

describe('mapPaytrError', () => {
  it.each([
    ['000', 'PROVIDER_UNAVAILABLE', true],
    ['001', 'PROVIDER_AUTHENTICATION_FAILED', false],
    ['003', 'VALIDATION_FAILED', false],
    ['004', 'PROVIDER_AUTHENTICATION_FAILED', false],
    ['009', 'PAYMENT_REFUND_FAILED', false],
    ['999', 'PAYMENT_REFUND_FAILED', false],
  ])('maps refund err_no %s to %s', (errNo, code, retryable) => {
    const error = mapPaytrError('refund', 'refund', { status: 'error', errNo, errMsg: 'mesaj' });
    expect(error.code).toBe(code);
    expect(error.retryable).toBe(retryable);
    expect(error.provider).toBe('paytr');
    expect(error.providerCode).toBe(errNo);
    expect(error.providerMessage).toBe('mesaj');
  });

  it('maps a refund of an unknown order (status failed) to PAYMENT_REFUND_FAILED', () => {
    expect(mapPaytrError('refund', 'refund', { status: 'failed' }).code).toBe(
      'PAYMENT_REFUND_FAILED',
    );
  });

  it('maps status query errors by operation', () => {
    expect(mapPaytrError('status', 'threeDS', { status: 'error', errNo: '004' }).code).toBe(
      'PAYMENT_THREEDS_FAILED',
    );
    expect(mapPaytrError('status', 'refund', { status: 'error', errNo: '004' }).code).toBe(
      'PAYMENT_REFUND_FAILED',
    );
    expect(mapPaytrError('status', 'threeDS', { status: 'error', errNo: '002' }).code).toBe(
      'VALIDATION_FAILED',
    );
    expect(mapPaytrError('status', 'threeDS', { status: 'error', errNo: '777' }).code).toBe(
      'PROVIDER_UNEXPECTED_RESPONSE',
    );
  });

  it('maps BIN and rate service errors', () => {
    expect(mapPaytrError('bin', 'installments', { status: 'failed' }).code).toBe(
      'PAYMENT_INVALID_CARD',
    );
    expect(mapPaytrError('bin', 'installments', { status: 'error' }).code).toBe(
      'PROVIDER_UNEXPECTED_RESPONSE',
    );
    expect(mapPaytrError('installmentRates', 'installments', { status: 'error' }).code).toBe(
      'PROVIDER_UNEXPECTED_RESPONSE',
    );
  });
});

describe('mapPaytrFailedReason', () => {
  it('falls back to PROVIDER_UNEXPECTED_RESPONSE', () => {
    expect(mapPaytrFailedReason(undefined)).toBe('PROVIDER_UNEXPECTED_RESPONSE');
    expect(mapPaytrFailedReason('99')).toBe('PROVIDER_UNEXPECTED_RESPONSE');
    expect(mapPaytrFailedReason('9')).toBe('PAYMENT_CARD_DECLINED');
  });
});
