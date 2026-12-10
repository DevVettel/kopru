import {
  CargoError,
  DateTimeSchema,
  ProviderError,
  err,
  formatIstanbulDateTime,
  istanbulLocalToDateTime,
  ok,
  type KopruError,
  type Result,
  type Shipment,
  type ShipmentTracking,
  type TrackingEvent,
} from '@kopru/core';
import { ARAS_PROVIDER_ID, ARAS_SUCCESS_CODE, mapArasError } from '../errors.js';
import type {
  CancelDispatchResponse,
  CargoInfoRow,
  CargoTransactionRow,
  GetOrderResponse,
  SetOrderResponse,
} from '../schemas/response.js';
import { mapEventDescription, mapStatusCode, resolveShipmentStatus } from '../status-map.js';

function unexpected(message: string, details: Record<string, unknown> = {}): ProviderError {
  return new ProviderError({
    code: 'PROVIDER_UNEXPECTED_RESPONSE',
    message,
    provider: ARAS_PROVIDER_ID,
    details,
  });
}

function nonEmpty(value: string | undefined): string | undefined {
  return value === undefined || value.trim() === '' ? undefined : value.trim();
}

function notFound(): CargoError {
  return new CargoError({
    code: 'CARGO_SHIPMENT_NOT_FOUND',
    message: 'Aras has no order for the integration code',
    provider: ARAS_PROVIDER_ID,
  });
}

/**
 * `SetOrder` yanıtını `Shipment`'a çevirir. Takip numarası Aras'ta kargo şubede teslim
 * alındıktan sonra oluştuğu için bu aşamada dönmez. Saf fonksiyondur.
 */
export function toCreatedShipment(
  response: SetOrderResponse,
  referenceId: string,
): Result<Shipment, KopruError> {
  const [result] = response.SetOrderResult;
  if (result === undefined) return err(unexpected('Aras SetOrder returned no order result'));
  if (result.ResultCode !== ARAS_SUCCESS_CODE) return err(mapArasError(result, 'SetOrder'));
  return ok({ referenceId, status: 'created' });
}

/**
 * `CancelDispatch` yanıtını `Shipment`'a çevirir. Saf fonksiyondur. Aras'ın iptal hata
 * kodları doğrulanamadığından (`NOTES.md` §4) başarısız sonuçlar, Aras mesajı korunarak
 * eşleme tablosuna göre çevrilir.
 */
export function toCancelledShipment(
  response: CancelDispatchResponse,
  referenceId: string,
): Result<Shipment, KopruError> {
  const result = response.CancelDispatchResult;
  if (result.ResultCode !== ARAS_SUCCESS_CODE) return err(mapArasError(result, 'CancelDispatch'));
  return ok({ referenceId, status: 'cancelled' });
}

const DOTTED_DATE_TIME = /^(\d{2})\.(\d{2})\.(\d{4}) (\d{2}):(\d{2}):(\d{2})$/;
const DOTTED_WITHOUT_SECONDS = /^\d{2}\.\d{2}\.\d{4} \d{2}:\d{2}$/;
const LOCAL_ISO_DATE_TIME = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?$/;

/**
 * Aras tarih-saatini ofsetli ISO 8601'e (İstanbul) çevirir. Desteklenen biçimler:
 * ofsetli ISO 8601 (.NET `DataSet` serileştirmesi), ofsetsiz ISO 8601 ve
 * `dd.MM.yyyy HH:mm[:ss]`; ofsetsiz değerler İstanbul yerel saati kabul edilir.
 *
 * @returns ISO 8601 metni; biçim veya tarih geçersizse `undefined`
 */
export function parseArasDateTime(value: string): string | undefined {
  const text = value.trim();
  if (DateTimeSchema.safeParse(text).success) {
    return formatIstanbulDateTime(new Date(text));
  }
  if (LOCAL_ISO_DATE_TIME.test(text)) return istanbulLocalToDateTime(text.slice(0, 19));
  const dotted = DOTTED_WITHOUT_SECONDS.test(text) ? `${text}:00` : text;
  if (!DOTTED_DATE_TIME.test(dotted)) return undefined;
  return istanbulLocalToDateTime(dotted.replace(DOTTED_DATE_TIME, '$3-$2-$1T$4:$5:$6'));
}

/**
 * Aras hareket satırını `TrackingEvent`'e çevirir. Aras hareketlerinde kod olmadığından
 * ham durum olarak açıklama kullanılır.
 *
 * @returns Hareket; tarih geçersizse `undefined`
 */
export function toTrackingEvent(row: CargoTransactionRow): TrackingEvent | undefined {
  const occurredAt = parseArasDateTime(row.ISLEM_TARIHI);
  if (occurredAt === undefined) return undefined;
  const description = nonEmpty(row.ISLEM) ?? '';
  const location = [nonEmpty(row.BIRIM), nonEmpty(row.IL)]
    .filter((part) => part !== undefined)
    .join(', ');
  return {
    status: mapEventDescription(description),
    providerStatus: description,
    description,
    ...(location === '' ? {} : { location }),
    occurredAt,
  };
}

/**
 * Kargo kaydı olmayan (henüz teslim alınmamış) siparişin takip sonucunu üretir: sipariş
 * Aras'ta varsa `created`, yoksa `CARGO_SHIPMENT_NOT_FOUND`. Saf fonksiyondur.
 */
export function toPendingTracking(
  response: GetOrderResponse,
  referenceId: string,
): Result<ShipmentTracking, KopruError> {
  if (response.GetOrderWithIntegrationCodeResult.length === 0) return err(notFound());
  return ok({ referenceId, status: 'created', events: [] });
}

/**
 * Kargo bilgisi ve hareket satırlarını `ShipmentTracking`'e çevirir; hareketler eskiden
 * yeniye sıralanır. Saf fonksiyondur.
 */
export function toShipmentTracking(
  info: CargoInfoRow,
  transactions: readonly CargoTransactionRow[],
  referenceId: string,
): Result<ShipmentTracking, KopruError> {
  const events: TrackingEvent[] = [];
  for (const row of transactions) {
    const event = toTrackingEvent(row);
    if (event === undefined) {
      return err(
        unexpected('Aras returned a tracking event with an invalid date', {
          date: row.ISLEM_TARIHI,
        }),
      );
    }
    events.push(event);
  }
  // Aras sıralamayı garanti etmez; aynı saniyedeki hareketlerin sırası korunur.
  events.sort((a, b) => Date.parse(a.occurredAt) - Date.parse(b.occurredAt));

  const providerStatus = nonEmpty(info.DURUM_KODU);
  const status = resolveShipmentStatus(mapStatusCode(providerStatus), events.at(-1)?.status);
  const trackingNumber = nonEmpty(info.KARGO_TAKIP_NO);
  return ok({
    referenceId,
    status,
    ...(providerStatus === undefined ? {} : { providerStatus }),
    ...(trackingNumber === undefined ? {} : { trackingNumber }),
    events,
  });
}
