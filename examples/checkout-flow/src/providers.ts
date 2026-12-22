import type { Card, CargoProvider, PaymentProvider } from '@kopru/core';
import { aras } from '@kopru/aras';
import { iyzico } from '@kopru/iyzico';
import {
  ARAS_MOCK_CUSTOMER_CODE,
  ARAS_MOCK_DELIVERED_CODE,
  ARAS_MOCK_PASSWORD,
  ARAS_MOCK_USERNAME,
  IYZICO_MOCK_API_KEY,
  IYZICO_MOCK_SECRET_KEY,
  IYZICO_MOCK_SUCCESS_CARD,
  PAYTR_MOCK_MERCHANT_ID,
  PAYTR_MOCK_MERCHANT_KEY,
  PAYTR_MOCK_MERCHANT_SALT,
  PAYTR_MOCK_SUCCESS_CARD,
  YURTICI_MOCK_DELIVERED_KEY,
  YURTICI_MOCK_PASSWORD,
  YURTICI_MOCK_USERNAME,
} from '@kopru/mock-server';
import { paytr } from '@kopru/paytr';
import { yurtici } from '@kopru/yurtici';

const card = (number: string): Card => ({
  holderName: 'Ada Yilmaz',
  number,
  expiry: '12/30',
  cvc: '987',
});

/** Ödeme sağlayıcısı seçeneği: mock'a yönlendirilmiş sağlayıcı ve mock'un test kartları. */
export interface PaymentChoice {
  readonly create: (mockUrl: string) => PaymentProvider;
  /** 3D Secure ile ödemenin yapıldığı kart. */
  readonly card: Card;
  /** Yetersiz bakiye nedeniyle reddedilen kart. */
  readonly declinedCard: Card;
}

/** Kargo sağlayıcısı seçeneği. */
export interface CargoChoice {
  readonly create: (mockUrl: string) => CargoProvider;
  /** Mock'ta hazır bulunan, teslim edilmiş gönderinin referansı. */
  readonly shippedReferenceId: string;
}

/**
 * Seçilebilir ödeme sağlayıcıları. Gerçek ortama geçerken yalnızca buradaki kimlik
 * bilgileri ve `baseUrl` değişir (örn. iyzico'da `sandbox: true`).
 */
export const PAYMENT_CHOICES = {
  iyzico: {
    create: (mockUrl) =>
      iyzico({
        apiKey: IYZICO_MOCK_API_KEY,
        secretKey: IYZICO_MOCK_SECRET_KEY,
        baseUrl: `${mockUrl}/iyzico`,
      }),
    card: card(IYZICO_MOCK_SUCCESS_CARD),
    declinedCard: card('4111111111111129'),
  },
  paytr: {
    create: (mockUrl) =>
      paytr({
        merchantId: PAYTR_MOCK_MERCHANT_ID,
        merchantKey: PAYTR_MOCK_MERCHANT_KEY,
        merchantSalt: PAYTR_MOCK_MERCHANT_SALT,
        baseUrl: `${mockUrl}/paytr`,
      }),
    card: card(PAYTR_MOCK_SUCCESS_CARD),
    declinedCard: card('4111110000000013'),
  },
} as const satisfies Record<string, PaymentChoice>;

/** Seçilebilir kargo sağlayıcıları. */
export const CARGO_CHOICES = {
  yurtici: {
    create: (mockUrl) =>
      yurtici({
        username: YURTICI_MOCK_USERNAME,
        password: YURTICI_MOCK_PASSWORD,
        baseUrl: `${mockUrl}/yurtici`,
      }),
    shippedReferenceId: YURTICI_MOCK_DELIVERED_KEY,
  },
  aras: {
    create: (mockUrl) =>
      aras({
        username: ARAS_MOCK_USERNAME,
        password: ARAS_MOCK_PASSWORD,
        customerCode: ARAS_MOCK_CUSTOMER_CODE,
        baseUrl: `${mockUrl}/aras`,
      }),
    shippedReferenceId: ARAS_MOCK_DELIVERED_CODE,
  },
} as const satisfies Record<string, CargoChoice>;

/** Ödeme sağlayıcısı kimliği. */
export type PaymentId = keyof typeof PAYMENT_CHOICES;

/** Kargo sağlayıcısı kimliği. */
export type CargoId = keyof typeof CARGO_CHOICES;

/** Değerin tabloda tanımlı bir sağlayıcı olup olmadığını denetler. */
export function isChoice<K extends string>(
  choices: Readonly<Record<K, unknown>>,
  id: string,
): id is K {
  return Object.hasOwn(choices, id);
}
