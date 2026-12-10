import type { ShipmentStatus } from '@kopru/core';

/**
 * Aras gönderi durum kodu (`DURUM_KODU`) → standart durum. Kaynak ve gerekçeler için
 * `NOTES.md` §5 (varsayım).
 */
export const ARAS_STATUS_MAP: ReadonlyMap<string, ShipmentStatus> = new Map([
  ['1', 'picked_up'],
  ['2', 'in_transit'],
  ['3', 'in_transit'],
  ['4', 'out_for_delivery'],
  ['5', 'in_transit'],
  ['6', 'delivered'],
  ['7', 'in_transit'],
]);

/**
 * Hareket açıklaması (`ISLEM`) → standart durum. Aras hareketlerinde kod yoktur; açıklama
 * büyük harfe (Türkçe) çevrilip sırayla aranır, ilk eşleşen kalıp kullanılır. Daha özel
 * kalıplar (örn. `TESLİM EDİLEMEDİ`) genel olanlardan (`TESLİM EDİLDİ`) önce gelir.
 */
export const ARAS_EVENT_KEYWORDS: readonly (readonly [string, ShipmentStatus])[] = [
  ['İADE', 'returned'],
  ['TESLİM EDİLEMEDİ', 'delivery_failed'],
  ['TESLİM EDİLDİ', 'delivered'],
  ['DAĞITIM', 'out_for_delivery'],
  ['TESLİM ALINDI', 'picked_up'],
  ['KABUL', 'picked_up'],
  ['TRANSFER', 'in_transit'],
  ['YOLA ÇIKTI', 'in_transit'],
  ['ŞUBEYE ULAŞTI', 'in_transit'],
  ['YÖNLENDİR', 'in_transit'],
];

/** Durum kodunu standart duruma çevirir; eşlenemeyen kodlar `unknown` olur. */
export function mapStatusCode(code: string | undefined): ShipmentStatus {
  return (code === undefined ? undefined : ARAS_STATUS_MAP.get(code.trim())) ?? 'unknown';
}

/** Hareket açıklamasını standart duruma çevirir; eşlenemeyen açıklamalar `unknown` olur. */
export function mapEventDescription(description: string): ShipmentStatus {
  const normalized = description.toLocaleUpperCase('tr-TR');
  return ARAS_EVENT_KEYWORDS.find(([keyword]) => normalized.includes(keyword))?.[1] ?? 'unknown';
}

/** Gönderi "yolda" sayılırken son hareketin durumu daha kesin bilgi verebilir. */
const REFINABLE: ReadonlySet<ShipmentStatus> = new Set([
  'picked_up',
  'in_transit',
  'out_for_delivery',
  'unknown',
]);
const REFINING: ReadonlySet<ShipmentStatus> = new Set([
  'out_for_delivery',
  'delivery_failed',
  'returned',
]);

/**
 * Gönderinin genel durumunu belirler. Durum kodu yalnızca ana aşamayı verdiğinden; son hareket
 * dağıtıma çıkışı, başarısız teslimatı veya iadeyi gösteriyorsa o durum kullanılır. Durum kodu
 * eşlenemezse son hareketin durumu kullanılır.
 */
export function resolveShipmentStatus(
  base: ShipmentStatus,
  lastEventStatus: ShipmentStatus | undefined,
): ShipmentStatus {
  if (lastEventStatus === undefined || !REFINABLE.has(base)) return base;
  if (REFINING.has(lastEventStatus)) return lastEventStatus;
  return base === 'unknown' ? lastEventStatus : base;
}
