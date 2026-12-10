import { z } from 'zod';

/**
 * PayTR'nin ham JSON yanıtları ve bildirim formu. Yalnızca bu pakette kullanılır, dışarı
 * açılmaz. Belgelenmemiş alanlara karşı esnek olmak için nesneler `looseObject` ile tanımlanır.
 */

/** Sayı veya sayısal metin olarak gelebilen alanlar metne çevrilir. */
const NumericText = z.union([z.string(), z.number()]).transform(String);

/** Tüm JSON yanıtlarının ortak zarfı. */
export const PaytrEnvelopeSchema = z.looseObject({
  status: z.string(),
  err_no: NumericText.optional(),
  err_msg: z.string().optional(),
});

/** PayTR yanıt zarfı. */
export type PaytrEnvelope = z.infer<typeof PaytrEnvelopeSchema>;

/** Durum sorgu yanıtındaki iade kaydı. */
export const PaytrStatusReturnSchema = z.looseObject({
  return_amount: NumericText,
});

/** Durum sorgu (`/odeme/durum-sorgu`) başarılı yanıtı. */
export const PaytrStatusResponseSchema = z.looseObject({
  status: z.literal('success'),
  /** Sipariş tutarı; virgül veya nokta ayraçlı ondalık (örn. `"10,8"`). */
  payment_amount: NumericText,
  /** Müşteriden tahsil edilen toplam (vade farkı dahil). */
  payment_total: NumericText.optional(),
  /** `YYYY-MM-DD hh:mm:ss`, İstanbul yerel saati. */
  payment_date: z.string().optional(),
  currency: z.string(),
  /** Taksit sayısı; tek çekimde `0` veya `1`. */
  taksit: NumericText.optional(),
  kart_marka: z.string().optional(),
  masked_pan: z.string().optional(),
  returns: z.array(PaytrStatusReturnSchema).nullish(),
});

/** Durum sorgu yanıtı. */
export type PaytrStatusResponse = z.infer<typeof PaytrStatusResponseSchema>;

/** İade (`/odeme/iade`) başarılı yanıtı. */
export const PaytrRefundResponseSchema = z.looseObject({
  status: z.literal('success'),
  merchant_oid: z.string(),
  return_amount: NumericText,
  reference_no: z.string().optional(),
});

/** İade yanıtı. */
export type PaytrRefundResponse = z.infer<typeof PaytrRefundResponseSchema>;

/** BIN sorgu (`/odeme/api/bin-detail`) başarılı yanıtı. */
export const PaytrBinResponseSchema = z.looseObject({
  status: z.literal('success'),
  /** `credit` | `debit`. */
  cardType: z.string().optional(),
  /** `y` | `n`. */
  businessCard: z.string().optional(),
  bank: z.string().optional(),
  /** Kart programı (`world`, `bonus` …); programa dahil değilse `none`. */
  brand: z.string().optional(),
  /** `VISA` | `MASTERCARD` | `AMEX` | `TROY` | `OTHER`. */
  schema: z.string().optional(),
  bankCode: NumericText.optional(),
});

/** BIN sorgu yanıtı. */
export type PaytrBinResponse = z.infer<typeof PaytrBinResponseSchema>;

/** Kart programı başına taksit oranları (`taksit_2: 2.5` …). Değerler sayı veya metin olabilir. */
export const PaytrRateTableSchema = z.record(z.string(), NumericText);

/** Taksit oranları (`/odeme/taksit-oranlari`) başarılı yanıtı. */
export const PaytrInstallmentRatesResponseSchema = z.looseObject({
  status: z.literal('success'),
  request_id: NumericText.optional(),
  /** Ticari olmayan kartlarda izin verilen en fazla taksit sayısı. */
  max_inst_non_bus: NumericText.optional(),
  /** Kart programı → oran tablosu. */
  oranlar: z.record(z.string(), PaytrRateTableSchema),
});

/** Taksit oranları yanıtı. */
export type PaytrInstallmentRatesResponse = z.infer<typeof PaytrInstallmentRatesResponseSchema>;

/** Bildirim URL'ine gelen form alanları. */
export const PaytrNotificationSchema = z.looseObject({
  merchant_oid: z.string().min(1),
  status: z.string().min(1),
  total_amount: z.string(),
  hash: z.string(),
  failed_reason_code: z.string().optional(),
  failed_reason_msg: z.string().optional(),
  test_mode: z.string().optional(),
  payment_type: z.string().optional(),
  currency: z.string().optional(),
  payment_amount: z.string().optional(),
  installment_count: z.string().optional(),
});

/** Bildirim formu. */
export type PaytrNotification = z.infer<typeof PaytrNotificationSchema>;
