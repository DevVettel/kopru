import {
  ConfigurationError,
  fromDecimalString,
  hmac,
  safeEqual,
  toDecimalString,
} from '@kopru/core';
import type { Context } from 'hono';
import { z } from 'zod';
import { defineMockPlugin, type MockPlugin } from '../../plugin.js';
import { escapeHtml, renderAutoPostPage } from '../../three-ds.js';
import {
  PAYTR_MOCK_BINS,
  PAYTR_MOCK_FAILURE_CARDS,
  PAYTR_MOCK_INSTALLMENT_FAILURE,
  PAYTR_MOCK_INSTALLMENT_RATES,
  PAYTR_MOCK_MAX_INSTALLMENTS_NON_BUSINESS,
  PAYTR_MOCK_MERCHANT_ID,
  PAYTR_MOCK_MERCHANT_KEY,
  PAYTR_MOCK_MERCHANT_SALT,
  PAYTR_MOCK_SUCCESS_CARD,
  PAYTR_MOCK_TIMEOUT_BIN,
  PAYTR_MOCK_TIMEOUT_DELAY_MS,
  type PaytrMockFailure,
} from './cards.js';
import { createPaytrMockNotification } from './notifications.js';

export * from './cards.js';
export * from './notifications.js';

/** Mock'ta banka 3DS doğrulamasının sonucunu PayTR'ye ileten (tarayıcı POST'u) yol. */
export const PAYTR_MOCK_THREEDS_PATH = '/mock-bank/3ds';

const BASE_PATH = '/paytr';

/** `createPaytrMockPlugin` seçenekleri. */
export const PaytrMockPluginOptionsSchema = z.object({
  /**
   * Ödeme sonuçlandığında imzalı bildirimin POST edileceği adres (PayTR panelindeki
   * "Bildirim URL"inin karşılığı). Verilmezse bildirim gönderilmez.
   */
  notificationUrl: z.url({ protocol: /^https?$/ }).optional(),
});

/** `createPaytrMockPlugin` seçenekleri. */
export type PaytrMockPluginOptions = z.input<typeof PaytrMockPluginOptionsSchema> & {
  /** Bildirim gönderiminde kullanılacak `fetch` (testler için). Varsayılan: global `fetch`. */
  fetch?: typeof fetch;
};

const PaymentFormSchema = z.object({
  merchant_id: z.string(),
  user_ip: z.string().min(1),
  merchant_oid: z.string().regex(/^[A-Za-z0-9]{1,64}$/),
  email: z.string().min(1),
  payment_amount: z.string().min(1),
  payment_type: z.literal('card'),
  installment_count: z.string().regex(/^(0|[2-9]|1[0-2])$/),
  currency: z.enum(['TL', 'USD', 'EUR']).default('TL'),
  test_mode: z.string().default('0'),
  non_3d: z.enum(['0', '1']),
  paytr_token: z.string().min(1),
  merchant_ok_url: z.url(),
  merchant_fail_url: z.url(),
  user_name: z.string().min(1),
  user_address: z.string().min(1),
  user_phone: z.string().min(1),
  user_basket: z.string().min(1),
  cc_owner: z.string().min(1),
  card_number: z.string().regex(/^\d{12,19}$/),
  expiry_month: z.string().min(1),
  expiry_year: z.string().min(1),
  cvv: z.string().regex(/^\d{3,4}$/),
  card_type: z.string().optional(),
});

const OrderFormSchema = z.object({
  merchant_id: z.string(),
  merchant_oid: z.string().min(1),
  paytr_token: z.string(),
});
const RefundFormSchema = OrderFormSchema.extend({
  return_amount: z.string().min(1),
  reference_no: z.string().optional(),
});
const BinFormSchema = z.object({
  merchant_id: z.string(),
  bin_number: z.string().regex(/^(\d{6}|\d{8})$/),
  paytr_token: z.string(),
});
const RatesFormSchema = z.object({
  merchant_id: z.string(),
  request_id: z.string().min(1).max(32),
  paytr_token: z.string(),
});

