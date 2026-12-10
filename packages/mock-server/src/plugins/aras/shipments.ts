/**
 * Aras mock senaryolarını tetikleyen deterministik entegrasyon kodları ve hazır gönderiler.
 * Takip numaraları ve tarihler sabittir; aynı istek her zaman aynı yanıtı üretir.
 */

/** Mock kargo hareketi (`GetCargoTransaction` satırı). */
export interface ArasMockEvent {
  /** İşlem tarihi; .NET DataSet'in `DateTime` serileştirmesi gibi ofsetli ISO 8601. */
  readonly ISLEM_TARIHI: string;
  readonly IL: string;
  readonly BIRIM: string;
  readonly ISLEM: string;
}

/** Mock'un bellekte tuttuğu gönderi. */
export interface ArasMockShipment {
  /** `SetOrder` ile gönderilen alıcı bilgileri (yalnızca `GetOrderWithIntegrationCode` için). */
  order: Readonly<Record<string, string>>;
  /** Takip numarası; kargo şubede teslim alınana kadar yoktur. */
  trackingNumber: string | undefined;
  /** Gönderi durum kodu (`DURUM_KODU`). */
  statusCode: string | undefined;
  cancelled: boolean;
  events: readonly ArasMockEvent[];
}

/** Durum kodu → açıklama (`DURUMU`). Kaynak: `cargo-aras/NOTES.md` §5 (varsayım). */
export const ARAS_MOCK_STATUS_NAMES: Readonly<Record<string, string>> = {
  '1': 'Çıkış Şubesinde',
  '2': 'Yolda',
  '3': 'Teslimat Şubesinde',
  '4': 'Dağıtımda',
  '5': 'Parçalı Teslimat',
  '6': 'Teslim Edildi',
  '7': 'Yönlendirildi',
};

/** Teslim edilmiş gönderi: teslim alma → transfer → dağıtım → teslim. */
export const ARAS_MOCK_DELIVERED_CODE = 'KOPRU-DELIVERED';

/** Yoldaki gönderi: teslim alındı, transfer merkezinden çıktı. */
export const ARAS_MOCK_IN_TRANSIT_CODE = 'KOPRU-IN-TRANSIT';

/** Dağıtıma çıkmış gönderi. */
export const ARAS_MOCK_OUT_FOR_DELIVERY_CODE = 'KOPRU-OUT-FOR-DELIVERY';

/** Teslim edilemeyip göndericiye iade edilmiş gönderi. */
export const ARAS_MOCK_RETURNED_CODE = 'KOPRU-RETURNED';

/** Köprü'ye özgü: yanıt {@link ARAS_MOCK_TIMEOUT_DELAY_MS} kadar gecikir. */
export const ARAS_MOCK_TIMEOUT_CODE = 'KOPRU-TIMEOUT';

/** Zaman aşımı kodunda yanıtın geciktirildiği süre (ms). */
export const ARAS_MOCK_TIMEOUT_DELAY_MS = 10_000;

/** Alıcı adresinde geçerse `SetOrder` geçersiz adres hatası (`938`) döner. */
export const ARAS_MOCK_INVALID_ADDRESS_MARKER = 'KOPRU-INVALID-ADDRESS';

const event = (ISLEM_TARIHI: string, IL: string, BIRIM: string, ISLEM: string): ArasMockEvent => ({
  ISLEM_TARIHI,
  IL,
  BIRIM,
  ISLEM,
});

const PICKED_UP = event(
  '2026-11-16T14:30:05+03:00',
  'İstanbul',
  'Kadıköy Şube',
  'Kargo Teslim Alındı',
);
const DEPARTED = event(
  '2026-11-16T22:15:40+03:00',
  'İstanbul',
  'Tuzla Transfer Merkezi',
  'Transfer Merkezinden Çıktı',
);
const ARRIVED = event(
  '2026-11-17T06:12:10+03:00',
  'Ankara',
  'Ankara Transfer Merkezi',
  'Transfer Merkezine Ulaştı',
);
const OUT_FOR_DELIVERY = event(
  '2026-11-17T09:15:00+03:00',
  'Ankara',
  'Çankaya Şube',
  'Dağıtıma Çıkarıldı',
);
const DELIVERED = event('2026-11-17T14:30:00+03:00', 'Ankara', 'Çankaya Şube', 'Teslim Edildi');
const NOT_DELIVERED = event(
  '2026-11-17T15:45:00+03:00',
  'Ankara',
  'Çankaya Şube',
  'Teslim Edilemedi - Alıcı Adreste Yok',
);
const RETURNED = event(
  '2026-11-19T10:15:00+03:00',
  'İstanbul',
  'Kadıköy Şube',
  'Göndericiye İade Edildi',
);

const RECIPIENT = {
  ReceiverName: 'Test Alıcı',
  ReceiverAddress: 'Kızılay, Örnek Caddesi No: 1 D: 2',
  ReceiverCityName: 'Ankara',
  ReceiverTownName: 'Çankaya',
  ReceiverPhone1: '5320000000',
};

const seeded = (
  code: string,
  trackingNumber: string,
  statusCode: string,
  events: readonly ArasMockEvent[],
): [string, ArasMockShipment] => [
  code,
  {
    order: { ...RECIPIENT, IntegrationCode: code },
    trackingNumber,
    statusCode,
    cancelled: false,
    events,
  },
];

/**
 * Hazır gönderiler: entegrasyon kodu → gönderi. Hareketler bilinçli olarak karışık sırada
 * verilmiştir; sağlayıcının sıralama yaptığı da sınanır.
 */
export const ARAS_MOCK_SEEDED_SHIPMENTS: ReadonlyMap<string, ArasMockShipment> = new Map([
  seeded(ARAS_MOCK_DELIVERED_CODE, '3000000000001', '6', [
    DELIVERED,
    PICKED_UP,
    DEPARTED,
    ARRIVED,
    OUT_FOR_DELIVERY,
  ]),
  seeded(ARAS_MOCK_IN_TRANSIT_CODE, '3000000000002', '2', [PICKED_UP, DEPARTED]),
  seeded(ARAS_MOCK_OUT_FOR_DELIVERY_CODE, '3000000000003', '4', [
    PICKED_UP,
    DEPARTED,
    ARRIVED,
    OUT_FOR_DELIVERY,
  ]),
  seeded(ARAS_MOCK_RETURNED_CODE, '3000000000004', '2', [
    PICKED_UP,
    DEPARTED,
    ARRIVED,
    OUT_FOR_DELIVERY,
    NOT_DELIVERED,
    RETURNED,
  ]),
]);
