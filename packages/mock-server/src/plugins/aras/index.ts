import { buildSoapEnvelope, parseSoapEnvelope, safeEqual, xmlList } from '@kopru/core';
import type { Context } from 'hono';
import { z } from 'zod';
import { defineMockPlugin } from '../../plugin.js';
import {
  ARAS_MOCK_DELIVERED_CODE,
  ARAS_MOCK_INVALID_ADDRESS_MARKER,
  ARAS_MOCK_IN_TRANSIT_CODE,
  ARAS_MOCK_OUT_FOR_DELIVERY_CODE,
  ARAS_MOCK_RETURNED_CODE,
  ARAS_MOCK_SEEDED_SHIPMENTS,
  ARAS_MOCK_STATUS_NAMES,
  ARAS_MOCK_TIMEOUT_CODE,
  ARAS_MOCK_TIMEOUT_DELAY_MS,
  type ArasMockShipment,
} from './shipments.js';

export * from './shipments.js';

/** Mock Aras'ın kabul ettiği web servis kullanıcı adı. */
export const ARAS_MOCK_USERNAME = 'KOPRU_MOCK';

/** Mock Aras'ın kabul ettiği web servis şifresi. */
export const ARAS_MOCK_PASSWORD = 'kopru-mock-password';

/** Mock Aras'ın kabul ettiği müşteri kodu (sorgu operasyonları için). */
export const ARAS_MOCK_CUSTOMER_CODE = '1000001';

/** Mock'ta servis adresinin eklenti yoluna göre konumu (canlı servisle aynı dosya adı). */
export const ARAS_MOCK_SERVICE_PATH = '/arascargoservice.asmx';

/**
 * Köprü'ye özgü iptal sonuç kodları. Aras'ın `CancelDispatch` hata kodları doğrulanamadığı
 * için (`cargo-aras/NOTES.md` §4) mock bu kodları üretir; sağlayıcı bunları eşlemez.
 */
export const ARAS_MOCK_CANCEL_RESULT_CODES = {
  notFound: '-1',
  notAllowed: '-2',
} as const;

const TEMPURI = 'http://tempuri.org/';
const XS = 'http://www.w3.org/2001/XMLSchema';
const MSDATA = 'urn:schemas-microsoft-com:xml-msdata';
const DIFFGR = 'urn:schemas-microsoft-com:xml-diffgram-v1';

const Text = z.string().default('');

const OrderSchema = z.object({
  IntegrationCode: Text,
  ReceiverName: Text,
  ReceiverAddress: Text,
  ReceiverPhone1: Text,
  ReceiverCityName: Text,
  ReceiverTownName: Text,
});
const SetOrderSchema = z.object({
  userName: Text,
  password: Text,
  orderInfo: z
    .unknown()
    .transform((value) =>
      value !== null && typeof value === 'object' && 'Order' in value ? value.Order : undefined,
    )
    .pipe(xmlList(OrderSchema)),
});
const ByIntegrationCodeSchema = z.object({
  userName: Text,
  password: Text,
  integrationCode: Text,
});
/** `GetCargoInfo` ve `GetCargoTransaction` küçük harfli `username` alır. */
const QuerySchema = z.object({
  username: Text,
  password: Text,
  customerCode: Text,
  code: Text,
  integrationCode: Text,
});

type Order = z.infer<typeof OrderSchema>;

/** `SetOrder` sonuç kodları (`cargo-aras/NOTES.md` §4). */
const RESULT = {
  ok: ['0', 'Başarılı'],
  phone: ['935', 'ReceiverPhone1 alanı sayısal olmalıdır.'],
  integrationCode: ['937', 'Entegrasyon kodu boş olamaz.'],
  address: ['938', 'Alıcı adresi boş veya geçersiz.'],
  name: ['939', 'Alıcı adı boş olamaz.'],
  city: ['940', 'İl adı boş olamaz.'],
  town: ['941', 'İlçe adı boş olamaz.'],
  auth: ['1000', 'Kullanıcı adı veya şifre hatalı.'],
} as const satisfies Record<string, readonly [string, string]>;

