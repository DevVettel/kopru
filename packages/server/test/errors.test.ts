import {
  ERROR_CATALOG,
  ERROR_CODES,
  PaymentError,
  ServerError,
  ValidationError,
  type KopruErrorCode,
} from '@kopru/core';
import { describe, expect, it } from 'vitest';
import { ErrorEnvelopeSchema, httpStatusOf } from '../src/index.js';
import { toErrorEnvelope, toKopruError } from '../src/errors.js';

function statusOf(code: KopruErrorCode): number {
  return httpStatusOf({ code, category: ERROR_CATALOG[code].category });
}

describe('HTTP durum eşlemesi', () => {
  it('kategoriye göre eşler', () => {
    expect(statusOf('VALIDATION_FAILED')).toBe(422);
    expect(statusOf('CONFIG_INVALID')).toBe(500);
    expect(statusOf('PAYMENT_CARD_DECLINED')).toBe(402);
    expect(statusOf('CARGO_ADDRESS_INVALID')).toBe(422);
    expect(statusOf('PROVIDER_UNAVAILABLE')).toBe(502);
    expect(statusOf('NETWORK_CONNECTION_FAILED')).toBe(502);
    expect(statusOf('SERVER_INTERNAL_ERROR')).toBe(500);
  });

  it('koda özgü istisnaları uygular', () => {
    expect(statusOf('WEBHOOK_SIGNATURE_INVALID')).toBe(401);
    expect(statusOf('NETWORK_TIMEOUT')).toBe(504);
    expect(statusOf('PROVIDER_CAPABILITY_NOT_SUPPORTED')).toBe(501);
    expect(statusOf('CARGO_SHIPMENT_NOT_FOUND')).toBe(404);
    expect(statusOf('CARGO_CANCELLATION_NOT_ALLOWED')).toBe(409);
    expect(statusOf('SERVER_UNAUTHORIZED')).toBe(401);
    expect(statusOf('SERVER_NOT_FOUND')).toBe(404);
    expect(statusOf('SERVER_MALFORMED_REQUEST')).toBe(400);
    expect(statusOf('SERVER_PAYLOAD_TOO_LARGE')).toBe(413);
    expect(statusOf('IDEMPOTENCY_KEY_CONFLICT')).toBe(422);
    expect(statusOf('IDEMPOTENCY_REQUEST_IN_PROGRESS')).toBe(409);
  });

  it('her kod bir hata durum koduna eşlenir', () => {
    for (const code of ERROR_CODES) {
      expect(statusOf(code)).toBeGreaterThanOrEqual(400);
    }
  });
});

describe('hata zarfı', () => {
  it('KopruError JSON alanlarını name olmadan taşır', () => {
    const error = new PaymentError({
      code: 'PAYMENT_CARD_DECLINED',
      message: 'Card declined',
      provider: 'iyzico',
      providerCode: '10051',
      cause: new Error('hidden'),
    });
    const envelope = toErrorEnvelope(error, 'req_1');
    expect(ErrorEnvelopeSchema.parse(envelope)).toEqual(envelope);
    expect(envelope).toEqual({
      error: {
        code: 'PAYMENT_CARD_DECLINED',
        category: 'payment',
        message: 'Card declined',
        userMessage: ERROR_CATALOG.PAYMENT_CARD_DECLINED.userMessage,
        retryable: false,
        provider: 'iyzico',
        providerCode: '10051',
      },
      requestId: 'req_1',
    });
  });

  it('doğrulama ayrıntılarını korur', () => {
    const error = new ValidationError({ message: 'bad', details: { issues: [{ path: 'x' }] } });
    expect(toErrorEnvelope(error, 'req_2').error.details).toEqual({ issues: [{ path: 'x' }] });
  });

  it('Köprü hatası olmayan istisnayı ayrıntı sızdırmadan SERVER_INTERNAL_ERROR yapar', () => {
    const kopru = new ServerError({ code: 'SERVER_NOT_FOUND', message: 'x' });
    expect(toKopruError(kopru)).toBe(kopru);
    const wrapped = toKopruError(new Error('secret=abc'));
    expect(wrapped.code).toBe('SERVER_INTERNAL_ERROR');
    expect(wrapped.message).not.toContain('secret');
  });
});