/** Mock'un bellekte tuttuğu ödeme kaydı. */
interface MockPayment {
  merchantOid: string;
  /** Sipariş tutarı (kuruş). */
  amount: number;
  /** Vade farkı dahil tahsil edilen tutar (kuruş). */
  total: number;
  currency: string;
  installmentCount: number;
  cardNumber: string;
  okUrl: string;
  failUrl: string;
  status: 'pending-3ds' | 'paid' | 'failed';
  paidAt: Date | undefined;
  /** İade edilen tutarlar (kuruş). */
  returns: number[];
}

/** PayTR token'ını mock bilgileriyle hesaplar (sağlayıcı paketinden bağımsız). */
function token(message: string): string {
  return hmac('sha256', PAYTR_MOCK_MERCHANT_KEY, `${message}${PAYTR_MOCK_MERCHANT_SALT}`, 'base64');
}

function tokenMatches(merchantId: string, received: string, message: string): boolean {
  return merchantId === PAYTR_MOCK_MERCHANT_ID && safeEqual(received, token(message));
}

/** Ondalık tutarı kuruşa çevirir; kuruş hesabı para biriminden bağımsızdır. */
function toKurus(decimal: string): number | undefined {
  const parsed = fromDecimalString(decimal.replace(',', '.'), 'TRY');
  return parsed.ok ? parsed.value.value : undefined;
}

/** Durum sorgunun virgüllü biçimi (örn. `10,5`). */
function toCommaDecimal(kurus: number): string {
  return toDecimalString({ value: kurus, currency: 'TRY' }).replace('.', ',');
}

/** `YYYY-MM-DD hh:mm:ss`, İstanbul yerel saati. */
function istanbulLocal(date: Date): string {
  return new Intl.DateTimeFormat('sv-SE', {
    timeZone: 'Europe/Istanbul',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
  }).format(date);
}

function rateFor(brand: string, installmentCount: number): number {
  return PAYTR_MOCK_INSTALLMENT_RATES[brand]?.[`taksit_${String(installmentCount)}`] ?? 0;
}

function resolveFailure(payment: MockPayment): PaytrMockFailure | undefined {
  const failure = PAYTR_MOCK_FAILURE_CARDS.get(payment.cardNumber);
  if (failure !== undefined) return failure;
  if (payment.installmentCount === 0) return undefined;
  const bin = PAYTR_MOCK_BINS.get(payment.cardNumber.slice(0, 6));
  return bin === undefined || bin.brand === 'none' || bin.cardType === 'debit'
    ? PAYTR_MOCK_INSTALLMENT_FAILURE
    : undefined;
}

function errorPage(c: Context, message: string): Response {
  return c.html(`<!doctype html><p>PAYTR (Köprü Mock): ${escapeHtml(message)}</p>`, 400);
}

/**
 * PayTR Direkt API taklidi oluşturur: tarayıcıdan gelen ödeme formu (`/odeme`), banka 3DS
 * simülasyonu, durum sorgu, tam/kısmi iade, BIN sorgu ve taksit oranları; tüm token'lar
 * doğrulanır. `notificationUrl` verilirse ödeme sonuçlandığında imzalı bildirim POST edilir.
 *
 * @throws {ConfigurationError} Seçenekler geçersizse
 */