function validateOrder(order: Order): readonly [string, string] {
  if (order.IntegrationCode === '') return RESULT.integrationCode;
  if (order.ReceiverName === '') return RESULT.name;
  if (order.ReceiverAddress === '') return RESULT.address;
  if (order.ReceiverAddress.includes(ARAS_MOCK_INVALID_ADDRESS_MARKER)) return RESULT.address;
  if (order.ReceiverCityName === '') return RESULT.city;
  if (order.ReceiverTownName === '') return RESULT.town;
  if (!/^\d+$/.test(order.ReceiverPhone1)) return RESULT.phone;
  return RESULT.ok;
}

function isAuthorized(userName: string, password: string): boolean {
  return userName === ARAS_MOCK_USERNAME && safeEqual(password, ARAS_MOCK_PASSWORD);
}

function soapResponse(c: Context, body: Record<string, unknown>, status: 200 | 500 = 200) {
  return c.body(buildSoapEnvelope({ body }), status, {
    'Content-Type': 'text/xml; charset=utf-8',
  });
}

function soapFault(c: Context, faultstring: string) {
  return soapResponse(c, { 'soap:Fault': { faultcode: 'soap:Client', faultstring } }, 500);
}

function operationResponse(c: Context, operation: string, result: unknown) {
  return soapResponse(c, {
    [`${operation}Response`]: { '@_xmlns': TEMPURI, [`${operation}Result`]: result },
  });
}

/** .NET `DataTable` yanıtını (şema + diffgram) taklit eder; satır yoksa diffgram boştur. */
function dataTable(tableName: string, rows: readonly Record<string, string>[]) {
  return {
    'xs:schema': { '@_id': 'NewDataSet', '@_xmlns:xs': XS, '@_xmlns:msdata': MSDATA },
    'diffgr:diffgram': {
      '@_xmlns:diffgr': DIFFGR,
      '@_xmlns:msdata': MSDATA,
      ...(rows.length === 0
        ? {}
        : {
            DocumentElement: {
              [tableName]: rows.map((row, index) => ({
                '@_diffgr:id': `${tableName}${String(index + 1)}`,
                '@_msdata:rowOrder': String(index),
                ...row,
              })),
            },
          }),
    },
  };
}

async function delayIfTimeoutCode(codes: readonly string[]): Promise<void> {
  if (codes.includes(ARAS_MOCK_TIMEOUT_CODE)) {
    await new Promise((resolve) => setTimeout(resolve, ARAS_MOCK_TIMEOUT_DELAY_MS));
  }
}

/** Teslim alınmış (takip numarası olan) ve iptal edilmemiş gönderi. */
function pickedUp(shipment: ArasMockShipment | undefined): shipment is ArasMockShipment & {
  trackingNumber: string;
} {
  return shipment !== undefined && !shipment.cancelled && shipment.trackingNumber !== undefined;
}

/**
 * Aras Kargo `arascargoservice.asmx` SOAP servisinin taklidi: `SetOrder`, `CancelDispatch`,
 * `GetOrderWithIntegrationCode`, `GetCargoInfo` ve `GetCargoTransaction`. Kimlik bilgileri:
 * {@link ARAS_MOCK_USERNAME} / {@link ARAS_MOCK_PASSWORD}, müşteri kodu
 * {@link ARAS_MOCK_CUSTOMER_CODE}.
 */
