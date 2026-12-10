import type {
  NotificationRequestInput,
  ThreeDSInitRequestInput,
  ThreeDSInitResult,
} from '@kopru/core';
import {
  PAYTR_MOCK_MERCHANT_ID,
  PAYTR_MOCK_MERCHANT_KEY,
  PAYTR_MOCK_MERCHANT_SALT,
  PAYTR_MOCK_SUCCESS_CARD,
  PAYTR_MOCK_THREEDS_PATH,
  createPaytrMockNotification,
  type PaytrMockNotificationInput,
} from '@kopru/mock-server';
import { expect, inject } from 'vitest';
import type { PaytrConfigInput } from '../src/index.js';

/** Mock server'a yönlendirilmiş PayTR konfigürasyonu. */
export function mockConfig(overrides: Partial<PaytrConfigInput> = {}): PaytrConfigInput {
  return {
    merchantId: PAYTR_MOCK_MERCHANT_ID,
    merchantKey: PAYTR_MOCK_MERCHANT_KEY,
    merchantSalt: PAYTR_MOCK_MERCHANT_SALT,
    testMode: true,
    baseUrl: `${inject('mockServerUrl')}/paytr`,
    ...overrides,
  };
}

/** Anonim test alıcısı; PayTR'nin zorunlu tuttuğu IP, telefon ve adres dahil. */
export const buyer = {
  id: 'BUYER-1',
  firstName: 'Test',
  lastName: 'Kullanıcı',
  email: 'test@example.com',
  phone: '0532 000 00 00',
  ip: '127.0.0.1',
  address: {
    cityCode: '34',
    district: 'Kadıköy',
    addressLine: 'Örnek Sokak No: 1',
  },
} satisfies ThreeDSInitRequestInput['buyer'];

let sequence = 0;

/** Her çağrıda benzersiz, PayTR kuralına uygun (harf/rakam) sipariş numarası. */
export function nextOrderId(): string {
  sequence += 1;
  return `ORDER${String(Date.now())}${String(sequence)}`;
}

/** Verilen kartla 10,50 TL'lik 3DS başlatma isteği. */
export function threeDSInput(
  cardNumber: string = PAYTR_MOCK_SUCCESS_CARD,
  overrides: Partial<ThreeDSInitRequestInput> = {},
): ThreeDSInitRequestInput {
  return {
    orderId: nextOrderId(),
    amount: { value: 1050, currency: 'TRY' },
    card: { holderName: 'PAYTR TEST', number: cardNumber, expiry: '12/30', cvc: '000' },
    buyer,
    callbackUrl: 'https://shop.example/paytr/return',
    ...overrides,
  };
}

/**
 * Alıcının tarayıcısını taklit eder: 3DS başlatma sonucundaki formu PayTR'ye (mock) POST eder,
 * ardından banka doğrulamasını tamamlar. Son yanıt (yönlendirme veya hata sayfası) döner.
 */
export async function completeInBrowser(result: ThreeDSInitResult): Promise<Response> {
  if (result.action.type !== 'redirect') throw new Error('expected a redirect action');
  const form = await fetch(result.action.url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams(result.action.fields).toString(),
  });
  expect(form.status).toBe(200);
  return fetch(`${inject('mockServerUrl')}/paytr${PAYTR_MOCK_THREEDS_PATH}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ merchant_oid: result.orderId }).toString(),
    redirect: 'manual',
  });
}

/** Mock bilgileriyle imzalanmış PayTR bildirimi. */
export function notificationInput(
  overrides: Partial<PaytrMockNotificationInput> = {},
): NotificationRequestInput {
  return createPaytrMockNotification({
    merchantOid: 'ORDER1',
    totalAmount: 1050,
    merchantKey: PAYTR_MOCK_MERCHANT_KEY,
    merchantSalt: PAYTR_MOCK_MERCHANT_SALT,
    ...overrides,
  });
}
