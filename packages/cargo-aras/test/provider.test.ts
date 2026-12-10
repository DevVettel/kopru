import { createCargoClient } from '@kopru/core';
import {
  ARAS_MOCK_CANCEL_RESULT_CODES,
  ARAS_MOCK_DELIVERED_CODE,
  ARAS_MOCK_INVALID_ADDRESS_MARKER,
  ARAS_MOCK_IN_TRANSIT_CODE,
  ARAS_MOCK_OUT_FOR_DELIVERY_CODE,
  ARAS_MOCK_RETURNED_CODE,
  ARAS_MOCK_TIMEOUT_CODE,
} from '@kopru/mock-server';
import { describe, expect, it } from 'vitest';
import { aras } from '../src/index.js';
import { mockConfig, shipmentInput } from './fixtures.js';

const client = (overrides: Parameters<typeof mockConfig>[0] = {}) =>
  createCargoClient({ provider: aras(mockConfig(overrides)) });

describe('aras provider against the mock server', () => {
  it('creates, tracks and cancels a shipment', async () => {
    const cargo = client();
    const created = await cargo.createShipment(shipmentInput('KOPRU-FLOW-1'));
    expect(created).toEqual({
      ok: true,
      value: { referenceId: 'KOPRU-FLOW-1', status: 'created' },
    });

    const tracked = await cargo.trackShipment({ referenceId: 'KOPRU-FLOW-1' });
    expect(tracked).toEqual({
      ok: true,
      value: { referenceId: 'KOPRU-FLOW-1', status: 'created', events: [] },
    });

    const cancelled = await cargo.cancelShipment({ referenceId: 'KOPRU-FLOW-1' });
    expect(cancelled).toEqual({
      ok: true,
      value: { referenceId: 'KOPRU-FLOW-1', status: 'cancelled' },
    });

    // İptal edilen sipariş Aras'ta artık bulunmaz (NOTES.md §6).
    const afterCancel = await cargo.trackShipment({ referenceId: 'KOPRU-FLOW-1' });
    expect(afterCancel.ok || afterCancel.error.code).toBe('CARGO_SHIPMENT_NOT_FOUND');
  });

  it('creates recipient-paid shipments with the same account', async () => {
    const result = await client().createShipment(
      shipmentInput('KOPRU-RCPT', { paymentType: 'recipient' }),
    );
    expect(result.ok).toBe(true);
  });

  it('returns a multi-step delivered history in chronological order', async () => {
    const result = await client().trackShipment({ referenceId: ARAS_MOCK_DELIVERED_CODE });
    expect(result.ok, result.ok ? '' : result.error.message).toBe(true);
    if (!result.ok) return;
    expect(result.value).toMatchObject({
      status: 'delivered',
      providerStatus: '6',
      trackingNumber: '3000000000001',
    });
    expect(result.value.events.map((e) => e.status)).toEqual([
      'picked_up',
      'in_transit',
      'in_transit',
      'out_for_delivery',
      'delivered',
    ]);
    expect(result.value.events[0]).toEqual({
      status: 'picked_up',
      providerStatus: 'Kargo Teslim Alındı',
      description: 'Kargo Teslim Alındı',
      location: 'Kadıköy Şube, İstanbul',
      occurredAt: '2026-11-16T14:30:05+03:00',
    });
  });

  it.each([
    [ARAS_MOCK_IN_TRANSIT_CODE, 'in_transit'],
    [ARAS_MOCK_OUT_FOR_DELIVERY_CODE, 'out_for_delivery'],
    [ARAS_MOCK_RETURNED_CODE, 'returned'],
  ])('tracks %s as %s', async (referenceId, status) => {
    const result = await client().trackShipment({ referenceId });
    expect(result.ok && result.value.status).toBe(status);
  });

  it('marks failed delivery attempts in the history', async () => {
    const result = await client().trackShipment({ referenceId: ARAS_MOCK_RETURNED_CODE });
    expect(result.ok && result.value.events.map((e) => e.status)).toContain('delivery_failed');
  });

  it('maps an invalid address to CARGO_ADDRESS_INVALID', async () => {
    const result = await client().createShipment(
      shipmentInput('KOPRU-ADDR', {
        recipient: {
          name: 'Test Alıcı',
          phone: '05320000000',
          address: {
            cityCode: '06',
            district: 'Çankaya',
            addressLine: ARAS_MOCK_INVALID_ADDRESS_MARKER,
          },
        },
      }),
    );
    expect(result.ok || result.error).toMatchObject({
      code: 'CARGO_ADDRESS_INVALID',
      providerCode: '938',
      provider: 'aras',
    });
  });

  it('keeps unverified cancellation failures as unexpected responses with the message', async () => {
    const notAllowed = await client().cancelShipment({ referenceId: ARAS_MOCK_IN_TRANSIT_CODE });
    expect(notAllowed.ok || notAllowed.error).toMatchObject({
      code: 'PROVIDER_UNEXPECTED_RESPONSE',
      providerCode: ARAS_MOCK_CANCEL_RESULT_CODES.notAllowed,
      providerMessage: 'Kargo işlem gördüğü için sipariş iptal edilemez.',
    });
    const missing = await client().cancelShipment({ referenceId: 'KOPRU-NOPE' });
    expect(missing.ok || missing.error.providerCode).toBe(ARAS_MOCK_CANCEL_RESULT_CODES.notFound);
  });

  it('rejects shipments Aras cannot accept before reaching the network', async () => {
    const result = await client().createShipment(
      shipmentInput('KOPRU-PHONE', {
        recipient: {
          name: 'Test Alıcı',
          phone: '+442071234567',
          address: { cityCode: '06', district: 'Çankaya', addressLine: 'Adres' },
        },
      }),
    );
    expect(result.ok || result.error).toMatchObject({
      code: 'VALIDATION_FAILED',
      provider: 'aras',
    });
  });

  it('requires referenceId for cancellation and tracking', async () => {
    const tracked = await client().trackShipment({ trackingNumber: '3000000000001' });
    expect(tracked.ok || tracked.error.code).toBe('VALIDATION_FAILED');
    const cancelled = await client().cancelShipment({ trackingNumber: '3000000000001' });
    expect(cancelled.ok || cancelled.error.code).toBe('VALIDATION_FAILED');
  });

  it('maps wrong credentials to PROVIDER_AUTHENTICATION_FAILED on creation and cancellation', async () => {
    const created = await client({ password: 'wrong' }).createShipment(shipmentInput('X-1'));
    expect(created.ok || created.error).toMatchObject({
      code: 'PROVIDER_AUTHENTICATION_FAILED',
      providerCode: '1000',
    });
    const cancelled = await client({ password: 'wrong' }).cancelShipment({ referenceId: 'X-1' });
    expect(cancelled.ok || cancelled.error.code).toBe('PROVIDER_AUTHENTICATION_FAILED');
  });

  it('surfaces query faults (e.g. wrong customer code) as provider errors', async () => {
    const result = await client({ customerCode: '999' }).trackShipment({
      referenceId: ARAS_MOCK_DELIVERED_CODE,
    });
    expect(result.ok || result.error).toMatchObject({
      code: 'PROVIDER_UNEXPECTED_RESPONSE',
      provider: 'aras',
      providerMessage: 'Kullanıcı adı, şifre veya müşteri kodu hatalı.',
    });
    const pending = await client({ password: 'wrong' }).trackShipment({ referenceId: 'X' });
    expect(pending.ok || pending.error.code).toBe('PROVIDER_UNEXPECTED_RESPONSE');
  });

  it('times out on slow responses', async () => {
    const cargo = createCargoClient({
      provider: aras(mockConfig()),
      http: { timeoutMs: 200, retry: { retries: 0 } },
    });
    const result = await cargo.trackShipment({ referenceId: ARAS_MOCK_TIMEOUT_CODE });
    expect(result.ok || result.error.code).toBe('NETWORK_TIMEOUT');
  });
});
