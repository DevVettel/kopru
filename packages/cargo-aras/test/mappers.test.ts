import { CreateShipmentRequestSchema } from '@kopru/core';
import { describe, expect, it } from 'vitest';
import {
  parseArasDateTime,
  toCancelledShipment,
  toCreatedShipment,
  toPendingTracking,
  toShipmentTracking,
  toTrackingEvent,
} from '../src/mappers/results.js';
import { toArasOrder, toIntegrationCode } from '../src/mappers/shipment.js';
import {
  GetCargoInfoResponseSchema,
  GetCargoTransactionResponseSchema,
  GetOrderResponseSchema,
  SetOrderResponseSchema,
} from '../src/schemas/response.js';

const config = { username: 'USER', password: 'PASS' };

const request = (overrides: Record<string, unknown> = {}) =>
  CreateShipmentRequestSchema.parse({
    referenceId: 'ORD-1',
    recipient: {
      name: 'Test Alıcı',
      phone: '0532 000 00 00',
      address: {
        cityCode: '34',
        district: 'Kadıköy',
        neighborhood: 'Caferağa',
        addressLine: 'Örnek Sokak No: 1',
      },
    },
    pieceCount: 2,
    desi: 3.5,
    weightKg: 1.25,
    description: 'Kitap',
    ...overrides,
  });

describe('toArasOrder', () => {
  it('maps a shipment to an Aras order in WSDL field order', () => {
    const result = toArasOrder(request(), config);
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.value).toEqual({
      UserName: 'USER',
      Password: 'PASS',
      TradingWaybillNumber: 'ORD-1',
      InvoiceNumber: 'ORD-1',
      ReceiverName: 'Test Alıcı',
      ReceiverAddress: 'Caferağa, Örnek Sokak No: 1',
      ReceiverPhone1: '5320000000',
      ReceiverCityName: 'İstanbul',
      ReceiverTownName: 'Kadıköy',
      VolumetricWeight: '3.5',
      Weight: '1.25',
      PieceCount: '2',
      IntegrationCode: 'ORD-1',
      Description: 'Kitap',
      ReceiverQuarterName: 'Caferağa',
      PayorTypeCode: '1',
      IsWorldWide: '0',
      IsCod: '0',
    });
    expect(Object.keys(result.value)).toEqual([
      'UserName',
      'Password',
      'TradingWaybillNumber',
      'InvoiceNumber',
      'ReceiverName',
      'ReceiverAddress',
      'ReceiverPhone1',
      'ReceiverCityName',
      'ReceiverTownName',
      'VolumetricWeight',
      'Weight',
      'PieceCount',
      'IntegrationCode',
      'Description',
      'ReceiverQuarterName',
      'PayorTypeCode',
      'IsWorldWide',
      'IsCod',
    ]);
  });

  it('omits optional fields and maps recipient-paid shipments', () => {
    const result = toArasOrder(
      CreateShipmentRequestSchema.parse({
        referenceId: 'ORD-2',
        recipient: {
          name: 'Test Alıcı',
          phone: '+905320000000',
          address: { cityCode: '06', district: 'Çankaya', addressLine: 'Adres' },
        },
        paymentType: 'recipient',
      }),
      config,
    );
    expect(result.ok && result.value).toMatchObject({
      ReceiverAddress: 'Adres',
      PayorTypeCode: '2',
      PieceCount: '1',
    });
    expect(result.ok && Object.keys(result.value)).not.toContain('VolumetricWeight');
    expect(result.ok && Object.keys(result.value)).not.toContain('ReceiverQuarterName');
  });

  it('rejects non-Turkish phone numbers with the core field path', () => {
    const result = toArasOrder(
      request({
        recipient: {
          name: 'Test Alıcı',
          phone: '+442071234567',
          address: { cityCode: '06', district: 'Çankaya', addressLine: 'Adres' },
        },
      }),
      config,
    );
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.error).toMatchObject({ code: 'VALIDATION_FAILED', provider: 'aras' });
    expect(result.error.details?.issues).toEqual([
      expect.objectContaining({ path: 'recipient.phone' }) as unknown,
    ]);
  });
});

describe('toIntegrationCode', () => {
  it('uses referenceId and requires it', () => {
    expect(toIntegrationCode({ referenceId: 'ORD-1' })).toEqual({ ok: true, value: 'ORD-1' });
    const missing = toIntegrationCode({ trackingNumber: '1' });
    expect(missing.ok || missing.error.code).toBe('VALIDATION_FAILED');
  });
});

describe('response schemas', () => {
  it('normalizes .NET arrays and empty results', () => {
    expect(SetOrderResponseSchema.parse({ SetOrderResult: '' }).SetOrderResult).toEqual([]);
    expect(
      SetOrderResponseSchema.parse({ SetOrderResult: { OrderResultInfo: { ResultCode: '0' } } })
        .SetOrderResult,
    ).toEqual([{ ResultCode: '0' }]);
    expect(
      GetOrderResponseSchema.parse({ GetOrderWithIntegrationCodeResult: undefined })
        .GetOrderWithIntegrationCodeResult,
    ).toEqual([]);
  });

  it('reads DataTable rows regardless of the data set and table names', () => {
    const rows = GetCargoTransactionResponseSchema.parse({
      GetCargoTransactionResult: {
        schema: { '@_id': 'NewDataSet' },
        diffgram: {
          NewDataSet: {
            Table1: [
              { '@_id': 'Table11', ISLEM_TARIHI: '16.11.2026 14:30', ISLEM: 'Teslim Alındı' },
              { ISLEM_TARIHI: '17.11.2026 09:00:00' },
            ],
          },
        },
      },
    }).GetCargoTransactionResult;
    expect(rows).toHaveLength(2);
    expect(rows[0]).toMatchObject({ ISLEM: 'Teslim Alındı' });

    for (const empty of ['', undefined, { schema: {} }, { diffgram: '' }, { diffgram: {} }]) {
      expect(
        GetCargoInfoResponseSchema.parse({ GetCargoInfoResult: empty }).GetCargoInfoResult,
      ).toEqual([]);
    }
  });
});

