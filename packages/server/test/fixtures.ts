import { aras } from '@kopru/aras';
import type {
  ChargeRequestInput,
  CreateShipmentRequestInput,
  ThreeDSInitRequestInput,
} from '@kopru/core';
import { iyzico } from '@kopru/iyzico';
import {
  ARAS_MOCK_CUSTOMER_CODE,
  ARAS_MOCK_PASSWORD,
  ARAS_MOCK_USERNAME,
  IYZICO_MOCK_API_KEY,
  IYZICO_MOCK_SECRET_KEY,
  IYZICO_MOCK_SUCCESS_CARD,
  PAYTR_MOCK_MERCHANT_ID,
  PAYTR_MOCK_MERCHANT_KEY,
  PAYTR_MOCK_MERCHANT_SALT,
  YURTICI_MOCK_PASSWORD,
  YURTICI_MOCK_USERNAME,
} from '@kopru/mock-server';
import { paytr } from '@kopru/paytr';
import { yurtici } from '@kopru/yurtici';
import { inject } from 'vitest';
import { createServer, type ServerApp, type ServerOptions } from '../src/index.js';

/** Testlerde kullanılan API anahtarı (sentetik). */
export const API_KEY = 'test-api-key-0123456789abcdef';

/** Kimlik doğrulama başlığı. */
export const AUTH = { Authorization: `Bearer ${API_KEY}` } as const;

/** Mock server'ın kök adresi. */
export function mockUrl(): string {
  return inject('mockServerUrl');
}

/** Mock server'a yönlendirilmiş sağlayıcılar. */
export const providers = {
  iyzico: () =>
    iyzico({
      apiKey: IYZICO_MOCK_API_KEY,
      secretKey: IYZICO_MOCK_SECRET_KEY,
      baseUrl: `${mockUrl()}/iyzico`,
    }),
  paytr: () =>
    paytr({
      merchantId: PAYTR_MOCK_MERCHANT_ID,
      merchantKey: PAYTR_MOCK_MERCHANT_KEY,
      merchantSalt: PAYTR_MOCK_MERCHANT_SALT,
      baseUrl: `${mockUrl()}/paytr`,
    }),
  yurtici: () =>
    yurtici({
      username: YURTICI_MOCK_USERNAME,
      password: YURTICI_MOCK_PASSWORD,
      baseUrl: `${mockUrl()}/yurtici`,
    }),
  aras: () =>
    aras({
      username: ARAS_MOCK_USERNAME,
      password: ARAS_MOCK_PASSWORD,
      customerCode: ARAS_MOCK_CUSTOMER_CODE,
      baseUrl: `${mockUrl()}/aras`,
    }),
};

/** iyzico + Yurtiçi ile yapılandırılmış test sunucusu. */
export function testServer(overrides: Partial<ServerOptions> = {}): ServerApp {
  return createServer({
    payment: providers.iyzico(),
    cargo: providers.yurtici(),
    apiKeys: [API_KEY],
    ...overrides,
  });
}

/** Kimlik doğrulamalı JSON isteği. */
export function jsonRequest(
  app: ServerApp,
  method: 'POST' | 'GET' | 'DELETE',
  path: string,
  body?: unknown,
  headers: Record<string, string> = {},
): Promise<Response> {
  return Promise.resolve(
    app.request(path, {
      method,
      headers: { ...AUTH, 'Content-Type': 'application/json', ...headers },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    }),
  );
}

/** Yanıt gövdesini JSON olarak okur. */
export async function readJson(response: Response): Promise<Record<string, unknown>> {
  const value: unknown = await response.json();
  if (typeof value !== 'object' || value === null) throw new Error('Expected a JSON object');
  return { ...value };
}

/** Anonim test alıcısı (TCKN sentetik ve algoritmik olarak geçerlidir). */
const buyer = {
  id: 'BUYER-1',
  firstName: 'Test',
  lastName: 'Kullanıcı',
  email: 'test@example.com',
  phone: '0532 000 00 00',
  identityNumber: '10000000146',
  ip: '127.0.0.1',
  address: {
    cityCode: '34',
    district: 'Kadıköy',
    addressLine: 'Örnek Sokak No: 1',
    postalCode: '34710',
  },
} satisfies ChargeRequestInput['buyer'];

/** 10,50 TL'lik tahsilat isteği. */
export function chargeBody(
  cardNumber: string = IYZICO_MOCK_SUCCESS_CARD,
  orderId = 'ORDER-1',
): ChargeRequestInput {
  return {
    orderId,
    amount: { value: 1050, currency: 'TRY' },
    card: { holderName: 'Test Kullanıcı', number: cardNumber, expiry: '12/30', cvc: '123' },
    buyer,
  };
}

/** 3DS başlatma isteği. */
export function threeDSBody(orderId = 'ORDER-3DS'): ThreeDSInitRequestInput {
  return {
    ...chargeBody(IYZICO_MOCK_SUCCESS_CARD, orderId),
    callbackUrl: 'https://shop.example/3ds',
  };
}

/** Gönderi oluşturma isteği. */
export function shipmentBody(referenceId: string): CreateShipmentRequestInput {
  return {
    referenceId,
    recipient: {
      name: 'Test Alıcı',
      phone: '0532 000 00 00',
      address: {
        cityCode: '06',
        district: 'Çankaya',
        addressLine: 'Örnek Caddesi No: 1',
      },
    },
    desi: 2,
  };
}

/** 3DS HTML formundaki gizli alanları okur. */
export function formFields(html: string): Record<string, string> {
  const fields: Record<string, string> = {};
  for (const match of html.matchAll(/name="([^"]+)" value="([^"]*)"/g)) {
    const [, name, value] = match;
    if (name !== undefined && value !== undefined) fields[name] = value;
  }
  return fields;
}
