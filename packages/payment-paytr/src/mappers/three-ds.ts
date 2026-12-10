import {
  ValidationError,
  err,
  formatIstanbulDateTime,
  getCityName,
  istanbulLocalToDateTime,
  ok,
  toDecimalString,
  type ChargeResult,
  type KopruError,
  type Result,
  type ThreeDSCallback,
  type ThreeDSInitRequest,
  type ThreeDSInitResult,
} from '@kopru/core';
import { createPaymentToken } from '../auth.js';
import { PAYTR_PATHS } from '../api.js';
import type { PaytrConfig } from '../config.js';
import { PAYTR_PROVIDER_ID } from '../errors.js';
import type { PaytrStatusResponse } from '../schemas/response.js';
import { PAYTR_CURRENCIES, fromPaytrDecimal } from './amount.js';

/** PayTR'nin kabul ettiği en yüksek taksit sayısı. */
export const PAYTR_MAX_INSTALLMENTS = 12;

/** Callback adresine eklenen ve `completeThreeDS`'in okuduğu sorgu parametresi. */
export const PAYTR_CALLBACK_ORDER_PARAM = 'merchant_oid';

/** PayTR `merchant_oid` yalnızca harf ve rakam içerebilir (en fazla 64 karakter). */
const MERCHANT_OID_PATTERN = /^[A-Za-z0-9]{1,64}$/;

function invalid(path: string, message: string): ValidationError {
  return new ValidationError({
    message: `PayTR requires ${path}: ${message}`,
    provider: PAYTR_PROVIDER_ID,
    details: { issues: [{ path, code: 'custom', message }] },
  });
}

/** Sipariş numarasının PayTR `merchant_oid` kuralına uyup uymadığını döner. */
export function isValidMerchantOid(value: string): boolean {
  return MERCHANT_OID_PATTERN.test(value);
}

function withOrderParam(url: string, orderId: string): string {
  const parsed = new URL(url);
  parsed.searchParams.set(PAYTR_CALLBACK_ORDER_PARAM, orderId);
  return parsed.toString();
}

function toBasket(input: ThreeDSInitRequest): string {
  const items =
    input.items === undefined
      ? [[input.description ?? `Sipariş ${input.orderId}`, toDecimalString(input.amount), 1]]
      : input.items.map((item) => [item.name, toDecimalString(item.price), 1]);
  return JSON.stringify(items);
}

/** `toPaytrThreeDSInitResult` seçenekleri. */
export interface PaytrThreeDSOptions {
  /** BIN sorgusundan gelen kart programı (`world`, `bonus` …); yalnızca taksitli ödemede. */
  cardType?: string;
}

/**
 * 3DS başlatma isteğini PayTR Direkt API ödeme formuna çevirir. Saf fonksiyondur.
 *
 * PayTR kart bilgisi içeren formun mağaza sunucusundan değil, alıcının tarayıcısından
 * doğrudan PayTR'ye POST edilmesini ister. Bu yüzden sonuç bir `redirect` (POST) eylemidir;
 * form alanları kart bilgilerini içerir ve **loglanmamalı, saklanmamalıdır.**
 *
 * - `orderId` yalnızca harf/rakam olmalıdır; `buyer.ip`, `buyer.phone` ve adres (fatura adresi
 *   veya alıcı adresi) zorunludur. Eksikse ağ isteği yapılmadan `VALIDATION_FAILED` döner.
 * - Başarı ve hata dönüş adresleri `callbackUrl`'e `merchant_oid` sorgu parametresi eklenerek üretilir.
 */
