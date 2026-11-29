import {
  PaymentError,
  ValidationError,
  err,
  ok,
  toDecimalString,
  type CardScheme,
  type CardType,
  type InstallmentOption,
  type InstallmentQueryRequest,
  type InstallmentQueryResult,
  type KopruError,
  type Result,
} from '@kopru/core';
import type { IyzicoConfig } from '../config.js';
import { IYZICO_PROVIDER_ID } from '../errors.js';
import type { IyzicoInstallmentRequest } from '../schemas/request.js';
import type { IyzicoInstallmentDetail, IyzicoInstallmentResponse } from '../schemas/response.js';
import { fromIyzicoAmount } from './amount.js';

/** iyzico taksit sorgusunun desteklediği tek para birimi. */
export const IYZICO_INSTALLMENT_CURRENCY = 'TRY';

const CARD_TYPES: Readonly<Record<string, CardType>> = {
  CREDIT_CARD: 'credit',
  DEBIT_CARD: 'debit',
  PREPAID_CARD: 'prepaid',
};

const CARD_SCHEMES: Readonly<Record<string, CardScheme>> = {
  VISA: 'visa',
  MASTER_CARD: 'mastercard',
  AMERICAN_EXPRESS: 'amex',
  TROY: 'troy',
};

/**
 * Taksit sorgusunu `POST /payment/iyzipos/installment` isteğine çevirir.
 *
 * - iyzico 6 veya 8 haneli BIN kabul eder; 7 haneli BIN'in ilk 6 hanesi gönderilir.
 * - Taksit fiyatları yalnızca TL için verilir; başka para biriminde ağ isteği yapılmadan
 *   `VALIDATION_FAILED` döner.
 */
export function toIyzicoInstallmentRequest(
  input: InstallmentQueryRequest,
  config: Pick<IyzicoConfig, 'locale'>,
): Result<IyzicoInstallmentRequest, ValidationError> {
  if (input.amount.currency !== IYZICO_INSTALLMENT_CURRENCY) {
    return err(
      new ValidationError({
        message: `iyzico installment query supports only ${IYZICO_INSTALLMENT_CURRENCY}`,
        provider: IYZICO_PROVIDER_ID,
        details: {
          issues: [
            {
              path: 'amount.currency',
              code: 'invalid_value',
              message: `Expected ${IYZICO_INSTALLMENT_CURRENCY}`,
            },
          ],
        },
      }),
    );
  }
  return ok({
    locale: config.locale,
    binNumber: input.bin.length === 7 ? input.bin.slice(0, 6) : input.bin,
    price: toDecimalString(input.amount),
  });
}

function toOptions(
  detail: IyzicoInstallmentDetail,
  input: InstallmentQueryRequest,
): Result<InstallmentOption[], KopruError> {
  const byCount = new Map<number, InstallmentOption>();
  for (const price of detail.installmentPrices) {
    const installmentAmount = fromIyzicoAmount(price.installmentPrice, input.amount.currency);
    if (!installmentAmount.ok) return installmentAmount;
    const totalAmount = fromIyzicoAmount(price.totalPrice, input.amount.currency);
    if (!totalAmount.ok) return totalAmount;
    // Sıfır tutarlı seçenek taksit sunulmadığı anlamına gelir; sonuca alınmaz.
    if (installmentAmount.value.value === 0 || totalAmount.value.value === 0) continue;
    if (!byCount.has(price.installmentNumber)) {
      byCount.set(price.installmentNumber, {
        installments: price.installmentNumber,
        installmentAmount: installmentAmount.value,
        totalAmount: totalAmount.value,
      });
    }
  }
  // Tek çekim her geçerli kartta mümkündür; iyzico listede vermediyse tutarın kendisiyle eklenir.
  if (!byCount.has(1)) {
    byCount.set(1, { installments: 1, installmentAmount: input.amount, totalAmount: input.amount });
  }
  return ok([...byCount.values()].sort((a, b) => a.installments - b.installments));
}

/**
 * Taksit sorgusu yanıtını `InstallmentQueryResult`'a çevirir. Saf fonksiyondur.
 *
 * Yanıtta kart bilgisi yoksa (tanınmayan BIN) `PAYMENT_INVALID_CARD` döner. Taksit sayıları
 * tekilleştirilir ve artan sıraya dizilir; tek çekim seçeneği her zaman bulunur.
 */
export function toInstallmentQueryResult(
  response: IyzicoInstallmentResponse,
  input: InstallmentQueryRequest,
): Result<InstallmentQueryResult, KopruError> {
  const detail = response.installmentDetails[0];
  if (detail === undefined) {
    return err(
      new PaymentError({
        code: 'PAYMENT_INVALID_CARD',
        message: 'iyzico returned no installment details for the BIN',
        provider: IYZICO_PROVIDER_ID,
      }),
    );
  }
  const options = toOptions(detail, input);
  if (!options.ok) return options;

  const cardType = detail.cardType === undefined ? undefined : CARD_TYPES[detail.cardType];
  const cardScheme =
    detail.cardAssociation === undefined
      ? undefined
      : (CARD_SCHEMES[detail.cardAssociation] ?? 'other');
  return ok({
    bin: input.bin,
    ...(detail.bankName === undefined || detail.bankName === ''
      ? {}
      : { bankName: detail.bankName }),
    ...(detail.bankCode === undefined ? {} : { bankCode: detail.bankCode }),
    ...(cardType === undefined ? {} : { cardType }),
    ...(cardScheme === undefined ? {} : { cardScheme }),
    ...(detail.cardFamilyName === undefined || detail.cardFamilyName === ''
      ? {}
      : { cardFamily: detail.cardFamilyName }),
    ...(detail.commercial === undefined ? {} : { commercial: detail.commercial === 1 }),
    options: options.value,
  });
}
