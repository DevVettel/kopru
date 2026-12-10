import {
  ProviderError,
  err,
  fromDecimalString,
  ok,
  type Currency,
  type Money,
  type Result,
} from '@kopru/core';
import { PAYTR_PROVIDER_ID } from '../errors.js';

/** Köprü para birimi → PayTR para birimi kodu (PayTR Türk lirası için `TL` kullanır). */
export const PAYTR_CURRENCIES: Readonly<Record<Currency, string>> = {
  TRY: 'TL',
  USD: 'USD',
  EUR: 'EUR',
};

/**
 * PayTR para birimi kodunu Köprü para birimine çevirir. Durum sorgu `TRY` de dönebildiği için
 * her iki yazım kabul edilir.
 *
 * @returns Desteklenmeyen kodda `undefined`
 */
export function fromPaytrCurrency(code: string): Currency | undefined {
  const normalized = code.trim().toUpperCase();
  if (normalized === 'TL' || normalized === 'TRY') return 'TRY';
  if (normalized === 'USD' || normalized === 'EUR') return normalized;
  return undefined;
}

function unexpected(message: string): ProviderError {
  return new ProviderError({
    code: 'PROVIDER_UNEXPECTED_RESPONSE',
    message,
    provider: PAYTR_PROVIDER_ID,
  });
}

/**
 * PayTR'nin ondalık tutarını (`"10.50"`, `"10,8"`, `150`) kuruş cinsinden `Money`'ye çevirir.
 * Durum sorgu virgül, diğer servisler nokta ayracı kullanır. Hem nokta hem virgül içeren
 * (binlik ayraçlı) değerler belirsiz olduğu için reddedilir. Kayan nokta aritmetiği yapılmaz.
 *
 * @returns Geçersiz tutar veya para biriminde `PROVIDER_UNEXPECTED_RESPONSE`
 */
export function fromPaytrDecimal(
  amount: string,
  currencyCode: string,
): Result<Money, ProviderError> {
  const currency = fromPaytrCurrency(currencyCode);
  const text = amount.trim();
  const money =
    currency === undefined || (text.includes('.') && text.includes(','))
      ? undefined
      : fromDecimalString(text.replace(',', '.'), currency);
  if (money?.ok === true) return ok(money.value);
  return err(
    unexpected(`PayTR returned an unsupported amount or currency: ${amount} ${currencyCode}`),
  );
}

/**
 * Bildirimdeki 100 ile çarpılmış tutarı (`"3456"` = 34,56) `Money`'ye çevirir.
 *
 * @returns Tam sayı olmayan değerde veya desteklenmeyen para biriminde `undefined`
 */
export function fromPaytrMinorUnits(amount: string, currencyCode: string): Money | undefined {
  const currency = fromPaytrCurrency(currencyCode);
  if (currency === undefined || !/^\d+$/.test(amount.trim())) return undefined;
  const value = Number(amount.trim());
  return Number.isSafeInteger(value) ? { value, currency } : undefined;
}