export function toPaytrThreeDSInitResult(
  input: ThreeDSInitRequest,
  config: PaytrConfig,
  options: PaytrThreeDSOptions = {},
): Result<ThreeDSInitResult, ValidationError> {
  if (!isValidMerchantOid(input.orderId)) {
    return err(invalid('orderId', 'must contain only letters and digits (max 64)'));
  }
  if (input.installments > PAYTR_MAX_INSTALLMENTS) {
    return err(invalid('installments', `must be at most ${String(PAYTR_MAX_INSTALLMENTS)}`));
  }
  const { buyer } = input;
  if (buyer.ip === undefined) return err(invalid('buyer.ip', 'buyer IP address is required'));
  if (buyer.phone === undefined) return err(invalid('buyer.phone', 'buyer phone is required'));
  const address = input.billingAddress ?? buyer.address;
  if (address === undefined) {
    return err(invalid('billingAddress', 'billing address or buyer.address is required'));
  }

  const [expiryMonth = '', expiryYear = ''] = input.card.expiry.split('/');
  const tokenFields = {
    user_ip: buyer.ip,
    merchant_oid: input.orderId,
    email: buyer.email,
    payment_amount: toDecimalString(input.amount),
    payment_type: 'card',
    installment_count: input.installments > 1 ? String(input.installments) : '0',
    currency: PAYTR_CURRENCIES[input.amount.currency],
    test_mode: config.testMode ? '1' : '0',
    non_3d: '0',
  };
  const fields: Record<string, string> = {
    merchant_id: config.merchantId,
    ...tokenFields,
    paytr_token: createPaymentToken(config, tokenFields),
    merchant_ok_url: withOrderParam(input.callbackUrl, input.orderId),
    merchant_fail_url: withOrderParam(input.callbackUrl, input.orderId),
    user_name: `${buyer.firstName} ${buyer.lastName}`.slice(0, 60),
    user_address:
      `${address.addressLine} ${address.district}/${getCityName(address.cityCode)}`.slice(0, 400),
    user_phone: buyer.phone,
    user_basket: toBasket(input),
    client_lang: config.language,
    debug_on: config.debug ? '1' : '0',
    cc_owner: input.card.holderName.slice(0, 50),
    card_number: input.card.number,
    expiry_month: expiryMonth,
    expiry_year: expiryYear,
    cvv: input.card.cvc,
    ...(options.cardType === undefined ? {} : { card_type: options.cardType }),
  };

  return ok({
    orderId: input.orderId,
    transactionId: input.orderId,
    action: {
      type: 'redirect',
      url: `${config.baseUrl}${PAYTR_PATHS.payment}`,
      method: 'POST',
      fields,
    },
  });
}

/**
 * 3DS callback verisinden sorgulanacak sipariş numarasını alır. Callback tarayıcıdan geldiği
 * için yalnızca hangi siparişin sorgulanacağını belirler; sonuç sunucudan sunucuya yapılan
 * durum sorgusuyla kesinleşir.
 */
export function toPaytrCallbackOrderId(input: ThreeDSCallback): Result<string, ValidationError> {
  const orderId = input.payload[PAYTR_CALLBACK_ORDER_PARAM];
  if (orderId === undefined || !isValidMerchantOid(orderId)) {
    return err(
      invalid(
        `payload.${PAYTR_CALLBACK_ORDER_PARAM}`,
        'callback must carry the merchant_oid query parameter',
      ),
    );
  }
  return ok(orderId);
}

const DIGITS = /^\d+$/;

/**
 * Durum sorgu yanıtını `ChargeResult`'a çevirir. Saf fonksiyondur. PayTR ayrı bir işlem
 * kimliği vermediği için `transactionId` sipariş numarasıdır (`merchant_oid`).
 *
 * @param now - `payment_date` yoksa veya çözülemezse kullanılan zaman
 */
export function toChargeResult(
  response: PaytrStatusResponse,
  orderId: string,
  now: Date,
): Result<ChargeResult, KopruError> {
  const amount = fromPaytrDecimal(response.payment_amount, response.currency);
  if (!amount.ok) return amount;

  const installments = Number(response.taksit ?? '0');
  const createdAt =
    (response.payment_date === undefined
      ? undefined
      : istanbulLocalToDateTime(response.payment_date.trim().replace(' ', 'T'))) ??
    formatIstanbulDateTime(now);
  const pan = response.masked_pan?.replace(/\s/g, '') ?? '';
  const firstSix = pan.slice(0, 6);
  const lastFour = pan.slice(-4);

  return ok({
    transactionId: orderId,
    orderId,
    amount: amount.value,
    installments: Number.isSafeInteger(installments) && installments > 1 ? installments : 1,
    createdAt,
    ...(DIGITS.test(firstSix) && firstSix.length === 6 ? { cardBin: firstSix } : {}),
    ...(DIGITS.test(lastFour) && lastFour.length === 4 ? { cardLastFour: lastFour } : {}),
    ...(response.kart_marka === undefined || response.kart_marka.trim() === ''
      ? {}
      : { cardFamily: response.kart_marka.trim() }),
  });
}