export function createPaytrMockPlugin(options: PaytrMockPluginOptions = {}): MockPlugin {
  const parsedOptions = PaytrMockPluginOptionsSchema.safeParse(options);
  if (!parsedOptions.success) {
    throw new ConfigurationError({ message: 'Invalid PayTR mock plugin options: notificationUrl' });
  }
  const { notificationUrl } = parsedOptions.data;
  const fetchImpl = options.fetch ?? globalThis.fetch;

  return defineMockPlugin({
    name: 'paytr',
    basePath: BASE_PATH,
    description:
      'PayTR Direkt API taklidi: tarayıcıdan ödeme formu ve 3DS simülasyonu, imzalı bildirim, durum sorgu, tam/kısmi iade, BIN sorgu ve taksit oranları (token doğrulamalı). İmzalı bildirimler createPaytrMockNotification ile de üretilebilir.',
    scenarios: [
      {
        id: 'three-ds-success',
        description:
          'Ödeme formu 3DS sayfası döner; doğrulama sonrası ödeme başarılı olur, tarayıcı merchant_ok_url adresine yönlendirilir.',
        trigger: `POST /odeme, card_number=${PAYTR_MOCK_SUCCESS_CARD}`,
      },
      ...[...PAYTR_MOCK_FAILURE_CARDS].map(([card, failure]) => ({
        id: `three-ds-failed-reason-${failure.failedReasonCode}`,
        description: `Ödeme failed_reason_code=${failure.failedReasonCode} ile başarısız olur; tarayıcı fail_message ile merchant_fail_url adresine POST edilir.`,
        trigger: `card_number=${card}`,
      })),
      {
        id: 'installment-not-available',
        description:
          'Taksitli ödemede kart taksite uygun değilse (banka kartı veya programsız kart) failed_reason_code=8.',
        trigger: 'installment_count > 0, Troy banka kartı',
      },
      {
        id: 'status-query',
        description:
          'Durum sorgu başarılı ödemede tutar (virgüllü), tarih, maskeli kart ve iadeleri döner; aksi halde err_no=004.',
        trigger: 'POST /odeme/durum-sorgu',
      },
      {
        id: 'refund-partial',
        description:
          'Tutar bazlı iade; toplam iade sipariş tutarına ulaşana kadar tekrarlanabilir. Aşan tutar err_no=009.',
        trigger: 'POST /odeme/iade',
      },
      {
        id: 'bin-known',
        description:
          'Bilinen BIN için kart bilgisi (PAYTR_MOCK_BINS); bilinmeyen BIN status=failed.',
        trigger: `POST /odeme/api/bin-detail, bin_number=${PAYTR_MOCK_SUCCESS_CARD.slice(0, 8)}`,
      },
      {
        id: 'installment-rates',
        description: `Kart programı başına taksit_N oranları ((N − 1) × %1,25); max_inst_non_bus=${String(PAYTR_MOCK_MAX_INSTALLMENTS_NON_BUSINESS)}.`,
        trigger: 'POST /odeme/taksit-oranlari',
      },
      {
        id: 'timeout',
        description: `BIN sorgusu ${String(PAYTR_MOCK_TIMEOUT_DELAY_MS)} ms gecikir; istemci zaman aşımı testleri için.`,
        trigger: `bin_number=${PAYTR_MOCK_TIMEOUT_BIN}`,
      },
      {
        id: 'invalid-token',
        description:
          'paytr_token veya mağaza numarası hatalıysa: durum sorgu err_no=003, iade err_no=004, diğerleri status=error.',
        trigger: 'paytr_token hatalı',
      },
    ],
    register: (app, context) => {
      const payments = new Map<string, MockPayment>();

      async function readForm<S extends z.ZodType>(
        c: Context,
        schema: S,
      ): Promise<z.output<S> | undefined> {
        const form = Object.fromEntries(new URLSearchParams(await c.req.text()));
        const parsed = schema.safeParse(form);
        return parsed.success ? parsed.data : undefined;
      }

      async function notify(payment: MockPayment, failure: PaytrMockFailure | undefined) {
        if (notificationUrl === undefined) return;
        const notification = createPaytrMockNotification({
          merchantOid: payment.merchantOid,
          status: failure === undefined ? 'success' : 'failed',
          totalAmount: payment.total,
          paymentAmount: payment.amount,
          currency: payment.currency,
          installmentCount: payment.installmentCount,
          merchantKey: PAYTR_MOCK_MERCHANT_KEY,
          merchantSalt: PAYTR_MOCK_MERCHANT_SALT,
          ...(failure === undefined
            ? {}
            : {
                failedReasonCode: failure.failedReasonCode,
                failedReasonMsg: failure.failedReasonMsg,
              }),
        });
        try {
          await fetchImpl(notificationUrl, {
            method: 'POST',
            headers: notification.headers,
            body: notification.body,
          });
        } catch {
          // Gerçek PayTR bildirimi daha sonra tekrarlar; mock tek deneme yapar.
        }
      }

      app.post('/odeme', async (c) => {
        const form = await readForm(c, PaymentFormSchema);
        if (form === undefined)
          return errorPage(c, 'Zorunlu alan degeri gecersiz veya gonderilmedi');
        const message = [
          form.merchant_id,
          form.user_ip,
          form.merchant_oid,
          form.email,
          form.payment_amount,
          form.payment_type,
          form.installment_count,
          form.currency,
          form.test_mode,
          form.non_3d,
        ].join('');
        if (!tokenMatches(form.merchant_id, form.paytr_token, message)) {
          return errorPage(c, 'paytr_token gecersiz');
        }
        if (form.non_3d === '1') return errorPage(c, 'Non3D islem yetkiniz bulunmamaktadir');
        const amount = toKurus(form.payment_amount);
        if (amount === undefined || amount === 0) return errorPage(c, 'payment_amount gecersiz');
        if (payments.get(form.merchant_oid)?.status === 'paid') {
          return errorPage(c, 'Bu siparis numarasi ile daha once odeme yapilmis');
        }

        const installmentCount = Number(form.installment_count);
        const brand = form.card_type ?? '';
        const total =
          installmentCount === 0
            ? amount
            : amount + Math.round((amount * rateFor(brand, installmentCount)) / 100);
        payments.set(form.merchant_oid, {
          merchantOid: form.merchant_oid,
          amount,
          total,
          currency: form.currency,
          installmentCount,
          cardNumber: form.card_number,
          okUrl: form.merchant_ok_url,
          failUrl: form.merchant_fail_url,
          status: 'pending-3ds',
          paidAt: undefined,
          returns: [],
        });
        return c.html(
          renderAutoPostPage({
            action: `${context.baseUrl()}${BASE_PATH}${PAYTR_MOCK_THREEDS_PATH}`,
            title: 'PayTR 3D Secure (Köprü Mock)',
            fields: { merchant_oid: form.merchant_oid },
          }),
        );
      });

      app.post(PAYTR_MOCK_THREEDS_PATH, async (c) => {
        const form = await readForm(c, z.object({ merchant_oid: z.string() }));
        const payment = form === undefined ? undefined : payments.get(form.merchant_oid);
        if (payment?.status !== 'pending-3ds') return errorPage(c, 'Islem bulunamadi');

        const failure = resolveFailure(payment);
        payment.status = failure === undefined ? 'paid' : 'failed';
        payment.paidAt = failure === undefined ? new Date() : undefined;
        await notify(payment, failure);

        if (failure === undefined) return c.redirect(payment.okUrl, 302);
        return c.html(
          renderAutoPostPage({
            action: payment.failUrl,
            title: 'PayTR (Köprü Mock)',
            fields: { fail_message: failure.failedReasonMsg },
          }),
        );
      });

      app.post('/odeme/durum-sorgu', async (c) => {
        const form = await readForm(c, OrderFormSchema);
        if (form === undefined) {
          return c.json({ status: 'error', err_no: '001', err_msg: 'Gecersiz istek' });
        }
        if (
          !tokenMatches(
            form.merchant_id,
            form.paytr_token,
            `${form.merchant_id}${form.merchant_oid}`,
          )
        ) {
          return c.json({ status: 'error', err_no: '003', err_msg: 'paytr_token gecersiz' });
        }
        const payment = payments.get(form.merchant_oid);
        if (payment?.status !== 'paid' || payment.paidAt === undefined) {
          return c.json({
            status: 'error',
            err_no: '004',
            err_msg: 'merchant_oid ile basarili odeme bulunamadi',
          });
        }
        return c.json({
          status: 'success',
          payment_amount: toCommaDecimal(payment.amount),
          payment_total: toCommaDecimal(payment.total),
          payment_date: istanbulLocal(payment.paidAt),
          currency: payment.currency,
          taksit: String(payment.installmentCount),
          kart_marka:
            PAYTR_MOCK_BINS.get(payment.cardNumber.slice(0, 6))?.brand.toUpperCase() ?? '',
          masked_pan: `${payment.cardNumber.slice(0, 6)}****${payment.cardNumber.slice(-4)}`,
          odeme_tipi: 'KART',
          test_mode: '1',
          returns: payment.returns.map((kurus, index) => ({
            return_amount: toCommaDecimal(kurus),
            return_date: istanbulLocal(payment.paidAt ?? new Date()),
            return_type: 'iade',
            reference_no: `mock-${String(index + 1)}`,
          })),
        });
      });

      app.post('/odeme/iade', async (c) => {
        const form = await readForm(c, RefundFormSchema);
        if (form === undefined) {
          return c.json({ status: 'error', err_no: '001', err_msg: 'Gecersiz istek' });
        }
        const message = `${form.merchant_id}${form.merchant_oid}${form.return_amount}`;
        if (!tokenMatches(form.merchant_id, form.paytr_token, message)) {
          return c.json({ status: 'error', err_no: '004', err_msg: 'paytr_token gecersiz' });
        }
        const payment = payments.get(form.merchant_oid);
        if (payment?.status !== 'paid') {
          return c.json({
            status: 'error',
            err_no: '005',
            err_msg: 'merchant_oid ile basarili odeme bulunamadi',
          });
        }
        const requested = toKurus(form.return_amount);
        if (requested === undefined || requested === 0) {
          return c.json({ status: 'error', err_no: '003', err_msg: 'return_amount gecersiz' });
        }
        const refunded = payment.returns.reduce((sum, value) => sum + value, 0);
        if (refunded + requested > payment.amount) {
          return c.json({
            status: 'error',
            err_no: '009',
            err_msg: 'Toplam iade tutari odeme tutarindan fazla olamaz',
          });
        }
        payment.returns.push(requested);
        return c.json({
          status: 'success',
          is_test: 1,
          merchant_oid: payment.merchantOid,
          return_amount: form.return_amount,
          ...(form.reference_no === undefined ? {} : { reference_no: form.reference_no }),
        });
      });

      app.post('/odeme/api/bin-detail', async (c) => {
        const form = await readForm(c, BinFormSchema);
        if (form === undefined) {
          return c.json({ status: 'error', err_msg: 'Zorunlu alan degeri gecersiz' });
        }
        if (
          !tokenMatches(form.merchant_id, form.paytr_token, `${form.bin_number}${form.merchant_id}`)
        ) {
          return c.json({ status: 'error', err_msg: 'paytr_token gecersiz' });
        }
        if (form.bin_number === PAYTR_MOCK_TIMEOUT_BIN) {
          await new Promise((resolve) => setTimeout(resolve, PAYTR_MOCK_TIMEOUT_DELAY_MS));
        }
        const bin = PAYTR_MOCK_BINS.get(form.bin_number.slice(0, 6));
        if (bin === undefined) return c.json({ status: 'failed' });
        return c.json({
          status: 'success',
          cardType: bin.cardType,
          businessCard: bin.businessCard,
          bank: bin.bank,
          brand: bin.brand,
          schema: bin.schema,
          bankCode: bin.bankCode,
          allow_non3d: bin.allowNon3d,
        });
      });

      app.post('/odeme/taksit-oranlari', async (c) => {
        const form = await readForm(c, RatesFormSchema);
        if (form === undefined) {
          return c.json({ status: 'error', err_msg: 'Zorunlu alan degeri gecersiz' });
        }
        if (
          !tokenMatches(form.merchant_id, form.paytr_token, `${form.merchant_id}${form.request_id}`)
        ) {
          return c.json({ status: 'error', err_msg: 'paytr_token gecersiz' });
        }
        return c.json({
          status: 'success',
          request_id: form.request_id,
          max_inst_non_bus: String(PAYTR_MOCK_MAX_INSTALLMENTS_NON_BUSINESS),
          oranlar: PAYTR_MOCK_INSTALLMENT_RATES,
        });
      });
    },
  });
}

/** Bildirim göndermeyen varsayılan PayTR mock eklentisi. */
export const paytrPlugin = createPaytrMockPlugin();
