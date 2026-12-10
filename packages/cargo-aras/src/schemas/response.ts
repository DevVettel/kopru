import { xmlList } from '@kopru/core';
import { z } from 'zod';

/**
 * Aras SOAP yanıtlarının (JSON'a çevrilmiş hali) Zod şemaları. Yalnızca bu paket içinde
 * kullanılır ve dışarı export edilmez. XML'deki tüm değerler metindir; kullanılmayan alanlar
 * yok sayılır.
 */

const OptionalText = z.string().optional();

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

/**
 * .NET `ArrayOfX` sarmalayıcısının şeması: `<Result><X/><X/></Result>`. Boş sonuç (`<Result/>`)
 * veya hiç olmayan eleman boş dizi olur.
 */
function arrayOf<T extends z.ZodType>(itemName: string, item: T) {
  return z
    .unknown()
    .optional()
    .transform((value) => (isRecord(value) ? value[itemName] : undefined))
    .pipe(xmlList(item));
}

/** Öznitelik (`@_…`) olmayan ilk alt elemanı döner. */
function firstChild(value: unknown): unknown {
  if (!isRecord(value)) return undefined;
  const key = Object.keys(value).find((name) => !name.startsWith('@_'));
  return key === undefined ? undefined : value[key];
}

/**
 * Tipsiz .NET `DataTable` yanıtının satırlarını çıkarır. Yanıt bir XML şeması ve bir diffgram
 * içerir: `<Result><xs:schema/><diffgr:diffgram><DocumentElement><Tablo/>…`. Veri kümesi ve
 * tablo adları doğrulanamadığı için (`NOTES.md` §3) adlara bakılmaz; diffgram'ın ilk alt
 * elemanının ilk alt elemanı satırlar kabul edilir. Diffgram boşsa sonuç boş dizidir.
 */
export function dataTableRows(result: unknown): unknown {
  if (!isRecord(result)) return undefined;
  return firstChild(firstChild(result.diffgram));
}

function dataTable<T extends z.ZodType>(row: T) {
  return z.unknown().optional().transform(dataTableRows).pipe(xmlList(row));
}

/** `SetOrder` sipariş sonucu (`OrderResultInfo`). */
const OrderResultInfoSchema = z.object({
  ResultCode: z.string(),
  ResultMessage: OptionalText,
  InvoiceKey: OptionalText,
  OrgReceiverCustId: OptionalText,
});

/** `SetOrder` yanıtı (`SetOrderResponse` elemanının içeriği). */
export const SetOrderResponseSchema = z.object({
  SetOrderResult: arrayOf('OrderResultInfo', OrderResultInfoSchema),
});

/** `SetOrder` yanıtı. */
export type SetOrderResponse = z.infer<typeof SetOrderResponseSchema>;

/** `CancelDispatch` yanıtı (`CancelDispatchResponse` elemanının içeriği). */
export const CancelDispatchResponseSchema = z.object({
  CancelDispatchResult: z.object({
    ResultCode: z.string(),
    ResultMessage: OptionalText,
    CargoKey: OptionalText,
  }),
});

/** `CancelDispatch` yanıtı. */
export type CancelDispatchResponse = z.infer<typeof CancelDispatchResponseSchema>;

/** `GetOrderWithIntegrationCode` yanıtı; yalnızca kaydın varlığı kullanılır. */
export const GetOrderResponseSchema = z.object({
  GetOrderWithIntegrationCodeResult: arrayOf('Order', z.object({ IntegrationCode: OptionalText })),
});

/** `GetOrderWithIntegrationCode` yanıtı. */
export type GetOrderResponse = z.infer<typeof GetOrderResponseSchema>;

/** `GetCargoInfo` satırı (kargo bilgisi). Alan adları varsayımdır (`NOTES.md` §3). */
export const CargoInfoRowSchema = z.object({
  KARGO_TAKIP_NO: OptionalText,
  DURUM_KODU: OptionalText,
  DURUMU: OptionalText,
});

/** `GetCargoInfo` satırı. */
export type CargoInfoRow = z.infer<typeof CargoInfoRowSchema>;

/** `GetCargoInfo` yanıtı. */
export const GetCargoInfoResponseSchema = z.object({
  GetCargoInfoResult: dataTable(CargoInfoRowSchema),
});

/** `GetCargoInfo` yanıtı. */
export type GetCargoInfoResponse = z.infer<typeof GetCargoInfoResponseSchema>;

/** `GetCargoTransaction` satırı (kargo hareketi). Alan adları varsayımdır (`NOTES.md` §3). */
export const CargoTransactionRowSchema = z.object({
  /** Ofsetli ISO 8601 veya `dd.MM.yyyy HH:mm[:ss]` (İstanbul yerel saati). */
  ISLEM_TARIHI: z.string().min(1),
  IL: OptionalText,
  BIRIM: OptionalText,
  ISLEM: OptionalText,
});

/** `GetCargoTransaction` satırı. */
export type CargoTransactionRow = z.infer<typeof CargoTransactionRowSchema>;

/** `GetCargoTransaction` yanıtı. */
export const GetCargoTransactionResponseSchema = z.object({
  GetCargoTransactionResult: dataTable(CargoTransactionRowSchema),
});

/** `GetCargoTransaction` yanıtı. */
export type GetCargoTransactionResponse = z.infer<typeof GetCargoTransactionResponseSchema>;
