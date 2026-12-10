import { describe, expect, it } from 'vitest';
import { fromPaytrCurrency, fromPaytrDecimal, fromPaytrMinorUnits } from '../src/mappers/amount.js';
import {
  applyPaytrRate,
  isInstallmentEligible,
  parsePaytrRate,
  toInstallmentQueryResult,
} from '../src/mappers/installments.js';
import { toPaytrRefundPlan } from '../src/mappers/refund.js';
import { toChargeResult } from '../src/mappers/three-ds.js';
import type { PaytrStatusResponse } from '../src/schemas/response.js';

const now = new Date('2026-12-10T09:00:00Z');

describe('amount mappers', () => {
  it('maps PayTR currency codes', () => {
    expect(fromPaytrCurrency('TL')).toBe('TRY');
    expect(fromPaytrCurrency('try')).toBe('TRY');
    expect(fromPaytrCurrency('EUR')).toBe('EUR');
    expect(fromPaytrCurrency('GBP')).toBeUndefined();
  });

  it.each([
    ['10.50', 1050],
    ['10,8', 1080],
    ['150', 15_000],
  ])('parses decimal %s', (input, value) => {
    expect(fromPaytrDecimal(input, 'TL')).toEqual({ ok: true, value: { value, currency: 'TRY' } });
  });

  it.each([['1.500,35'], ['abc'], ['10.555']])('rejects %s', (input) => {
    const result = fromPaytrDecimal(input, 'TL');
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.error.code).toBe('PROVIDER_UNEXPECTED_RESPONSE');
  });

  it('parses minor units only for integer amounts in supported currencies', () => {
    expect(fromPaytrMinorUnits('3456', 'TL')).toEqual({ value: 3456, currency: 'TRY' });
    expect(fromPaytrMinorUnits('34.56', 'TL')).toBeUndefined();
    expect(fromPaytrMinorUnits('3456', 'RUB')).toBeUndefined();
  });
});

describe('installment rate math', () => {
  it('parses rates without floating point arithmetic', () => {
    expect(parsePaytrRate('2.75')).toBe(27_500);
    expect(parsePaytrRate('2,5')).toBe(25_000);
    expect(parsePaytrRate('0')).toBe(0);
    expect(parsePaytrRate('4.12345')).toBe(41_234);
    expect(parsePaytrRate('-1')).toBeUndefined();
    expect(parsePaytrRate('abc')).toBeUndefined();
  });

  it('applies a rate as amount + round(amount × rate / 100)', () => {
    expect(applyPaytrRate(10_000, 27_500)).toBe(10_275);
    expect(applyPaytrRate(999, 15_000)).toBe(1014);
    expect(applyPaytrRate(10_000, 0)).toBe(10_000);
  });

  it('treats debit and programless cards as not eligible', () => {
    expect(isInstallmentEligible({ status: 'success', brand: 'world', cardType: 'credit' })).toBe(
      true,
    );
    expect(isInstallmentEligible({ status: 'success', brand: 'none', cardType: 'credit' })).toBe(
      false,
    );
    expect(isInstallmentEligible({ status: 'success', brand: 'bonus', cardType: 'debit' })).toBe(
      false,
    );
    expect(isInstallmentEligible({ status: 'success' })).toBe(false);
  });

  it('skips unknown keys, invalid rates and counts above the limit', () => {
    const result = toInstallmentQueryResult(
      { bin: '43550843', amount: { value: 1000, currency: 'TRY' } },
      {
        status: 'success',
        brand: 'World',
        cardType: 'credit',
        schema: 'DINERS',
        businessCard: 'n',
      },
      {
        status: 'success',
        max_inst_non_bus: '4',
        oranlar: {
          world: { taksit_2: '1.5', taksit_3: 'x', taksit_6: '5', extra: '1', taksit_1: '9' },
        },
      },
    );
    expect(result.cardScheme).toBe('other');
    expect(result.cardFamily).toBe('world');
    expect(result.options.map((o) => o.installments)).toEqual([1, 2]);
  });
});

const status = (overrides: Partial<PaytrStatusResponse> = {}): PaytrStatusResponse => ({
  status: 'success',
  payment_amount: '10,5',
  currency: 'TL',
  ...overrides,
});

describe('toChargeResult', () => {
  it('falls back to the current time and single payment', () => {
    const result = toChargeResult(status({ taksit: '0', payment_date: 'bozuk' }), 'ORDER1', now);
    expect(result).toEqual({
      ok: true,
      value: {
        transactionId: 'ORDER1',
        orderId: 'ORDER1',
        amount: { value: 1050, currency: 'TRY' },
        installments: 1,
        createdAt: '2026-12-10T12:00:00+03:00',
      },
    });
  });

  it('reads the Istanbul payment date and masked card', () => {
    const result = toChargeResult(
      status({ payment_date: '2026-12-10 14:30:00', masked_pan: '540667******5403', taksit: '6' }),
      'ORDER1',
      now,
    );
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.value.createdAt).toBe('2026-12-10T14:30:00+03:00');
    expect(result.value.cardBin).toBe('540667');
    expect(result.value.cardLastFour).toBe('5403');
    expect(result.value.installments).toBe(6);
  });

  it('fails on an unsupported currency', () => {
    const result = toChargeResult(status({ currency: 'GBP' }), 'ORDER1', now);
    expect(result.ok).toBe(false);
  });
});

describe('toPaytrRefundPlan', () => {
  it('subtracts earlier refunds from the payment amount', () => {
    const plan = toPaytrRefundPlan(
      status({ returns: [{ return_amount: '2,5' }, { return_amount: '3' }] }),
      undefined,
    );
    expect(plan).toEqual({
      ok: true,
      value: { returnAmount: '5.00', amount: { value: 500, currency: 'TRY' } },
    });
  });

  it('fails on malformed refund entries', () => {
    const plan = toPaytrRefundPlan(status({ returns: [{ return_amount: 'x' }] }), undefined);
    expect(plan.ok).toBe(false);
  });
});
