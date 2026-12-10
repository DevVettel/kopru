import {
  ValidationError,
  err,
  ok,
  type CardScheme,
  type CardType,
  type InstallmentOption,
  type InstallmentQueryRequest,
  type InstallmentQueryResult,
  type Money,
  type Result,
} from '@kopru/core';
import { PAYTR_PROVIDER_ID } from '../errors.js';
import type { PaytrBinResponse, PaytrInstallmentRatesResponse } from '../schemas/response.js';
import { PAYTR_MAX_INSTALLMENTS } from './three-ds.js';

/** PayTR taksit sorgusunun desteklediği tek para birimi. */
export const PAYTR_INSTALLMENT_CURRENCY = 'TRY';

/** Kart programına dahil olmayan kartlarda BIN sorgusunun döndüğü `brand` değeri. */
export const PAYTR_NO_BRAND = 'none';

const RATE_KEY = /^taksit_(\d+)$/;
const RATE_VALUE = /^(\d+)(?:[.,](\d+))?$/;

/** Oranların tutulduğu ölçek: yüzde × 10 000 (dört ondalık hane). */
const RATE_SCALE = 10_000;

const CARD_TYPES: Readonly<Record<string, CardType>> = { credit: 'credit', debit: 'debit' };

const CARD_SCHEMES: Readonly<Record<string, CardScheme>> = {
  VISA: 'visa',
  MASTERCARD: 'mastercard',
  AMEX: 'amex',
  TROY: 'troy',
};

/**
 * Taksit sorgusunun para birimini denetler ve PayTR'nin kabul ettiği BIN'i döner
 * (6 veya 8 hane; 7 haneli BIN'in ilk 6 hanesi).
 *
 * @returns TRY dışındaki para biriminde ağ isteği yapılmadan `VALIDATION_FAILED`
 */
export function toPaytrBinNumber(input: InstallmentQueryRequest): Result<string, ValidationError> {
  if (input.amount.currency !== PAYTR_INSTALLMENT_CURRENCY) {
    return err(
      new ValidationError({
        message: `PayTR installment query supports only ${PAYTR_INSTALLMENT_CURRENCY}`,
        provider: PAYTR_PROVIDER_ID,
        details: {
          issues: [
            {
              path: 'amount.currency',
              code: 'invalid_value',
              message: `Expected ${PAYTR_INSTALLMENT_CURRENCY}`,
            },
          ],
        },
      }),
    );
  }
  return ok(input.bin.length === 7 ? input.bin.slice(0, 6) : input.bin);
}

/**
 * Kartla taksit yapılıp yapılamayacağını döner: kart bir programa (`world`, `bonus` …) dahil
 * olmalı ve banka kartı (debit) olmamalıdır.
 */
export function isInstallmentEligible(bin: PaytrBinResponse): boolean {
  const brand = bin.brand?.trim().toLowerCase();
  return (
    brand !== undefined &&
    brand !== '' &&
    brand !== PAYTR_NO_BRAND &&
    bin.cardType?.toLowerCase() !== 'debit'
  );
}

/**
 * Yüzde cinsinden oranı (`2.75`, `"2,75"`) yüzde × 10 000 tam sayısına çevirir. Kayan nokta
 * aritmetiği yapılmaz; dört ondalık haneden fazlası atılır.
 *
 * @returns Geçersiz değerde `undefined`
 */
export function parsePaytrRate(value: string): number | undefined {
  const match = RATE_VALUE.exec(value.trim());
  if (match === null) return undefined;
  const whole = Number(match[1]);
  const fraction = Number((match[2] ?? '').padEnd(4, '0').slice(0, 4));
  const scaled = whole * RATE_SCALE + fraction;
  return Number.isSafeInteger(scaled) ? scaled : undefined;
}

/**
 * Oran uygulanmış toplam: `tutar + yuvarla(tutar × oran / 100)`. Vade farkının alıcıya
 * yansıtıldığı varsayılır (NOTES.md §6).
 */
export function applyPaytrRate(amount: number, scaledRate: number): number {
  return amount + Math.round((amount * scaledRate) / (100 * RATE_SCALE));
}

function toOptions(
  amount: Money,
  rates: Readonly<Record<string, string>> | undefined,
  maxInstallments: number,
): InstallmentOption[] {
  const options = new Map<number, InstallmentOption>([
    [1, { installments: 1, installmentAmount: amount, totalAmount: amount }],
  ]);
  for (const [key, value] of Object.entries(rates ?? {})) {
    const count = Number(RATE_KEY.exec(key)?.[1]);
    const rate = parsePaytrRate(value);
    if (!Number.isSafeInteger(count) || count < 2 || count > maxInstallments) continue;
    if (rate === undefined) continue;
    const total = applyPaytrRate(amount.value, rate);
    options.set(count, {
      installments: count,
      installmentAmount: {
        value: Math.max(1, Math.round(total / count)),
        currency: amount.currency,
      },
      totalAmount: { value: total, currency: amount.currency },
    });
  }
  return [...options.values()].sort((a, b) => a.installments - b.installments);
}

function maxInstallmentsFor(
  bin: PaytrBinResponse,
  rates: PaytrInstallmentRatesResponse | undefined,
): number {
  const commercial = bin.businessCard?.toLowerCase() === 'y';
  const limit = Number(rates?.max_inst_non_bus);
  if (commercial || !Number.isSafeInteger(limit) || limit < 1) return PAYTR_MAX_INSTALLMENTS;
  return Math.min(limit, PAYTR_MAX_INSTALLMENTS);
}

/**
 * BIN sorgusu ve taksit oranlarını `InstallmentQueryResult`'a çevirir. Saf fonksiyondur.
 *
 * - Oran tablosu kartın programına (`brand`) göre seçilir; anahtarlar `taksit_N` biçimindedir.
 * - Ticari olmayan kartlarda taksit sayısı `max_inst_non_bus` ile sınırlanır; en fazla 12.
 * - Taksite uygun olmayan kartlar (veya `rates` verilmezse) yalnızca tek çekim seçeneği alır.
 *   Tek çekim her zaman sonuçtadır ve tutarın kendisidir.
 */
export function toInstallmentQueryResult(
  input: InstallmentQueryRequest,
  bin: PaytrBinResponse,
  rates: PaytrInstallmentRatesResponse | undefined,
): InstallmentQueryResult {
  const brand = bin.brand?.trim().toLowerCase();
  const table =
    rates === undefined || brand === undefined || !isInstallmentEligible(bin)
      ? undefined
      : rates.oranlar[brand];
  const cardType = bin.cardType === undefined ? undefined : CARD_TYPES[bin.cardType.toLowerCase()];
  const cardScheme =
    bin.schema === undefined ? undefined : (CARD_SCHEMES[bin.schema.toUpperCase()] ?? 'other');
  const bankName = bin.bank?.trim();
  const bankCode = bin.bankCode?.trim();

  return {
    bin: input.bin,
    ...(bankName === undefined || bankName === '' ? {} : { bankName }),
    ...(bankCode === undefined || bankCode === '' ? {} : { bankCode }),
    ...(cardType === undefined ? {} : { cardType }),
    ...(cardScheme === undefined ? {} : { cardScheme }),
    ...(brand === undefined || brand === '' || brand === PAYTR_NO_BRAND
      ? {}
      : { cardFamily: brand }),
    ...(bin.businessCard === undefined
      ? {}
      : { commercial: bin.businessCard.toLowerCase() === 'y' }),
    options: toOptions(input.amount, table, maxInstallmentsFor(bin, rates)),
  };
}
