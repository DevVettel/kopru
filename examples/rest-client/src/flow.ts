import {
  ok,
  toDecimalString,
  type Address,
  type ChargeRequestInput,
  type Money,
  type Result,
} from '@kopru/core';
import type { ApiError, RestClient } from './client.ts';

/** Akışın adımlarını kullanıcıya bildiren fonksiyon. */
export type Logger = (message: string) => void;

/** iyzico'nun başarılı ödeme test kartı. */
const TEST_CARD = '5528790000000008';

/** Örnek adres (sentetik). */
const ADDRESS: Address = {
  cityCode: '06',
  district: 'Çankaya',
  addressLine: 'Örnek Caddesi No: 1',
};

/** Tahsilat isteği. Bütün bilgiler sentetiktir; TCKN yalnızca algoritmik olarak geçerlidir. */
function chargeBody(orderId: string, amount: Money): ChargeRequestInput {
  return {
    orderId,
    amount,
    card: { holderName: 'Ada Yilmaz', number: TEST_CARD, expiry: '12/30', cvc: '123' },
    buyer: {
      id: 'CUSTOMER-1',
      firstName: 'Ada',
      lastName: 'Yılmaz',
      email: 'ada@example.com',
      phone: '+905320000000',
      identityNumber: '10000000146',
      ip: '127.0.0.1',
      address: ADDRESS,
    },
  };
}

const price = (amount: Money): string => `${toDecimalString(amount)} ${amount.currency}`;

/**
 * REST API üzerinden uçtan uca akış: taksit sorgusu → tahsilat → aynı anahtarla tekrar →
 * gönderi → takip → iptal → iade. İlk hatada durur ve hatayı döner.
 *
 * @param orderId - Sipariş numarası; idempotency anahtarları da bundan türetilir
 */
export async function runFlow(
  api: RestClient,
  orderId: string,
  log: Logger,
): Promise<Result<undefined, ApiError>> {
  const amount: Money = { value: 124_990, currency: 'TRY' };

  const installments = await api.queryInstallments({ bin: TEST_CARD.slice(0, 6), amount });
  if (!installments.ok) return installments;
  const counts = installments.value.data.options.map((option) => option.installments);
  log(`1. Taksit seçenekleri: ${counts.join(', ')}`);

  // Anahtar işlemden türetilir ve isteği göndermeden önce siparişle birlikte saklanır; böylece
  // uygulama yeniden başlasa bile tekrar deneme aynı anahtarla yapılır.
  const chargeKey = `${orderId}-charge`;
  const charge = await api.charge(chargeBody(orderId, amount), chargeKey);
  if (!charge.ok) return charge;
  const { transactionId } = charge.value.data;
  log(`2. Tahsil edildi: işlem ${transactionId}, ${price(charge.value.data.amount)}`);

  const repeated = await api.charge(chargeBody(orderId, amount), chargeKey);
  if (!repeated.ok) return repeated;
  log(
    `3. Aynı anahtarla tekrar: işlem ${repeated.value.data.transactionId}, ` +
      `kayıttan mı: ${repeated.value.replayed ? 'evet' : 'hayır'}`,
  );

  const shipment = await api.createShipment(
    {
      referenceId: orderId,
      recipient: { name: 'Ada Yılmaz', phone: '+905320000000', address: ADDRESS },
      desi: 2,
    },
    `${orderId}-shipment`,
  );
  if (!shipment.ok) return shipment;
  const tracking = await api.trackShipment(orderId);
  if (!tracking.ok) return tracking;
  log(
    `4. Gönderi oluşturuldu: ${tracking.value.data.referenceId}, durum ${tracking.value.data.status}`,
  );

  const cancelled = await api.cancelShipment(orderId, `${orderId}-shipment-cancel`);
  if (!cancelled.ok) return cancelled;
  log(`5. Gönderi iptal edildi: durum ${cancelled.value.data.status}`);

  const refund = await api.refund({ transactionId }, `${orderId}-refund`);
  if (!refund.ok) return refund;
  log(`6. İade edildi: ${price(refund.value.data.amount)}`);

  return ok(undefined);
}
