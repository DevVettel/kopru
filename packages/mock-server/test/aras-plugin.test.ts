import { buildSoapEnvelope, parseSoapEnvelope } from '@kopru/core';
import { describe, expect, it, vi } from 'vitest';
import {
  ARAS_MOCK_CANCEL_RESULT_CODES,
  ARAS_MOCK_CUSTOMER_CODE,
  ARAS_MOCK_DELIVERED_CODE,
  ARAS_MOCK_INVALID_ADDRESS_MARKER,
  ARAS_MOCK_IN_TRANSIT_CODE,
  ARAS_MOCK_PASSWORD,
  ARAS_MOCK_SERVICE_PATH,
  ARAS_MOCK_TIMEOUT_CODE,
  ARAS_MOCK_TIMEOUT_DELAY_MS,
  ARAS_MOCK_USERNAME,
  arasPlugin,
  createMockApp,
} from '../src/index.js';

function setup() {
  const { app } = createMockApp({ plugins: [arasPlugin] });
  const call = async (operation: string, fields: Record<string, unknown>) => {
    const response = await app.request(`/aras${ARAS_MOCK_SERVICE_PATH}`, {
      method: 'POST',
      headers: {
        'Content-Type': 'text/xml; charset=utf-8',
        SOAPAction: `"http://tempuri.org/${operation}"`,
      },
      body: buildSoapEnvelope({
        body: { [operation]: { '@_xmlns': 'http://tempuri.org/', ...fields } },
      }),
    });
    const text = await response.text();
    const envelope = parseSoapEnvelope(text);
    const result: unknown = envelope.ok
      ? (envelope.value.body[`${operation}Response`] as Record<string, unknown> | undefined)?.[
          `${operation}Result`
        ]
      : undefined;
    return { status: response.status, text, result };
  };

  const credentials = { userName: ARAS_MOCK_USERNAME, password: ARAS_MOCK_PASSWORD };
  const query = (integrationCode: string) => ({
    username: ARAS_MOCK_USERNAME,
    password: ARAS_MOCK_PASSWORD,
    customerCode: ARAS_MOCK_CUSTOMER_CODE,
    code: ARAS_MOCK_CUSTOMER_CODE,
    integrationCode,
  });
  const setOrder = (order: Record<string, unknown>, creds = credentials) =>
    call('SetOrder', { orderInfo: { Order: order }, ...creds });

  return { call, credentials, query, setOrder };
}

const order = (integrationCode: string, extra: Record<string, unknown> = {}) => ({
  IntegrationCode: integrationCode,
  ReceiverName: 'Test Alıcı',
  ReceiverAddress: 'Caferağa, Örnek Sokak No: 1',
  ReceiverCityName: 'İstanbul',
  ReceiverTownName: 'Kadıköy',
  ReceiverPhone1: '5320000000',
  PieceCount: '1',
  ...extra,
});

