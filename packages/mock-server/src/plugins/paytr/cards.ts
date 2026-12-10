/**
 * PayTR mock senaryolarını tetikleyen deterministik kartlar, BIN'ler ve oranlar. Başarılı
 * kartlar PayTR'nin resmi Direkt API test kartlarıyla aynıdır; hata kartları Köprü'ye özgüdür.
 */

/** Mock PayTR mağaza numarası. */
export const PAYTR_MOCK_MERCHANT_ID = '100001';

/** Mock PayTR mağaza parolası (`merchant_key`). */
export const PAYTR_MOCK_MERCHANT_KEY = 'kopru-mock-merchant-key';

/** Mock PayTR mağaza gizli anahtarı (`merchant_salt`). */
export const PAYTR_MOCK_MERCHANT_SALT = 'kopru-mock-merchant-salt';

/** Başarılı ödeme (PayTR test kartı; World kredi kartı, bireysel). */
export const PAYTR_MOCK_SUCCESS_CARD = '4355084355084358';

/** Başarılı ödeme (PayTR test kartı; Bonus kredi kartı, ticari). */
export const PAYTR_MOCK_COMMERCIAL_CARD = '5406675406675403';

/** Başarılı tek çekim ödeme (PayTR test kartı; Troy banka kartı, taksit yapılamaz). */
export const PAYTR_MOCK_DEBIT_CARD = '9792030394440796';

/** Köprü'ye özgü: BIN sorgusu yanıtı {@link PAYTR_MOCK_TIMEOUT_DELAY_MS} kadar gecikir. */
export const PAYTR_MOCK_TIMEOUT_BIN = '40000000';

/** Zaman aşımı senaryosunda yanıtın geciktirildiği süre (ms). */
export const PAYTR_MOCK_TIMEOUT_DELAY_MS = 10_000;

/** Başarısız ödemenin bildirimde dönen nedeni. */
export interface PaytrMockFailure {
  readonly failedReasonCode: string;
  readonly failedReasonMsg: string;
}

/** Kart numarası → başarısızlık nedeni. 3DS adımından sonra bildirimde döner. */
export const PAYTR_MOCK_FAILURE_CARDS: ReadonlyMap<string, PaytrMockFailure> = new Map([
  ['4111110000000013', { failedReasonCode: '0', failedReasonMsg: 'Yetersiz bakiye' }],
  [
    '4111110000000021',
    {
      failedReasonCode: '2',
      failedReasonMsg: 'Kimlik Doğrulama başarısız. Lütfen tekrar deneyin.',
    },
  ],
  [
    '4111110000000039',
    {
      failedReasonCode: '11',
      failedReasonMsg: 'Güvenlik uyarısı. İşlem onaylanmadı.',
    },
  ],
]);

/** Taksitli ödemede kart taksite uygun değilse dönen neden. */
export const PAYTR_MOCK_INSTALLMENT_FAILURE: PaytrMockFailure = {
  failedReasonCode: '8',
  failedReasonMsg: 'Bu karta taksit yapılamamaktadır.',
};

/** Mock BIN sorgusunun döndüğü kart bilgisi. */
export interface PaytrMockBin {
  readonly cardType: 'credit' | 'debit';
  readonly businessCard: 'y' | 'n';
  readonly bank: string;
  readonly brand: string;
  readonly schema: string;
  readonly bankCode: number;
  readonly allowNon3d: 'Y' | 'N';
}

/** İlk 6 hane → kart bilgisi. Listede olmayan BIN için `status: "failed"` döner. */
export const PAYTR_MOCK_BINS: ReadonlyMap<string, PaytrMockBin> = new Map([
  [
    '435508',
    {
      cardType: 'credit',
      businessCard: 'n',
      bank: 'Mock Bank A',
      brand: 'world',
      schema: 'VISA',
      bankCode: 67,
      allowNon3d: 'N',
    },
  ],
  [
    '540667',
    {
      cardType: 'credit',
      businessCard: 'y',
      bank: 'Mock Bank B',
      brand: 'bonus',
      schema: 'MASTERCARD',
      bankCode: 62,
      allowNon3d: 'N',
    },
  ],
  [
    '979203',
    {
      cardType: 'debit',
      businessCard: 'n',
      bank: 'Mock Bank C',
      brand: 'none',
      schema: 'TROY',
      bankCode: 10,
      allowNon3d: 'N',
    },
  ],
  [
    '411111',
    {
      cardType: 'credit',
      businessCard: 'n',
      bank: 'Mock Bank D',
      brand: 'axess',
      schema: 'VISA',
      bankCode: 46,
      allowNon3d: 'N',
    },
  ],
]);

/** Ticari olmayan kartlarda izin verilen en fazla taksit (`max_inst_non_bus`). */
export const PAYTR_MOCK_MAX_INSTALLMENTS_NON_BUSINESS = 9;

function rateTable(): Record<string, number> {
  const table: Record<string, number> = {};
  // Deterministik oranlar: N taksit için (N − 1) × %1,25.
  for (let count = 2; count <= 12; count++) table[`taksit_${String(count)}`] = (count - 1) * 1.25;
  return table;
}

/** Kart programı → `taksit_N` → yüzde oran. */
export const PAYTR_MOCK_INSTALLMENT_RATES: Readonly<Record<string, Record<string, number>>> = {
  world: rateTable(),
  bonus: rateTable(),
  axess: rateTable(),
  maximum: rateTable(),
};