describe('result mappers', () => {
  it('maps SetOrder results', () => {
    expect(toCreatedShipment({ SetOrderResult: [{ ResultCode: '0' }] }, 'R')).toEqual({
      ok: true,
      value: { referenceId: 'R', status: 'created' },
    });
    const failed = toCreatedShipment(
      { SetOrderResult: [{ ResultCode: '939', ResultMessage: 'Alıcı adı boş' }] },
      'R',
    );
    expect(failed.ok || failed.error).toMatchObject({
      code: 'VALIDATION_FAILED',
      providerCode: '939',
    });
    const empty = toCreatedShipment({ SetOrderResult: [] }, 'R');
    expect(empty.ok || empty.error.code).toBe('PROVIDER_UNEXPECTED_RESPONSE');
  });

  it('maps CancelDispatch results', () => {
    expect(toCancelledShipment({ CancelDispatchResult: { ResultCode: '0' } }, 'R')).toEqual({
      ok: true,
      value: { referenceId: 'R', status: 'cancelled' },
    });
    const failed = toCancelledShipment({ CancelDispatchResult: { ResultCode: '1000' } }, 'R');
    expect(failed.ok || failed.error.code).toBe('PROVIDER_AUTHENTICATION_FAILED');
  });

  it('maps pending orders', () => {
    expect(
      toPendingTracking({ GetOrderWithIntegrationCodeResult: [{ IntegrationCode: 'R' }] }, 'R'),
    ).toEqual({ ok: true, value: { referenceId: 'R', status: 'created', events: [] } });
    const missing = toPendingTracking({ GetOrderWithIntegrationCodeResult: [] }, 'R');
    expect(missing.ok || missing.error).toMatchObject({
      code: 'CARGO_SHIPMENT_NOT_FOUND',
      provider: 'aras',
    });
  });

  it('builds tracking from cargo info and sorted movements', () => {
    const result = toShipmentTracking(
      { KARGO_TAKIP_NO: ' 3001 ', DURUM_KODU: '2' },
      [
        { ISLEM_TARIHI: '17.11.2026 09:15', ISLEM: 'Dağıtıma Çıkarıldı', BIRIM: 'Çankaya Şube' },
        { ISLEM_TARIHI: '2026-11-16T11:30:05Z', ISLEM: 'Kargo Teslim Alındı', IL: 'İstanbul' },
      ],
      'R',
    );
    expect(result).toEqual({
      ok: true,
      value: {
        referenceId: 'R',
        status: 'out_for_delivery',
        providerStatus: '2',
        trackingNumber: '3001',
        events: [
          {
            status: 'picked_up',
            providerStatus: 'Kargo Teslim Alındı',
            description: 'Kargo Teslim Alındı',
            location: 'İstanbul',
            occurredAt: '2026-11-16T14:30:05+03:00',
          },
          {
            status: 'out_for_delivery',
            providerStatus: 'Dağıtıma Çıkarıldı',
            description: 'Dağıtıma Çıkarıldı',
            location: 'Çankaya Şube',
            occurredAt: '2026-11-17T09:15:00+03:00',
          },
        ],
      },
    });
  });

  it('keeps missing fields out of the tracking result', () => {
    const result = toShipmentTracking({}, [], 'R');
    expect(result).toEqual({
      ok: true,
      value: { referenceId: 'R', status: 'unknown', events: [] },
    });
    expect(toTrackingEvent({ ISLEM_TARIHI: '2026-11-16T10:00:00' })).toEqual({
      status: 'unknown',
      providerStatus: '',
      description: '',
      occurredAt: '2026-11-16T10:00:00+03:00',
    });
  });

  it('rejects movements with invalid dates', () => {
    const result = toShipmentTracking({}, [{ ISLEM_TARIHI: '31.02.2026 10:00' }], 'R');
    expect(result.ok || result.error).toMatchObject({
      code: 'PROVIDER_UNEXPECTED_RESPONSE',
      details: { date: '31.02.2026 10:00' },
    });
  });
});

describe('parseArasDateTime', () => {
  it.each([
    ['2026-11-16T14:30:05+03:00', '2026-11-16T14:30:05+03:00'],
    ['2026-11-16T14:30:05.1234567+03:00', '2026-11-16T14:30:05+03:00'],
    ['2026-11-16T11:30:05Z', '2026-11-16T14:30:05+03:00'],
    ['2026-11-16T14:30:05', '2026-11-16T14:30:05+03:00'],
    ['2026-11-16T14:30:05.5', '2026-11-16T14:30:05+03:00'],
    [' 16.11.2026 14:30:05 ', '2026-11-16T14:30:05+03:00'],
    ['16.11.2026 14:30', '2026-11-16T14:30:00+03:00'],
    ['16/11/2026', undefined],
    ['31.02.2026 10:00', undefined],
  ])('parses %s', (value, expected) => {
    expect(parseArasDateTime(value)).toBe(expected);
  });
});