describe('aras mock plugin', () => {
  it('creates, queries and cancels an order', async () => {
    const { call, credentials, query, setOrder } = setup();
    const created = await setOrder(order('M-1'));
    expect(created.status).toBe(200);
    expect(created.result).toEqual({
      OrderResultInfo: {
        ResultCode: '0',
        ResultMessage: 'Başarılı',
        InvoiceKey: 'M-1',
        OrgReceiverCustId: expect.stringMatching(/^\d+$/) as unknown,
      },
    });

    const fetched = await call('GetOrderWithIntegrationCode', {
      ...credentials,
      integrationCode: 'M-1',
    });
    expect(fetched.result).toMatchObject({
      Order: { IntegrationCode: 'M-1', ReceiverName: 'Test Alıcı' },
    });

    // Teslim alınmamış siparişte kargo tablosu boştur.
    const info = await call('GetCargoInfo', query('M-1'));
    expect(info.result).toHaveProperty('diffgram');
    expect(info.text).not.toContain('<IrsData');

    const cancelled = await call('CancelDispatch', { ...credentials, integrationCode: 'M-1' });
    expect(cancelled.result).toEqual({
      ResultCode: '0',
      ResultMessage: 'Sipariş iptal edildi.',
      CargoKey: 'M-1',
    });

    const afterCancel = await call('GetOrderWithIntegrationCode', {
      ...credentials,
      integrationCode: 'M-1',
    });
    expect(afterCancel.result).toBe('');

    const again = await call('CancelDispatch', { ...credentials, integrationCode: 'M-1' });
    expect(again.result).toMatchObject({ ResultCode: ARAS_MOCK_CANCEL_RESULT_CODES.notFound });

    // İptal edilen kod tekrar kullanılabilir.
    const recreated = await setOrder(order('M-1'));
    expect(recreated.result).toMatchObject({ OrderResultInfo: { ResultCode: '0' } });
  });

  it('updates an existing order sent again with the same integration code', async () => {
    const { call, credentials, setOrder } = setup();
    await setOrder(order('M-2'));
    await setOrder(order('M-2', { ReceiverName: 'Yeni Alıcı' }));
    const fetched = await call('GetOrderWithIntegrationCode', {
      ...credentials,
      integrationCode: 'M-2',
    });
    expect(fetched.result).toMatchObject({ Order: { ReceiverName: 'Yeni Alıcı' } });
  });

  it.each([
    [{ IntegrationCode: '' }, '937'],
    [{ ReceiverName: '' }, '939'],
    [{ ReceiverAddress: '' }, '938'],
    [{ ReceiverAddress: `Sokak ${ARAS_MOCK_INVALID_ADDRESS_MARKER}` }, '938'],
    [{ ReceiverCityName: '' }, '940'],
    [{ ReceiverTownName: '' }, '941'],
    [{ ReceiverPhone1: '0532 000' }, '935'],
  ])('rejects invalid orders: %o → %s', async (extra, code) => {
    const { setOrder } = setup();
    const result = await setOrder(order('M-3', extra));
    expect(result.result).toMatchObject({ OrderResultInfo: { ResultCode: code } });
  });

  it('answers 1000 to wrong credentials on SetOrder and CancelDispatch', async () => {
    const { call, setOrder } = setup();
    const wrong = { userName: ARAS_MOCK_USERNAME, password: 'wrong' };
    const created = await setOrder(order('M-4'), wrong);
    expect(created.result).toMatchObject({ OrderResultInfo: { ResultCode: '1000' } });
    const cancelled = await call('CancelDispatch', { ...wrong, integrationCode: 'M-4' });
    expect(cancelled.result).toMatchObject({ ResultCode: '1000' });
  });

  it('returns cargo info and movement rows as .NET DataTables for picked-up shipments', async () => {
    const { call, query } = setup();
    const info = await call('GetCargoInfo', query(ARAS_MOCK_DELIVERED_CODE));
    expect(info.text).toContain('urn:schemas-microsoft-com:xml-diffgram-v1');
    expect(info.result).toMatchObject({
      diffgram: {
        DocumentElement: {
          IrsData: { KARGO_TAKIP_NO: '3000000000001', DURUM_KODU: '6', DURUMU: 'Teslim Edildi' },
        },
      },
    });

    const movements = await call('GetCargoTransaction', query(ARAS_MOCK_DELIVERED_CODE));
    expect(movements.result).toMatchObject({
      diffgram: {
        DocumentElement: {
          WEBCARGODATA13: expect.arrayContaining([
            {
              '@_id': expect.any(String) as unknown,
              '@_rowOrder': expect.any(String) as unknown,
              ISLEM_TARIHI: '2026-11-16T14:30:05+03:00',
              IL: 'İstanbul',
              BIRIM: 'Kadıköy Şube',
              ISLEM: 'Kargo Teslim Alındı',
            },
          ]) as unknown,
        },
      },
    });
  });

  it('refuses to cancel a picked-up shipment', async () => {
    const { call, credentials } = setup();
    const result = await call('CancelDispatch', {
      ...credentials,
      integrationCode: ARAS_MOCK_IN_TRANSIT_CODE,
    });
    expect(result.result).toMatchObject({ ResultCode: ARAS_MOCK_CANCEL_RESULT_CODES.notAllowed });
  });

  it('faults on wrong query credentials, malformed requests and unknown operations', async () => {
    const { call, query } = setup();
    const wrongCode = await call('GetCargoInfo', {
      ...query(ARAS_MOCK_DELIVERED_CODE),
      customerCode: '999',
    });
    expect(wrongCode.status).toBe(500);
    expect(wrongCode.text).toContain('müşteri kodu hatalı');

    const wrongPassword = await call('GetOrderWithIntegrationCode', {
      userName: ARAS_MOCK_USERNAME,
      password: 'wrong',
      integrationCode: 'X',
    });
    expect(wrongPassword.status).toBe(500);

    const unknown = await call('GetCityList', {});
    expect(unknown.status).toBe(500);
    expect(unknown.text).toContain('Desteklenmeyen operasyon: GetCityList');

    const malformed = await call('SetOrder', { userName: { nested: 'x' } });
    expect(malformed.status).toBe(500);

    const { app } = createMockApp({ plugins: [arasPlugin] });
    const notXml = await app.request(`/aras${ARAS_MOCK_SERVICE_PATH}`, {
      method: 'POST',
      body: 'hello',
    });
    expect(notXml.status).toBe(500);
  });

  it('delays the response for the timeout code', async () => {
    vi.useFakeTimers();
    try {
      const { setOrder } = setup();
      let settled = false;
      const pending = setOrder(order(ARAS_MOCK_TIMEOUT_CODE)).then((result) => {
        settled = true;
        return result;
      });
      await vi.advanceTimersByTimeAsync(ARAS_MOCK_TIMEOUT_DELAY_MS - 1);
      expect(settled).toBe(false);
      await vi.advanceTimersByTimeAsync(1);
      expect((await pending).status).toBe(200);
    } finally {
      vi.useRealTimers();
    }
  });
});
