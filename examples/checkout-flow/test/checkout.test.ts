import type { ChargeResult } from '@kopru/core';
import {
  ARAS_MOCK_PASSWORD,
  IYZICO_MOCK_SECRET_KEY,
  IYZICO_MOCK_THREEDS_MD0_CARD,
  PAYTR_MOCK_MERCHANT_KEY,
  PAYTR_MOCK_MERCHANT_SALT,
  YURTICI_MOCK_PASSWORD,
  startMockServer,
  type RunningMockServer,
} from '@kopru/mock-server';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { matchesOrder, runCheckout, type CheckoutInput } from '../src/checkout.ts';
import { createClients, type ProviderSelection } from '../src/clients.ts';
import { createOrder, SAMPLE_BUYER } from '../src/order.ts';
import { CARGO_CHOICES, PAYMENT_CHOICES, isChoice } from '../src/providers.ts';

const input = ({ payment, cargo }: ProviderSelection): CheckoutInput => ({
  orderId: 'KPRTEST1',
  declinedCard: PAYMENT_CHOICES[payment].declinedCard,
  card: PAYMENT_CHOICES[payment].card,
  shippedReferenceId: CARGO_CHOICES[cargo].shippedReferenceId,
});

let server: RunningMockServer;

beforeEach(async () => {
  server = await startMockServer();
});
afterEach(() => server.stop());

describe.each([
  // PayTR bankanın ret nedenini yalnızca bildirimde verir; durum sorgu genel hata döner.
  { payment: 'iyzico', cargo: 'yurtici', declineCode: 'PAYMENT_INSUFFICIENT_FUNDS' },
  { payment: 'iyzico', cargo: 'aras', declineCode: 'PAYMENT_INSUFFICIENT_FUNDS' },
  { payment: 'paytr', cargo: 'yurtici', declineCode: 'PAYMENT_THREEDS_FAILED' },
  { payment: 'paytr', cargo: 'aras', declineCode: 'PAYMENT_THREEDS_FAILED' },
] as const)('checkout flow ($payment + $cargo)', ({ payment, cargo, declineCode }) => {
  const selection = { payment, cargo };

  it('pays with 3DS, ships, tracks, cancels and refunds end to end', async () => {
    const result = await runCheckout(
      createClients(server.url, selection),
      input(selection),
      () => undefined,
    );

    expect(result.ok, result.ok ? '' : result.error.message).toBe(true);
    if (!result.ok) return;
    const { order, payment: paid, shipment, history, refund } = result.value;
    expect(order).toMatchObject({ status: 'refunded', transactionId: paid.transactionId });
    expect(result.value.declineCode).toBe(declineCode);
    expect(paid).toMatchObject({ orderId: 'KPRTEST1', amount: order.amount });
    expect(shipment).toMatchObject({ referenceId: 'KPRTEST1', status: 'created' });
    expect(history.status).toBe('delivered');
    expect(history.events.map((event) => event.status)).toEqual([
      'picked_up',
      'in_transit',
      'in_transit',
      'out_for_delivery',
      'delivered',
    ]);
    expect(refund.amount).toEqual(order.amount);
    // Yalnızca seçilen sağlayıcılar çağrılmıştır.
    expect(new Set(server.requests.list().map((request) => request.plugin))).toEqual(
      new Set([payment, cargo]),
    );
  });

  it('never exposes sensitive data in logs, HTTP hooks or the request log', async () => {
    const output: string[] = [];
    const record = (entry: unknown) => {
      output.push(typeof entry === 'string' ? entry : JSON.stringify(entry));
    };
    const clients = createClients(server.url, selection, {
      hooks: { onRequest: record, onResponse: record },
    });

    const result = await runCheckout(clients, input(selection), record);
    expect(result.ok).toBe(true);
    server.requests.list().forEach(record);

    const log = output.join('\n');
    // Boş bir kayıt üzerinde yanlışlıkla geçmediğinden emin ol.
    expect(log).toContain(`/${payment}/`);
    expect(log).toContain(`/${cargo}/`);
    for (const secret of [
      PAYMENT_CHOICES[payment].card.number,
      PAYMENT_CHOICES[payment].declinedCard.number,
      SAMPLE_BUYER.identityNumber,
      IYZICO_MOCK_SECRET_KEY,
      PAYTR_MOCK_MERCHANT_KEY,
      PAYTR_MOCK_MERCHANT_SALT,
      YURTICI_MOCK_PASSWORD,
      ARAS_MOCK_PASSWORD,
    ]) {
      expect(log).not.toContain(secret);
    }
    expect(log).not.toMatch(/cvc[^,}]*987/i);
    expect(log).not.toMatch(/cvv=987/i);
    expect(log).not.toMatch(/IYZWSv2 [A-Za-z0-9+/=]{20,}/);
  });
});

describe('failed 3DS verification', () => {
  it('stops without shipping', async () => {
    const selection = { payment: 'iyzico', cargo: 'yurtici' } as const;
    const base = input(selection);
    const result = await runCheckout(
      createClients(server.url, selection),
      { ...base, card: { ...base.card, number: IYZICO_MOCK_THREEDS_MD0_CARD } },
      () => undefined,
    );

    expect(!result.ok && result.error.code).toBe('PAYMENT_THREEDS_FAILED');
    expect(server.requests.list({ plugin: 'yurtici' })).toHaveLength(0);
  });
});

describe('isChoice', () => {
  it('accepts only the listed providers', () => {
    expect(isChoice(PAYMENT_CHOICES, 'paytr')).toBe(true);
    expect(isChoice(PAYMENT_CHOICES, 'toString')).toBe(false);
    expect(isChoice(CARGO_CHOICES, 'paytr')).toBe(false);
  });
});

describe('matchesOrder', () => {
  const order = createOrder('KPR-TEST-2');
  const payment: ChargeResult = {
    transactionId: '1',
    orderId: order.id,
    amount: order.amount,
    installments: 1,
    createdAt: '2026-11-25T12:00:00+03:00',
  };

  it('accepts only the same order and amount', () => {
    expect(matchesOrder(order, payment)).toBe(true);
    expect(matchesOrder(order, { ...payment, orderId: 'ANOTHER' })).toBe(false);
    expect(matchesOrder(order, { ...payment, amount: { value: 1, currency: 'TRY' } })).toBe(false);
    expect(matchesOrder(order, { ...payment, amount: { ...order.amount, currency: 'USD' } })).toBe(
      false,
    );
  });
});