export const arasPlugin = defineMockPlugin({
  name: 'aras',
  basePath: '/aras',
  description:
    'Aras Kargo SOAP servisi taklidi: sipariş oluşturma, iptal ve hareket geçmişiyle takip.',
  scenarios: [
    {
      id: 'create-success',
      description:
        'Geçerli sipariş kaydedilir (ResultCode 0); aynı entegrasyon koduyla tekrar gönderim siparişi günceller.',
      trigger: 'Hazır gönderilerde olmayan herhangi bir entegrasyon kodu',
    },
    {
      id: 'create-invalid-address',
      description: 'SetOrder 938 (geçersiz alıcı adresi) döner.',
      trigger: `ReceiverAddress içinde "${ARAS_MOCK_INVALID_ADDRESS_MARKER}"`,
    },
    {
      id: 'create-invalid-credentials',
      description: 'SetOrder ve CancelDispatch 1000 (kullanıcı adı veya şifre hatalı) döner.',
      trigger: 'userName / password hatalı',
    },
    {
      id: 'cancel-success',
      description:
        'Teslim alınmamış sipariş iptal edilir; iptal edilen sipariş sorgularda bulunamaz.',
      trigger: 'Oluşturulmuş ve henüz teslim alınmamış siparişin entegrasyon kodu',
    },
    {
      id: 'cancel-not-allowed',
      description: `Teslim alınmış gönderinin iptali ${ARAS_MOCK_CANCEL_RESULT_CODES.notAllowed} (Köprü'ye özgü) ile reddedilir.`,
      trigger: `integrationCode=${ARAS_MOCK_IN_TRANSIT_CODE}`,
    },
    {
      id: 'track-created',
      description:
        'Teslim alınmamış siparişte GetCargoInfo boş tablo, sipariş sorgusu kayıt döner.',
      trigger: 'Oluşturulmuş ve henüz teslim alınmamış siparişin entegrasyon kodu',
    },
    {
      id: 'track-delivered',
      description: 'Beş adımlı hareket geçmişiyle teslim edilmiş gönderi (DURUM_KODU 6).',
      trigger: `integrationCode=${ARAS_MOCK_DELIVERED_CODE}`,
    },
    {
      id: 'track-in-transit',
      description: 'Teslim alınmış, transfer merkezinden çıkmış gönderi (DURUM_KODU 2).',
      trigger: `integrationCode=${ARAS_MOCK_IN_TRANSIT_CODE}`,
    },
    {
      id: 'track-out-for-delivery',
      description: 'Dağıtıma çıkmış gönderi (DURUM_KODU 4).',
      trigger: `integrationCode=${ARAS_MOCK_OUT_FOR_DELIVERY_CODE}`,
    },
    {
      id: 'track-returned',
      description: 'Teslim edilemeyip göndericiye iade edilmiş gönderi (son hareket iade).',
      trigger: `integrationCode=${ARAS_MOCK_RETURNED_CODE}`,
    },
    {
      id: 'shipment-not-found',
      description: `Bilinmeyen kodda sorgular boş döner, iptal ${ARAS_MOCK_CANCEL_RESULT_CODES.notFound} (Köprü'ye özgü) döner.`,
      trigger: 'Oluşturulmamış herhangi bir entegrasyon kodu',
    },
    {
      id: 'timeout',
      description: `Yanıt ${String(ARAS_MOCK_TIMEOUT_DELAY_MS)} ms gecikir; istemci zaman aşımı testleri için.`,
      trigger: `IntegrationCode=${ARAS_MOCK_TIMEOUT_CODE}`,
    },
    {
      id: 'invalid-query-credentials',
      description:
        'Sorgu operasyonlarında kullanıcı adı, şifre veya müşteri kodu hatalıysa SOAP Fault (HTTP 500) döner.',
      trigger: 'username / password / customerCode hatalı',
    },
  ],
  register: (app) => {
    const shipments = new Map<string, ArasMockShipment>(
      [...ARAS_MOCK_SEEDED_SHIPMENTS].map(([code, shipment]) => [code, { ...shipment }]),
    );
    let nextReceiverId = 700_001;

    app.post(ARAS_MOCK_SERVICE_PATH, async (c) => {
      const envelope = parseSoapEnvelope(await c.req.text());
      if (!envelope.ok) return soapFault(c, 'Geçersiz SOAP isteği.');
      const { body } = envelope.value;
      const name = Object.keys(body).find((key) => !key.startsWith('@_'));
      const content = name === undefined ? undefined : body[name];

      if (name === 'SetOrder') {
        const request = SetOrderSchema.safeParse(content);
        if (!request.success) return soapFault(c, 'Geçersiz SetOrder isteği.');
        const { userName, password, orderInfo } = request.data;
        await delayIfTimeoutCode(orderInfo.map((order) => order.IntegrationCode));
        const authorized = isAuthorized(userName, password);
        const results = orderInfo.map((order) => {
          const [ResultCode, ResultMessage] = authorized ? validateOrder(order) : RESULT.auth;
          if (ResultCode !== RESULT.ok[0]) return { ResultCode, ResultMessage };
          const existing = shipments.get(order.IntegrationCode);
          if (existing === undefined || existing.cancelled) {
            shipments.set(order.IntegrationCode, {
              order,
              trackingNumber: undefined,
              statusCode: undefined,
              cancelled: false,
              events: [],
            });
          } else {
            existing.order = order;
          }
          return {
            ResultCode,
            ResultMessage,
            InvoiceKey: order.IntegrationCode,
            OrgReceiverCustId: String(nextReceiverId++),
          };
        });
        return operationResponse(c, 'SetOrder', { OrderResultInfo: results });
      }

      if (name === 'CancelDispatch') {
        const request = ByIntegrationCodeSchema.safeParse(content);
        if (!request.success) return soapFault(c, 'Geçersiz CancelDispatch isteği.');
        const { userName, password, integrationCode } = request.data;
        await delayIfTimeoutCode([integrationCode]);
        const result = (ResultCode: string, ResultMessage: string) =>
          operationResponse(c, 'CancelDispatch', {
            ResultCode,
            ResultMessage,
            CargoKey: integrationCode,
          });
        if (!isAuthorized(userName, password)) return result(...RESULT.auth);
        const shipment = shipments.get(integrationCode);
        if (shipment === undefined || shipment.cancelled) {
          return result(ARAS_MOCK_CANCEL_RESULT_CODES.notFound, 'Sipariş bulunamadı.');
        }
        if (shipment.trackingNumber !== undefined) {
          return result(
            ARAS_MOCK_CANCEL_RESULT_CODES.notAllowed,
            'Kargo işlem gördüğü için sipariş iptal edilemez.',
          );
        }
        shipment.cancelled = true;
        return result('0', 'Sipariş iptal edildi.');
      }

      if (name === 'GetOrderWithIntegrationCode') {
        const request = ByIntegrationCodeSchema.safeParse(content);
        if (!request.success) return soapFault(c, 'Geçersiz GetOrderWithIntegrationCode isteği.');
        const { userName, password, integrationCode } = request.data;
        if (!isAuthorized(userName, password)) return soapFault(c, RESULT.auth[1]);
        await delayIfTimeoutCode([integrationCode]);
        const shipment = shipments.get(integrationCode);
        return operationResponse(
          c,
          'GetOrderWithIntegrationCode',
          shipment === undefined || shipment.cancelled ? '' : { Order: shipment.order },
        );
      }

      if (name === 'GetCargoInfo' || name === 'GetCargoTransaction') {
        const request = QuerySchema.safeParse(content);
        if (!request.success) return soapFault(c, `Geçersiz ${name} isteği.`);
        const { username, password, integrationCode } = request.data;
        const customerCode =
          name === 'GetCargoInfo' ? request.data.customerCode : request.data.code;
        if (!isAuthorized(username, password) || customerCode !== ARAS_MOCK_CUSTOMER_CODE) {
          return soapFault(c, 'Kullanıcı adı, şifre veya müşteri kodu hatalı.');
        }
        await delayIfTimeoutCode([integrationCode]);
        const shipment = shipments.get(integrationCode);
        if (name === 'GetCargoInfo') {
          const rows = pickedUp(shipment)
            ? [
                {
                  MUSTERI_KODU: ARAS_MOCK_CUSTOMER_CODE,
                  MUSTERI_OZEL_KODU: integrationCode,
                  KARGO_TAKIP_NO: shipment.trackingNumber,
                  ALICI: shipment.order.ReceiverName ?? '',
                  DURUM_KODU: shipment.statusCode ?? '',
                  DURUMU: ARAS_MOCK_STATUS_NAMES[shipment.statusCode ?? ''] ?? '',
                },
              ]
            : [];
          return operationResponse(c, name, dataTable('IrsData', rows));
        }
        const rows = pickedUp(shipment) ? shipment.events.map((event) => ({ ...event })) : [];
        return operationResponse(c, name, dataTable('WEBCARGODATA13', rows));
      }

      return soapFault(c, `Desteklenmeyen operasyon: ${name ?? '(boş)'}`);
    });
  },
});
