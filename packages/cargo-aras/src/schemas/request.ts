import { z } from 'zod';

/**
 * Aras ham istek şemaları. Yalnızca bu paket içinde kullanılır ve dışarı export edilmez.
 *
 * Alanlar WSDL'deki `Order` tipinin sırasıyla tanımlanır: ASMX (`XmlSerializer`) `sequence`
 * içindeki elemanları sırayla okur, sırası bozuk elemanları yok sayar. Zod, çıktı nesnesini
 * şemadaki anahtar sırasıyla ürettiği için XML de bu sırayla yazılır. Aras alan uzunluklarını
 * yayımlamadığından (`NOTES.md` §3) yalnızca biçim kuralları uygulanır.
 */

const Required = z.string().min(1);

/** Ondalık değerler nokta ayraçlı metin olarak gönderilir (örn. `3.5`). */
const Decimal = z.string().regex(/^\d+(\.\d+)?$/);

/** `SetOrder` içindeki tek sipariş kaydı (`Order`). */
export const ArasOrderSchema = z.object({
  UserName: Required,
  Password: Required,
  TradingWaybillNumber: Required,
  InvoiceNumber: Required,
  ReceiverName: Required,
  ReceiverAddress: Required,
  /** Başında 0 olmadan 10 hane (örn. `5320000000`). */
  ReceiverPhone1: z.string().regex(/^\d{10}$/, { message: 'Must be a 10-digit Turkish number' }),
  ReceiverCityName: Required,
  ReceiverTownName: Required,
  VolumetricWeight: Decimal.optional(),
  Weight: Decimal.optional(),
  PieceCount: z.string().regex(/^[1-9]\d*$/),
  IntegrationCode: Required,
  Description: z.string().optional(),
  ReceiverQuarterName: z.string().optional(),
  /** `1`: gönderici ödemeli, `2`: alıcı ödemeli. */
  PayorTypeCode: z.enum(['1', '2']),
  IsWorldWide: z.literal('0'),
  IsCod: z.literal('0'),
});

/** `SetOrder` içindeki tek sipariş kaydı. */
export type ArasOrder = z.infer<typeof ArasOrderSchema>;
