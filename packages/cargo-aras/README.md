<img src="https://raw.githubusercontent.com/DevVettel/kopru/main/docs/assets/logo.svg" alt="Köprü logosu" width="120" align="right">

# @kopru/aras

Köprü'nün [Aras Kargo](https://www.araskargo.com.tr/) sağlayıcısı. Aras'ın SOAP tabanlı sipariş web servisini (`arascargoservice.asmx`) `@kopru/core` kargo sözleşmesinin arkasına yerleştirir: sipariş oluşturma, iptal ve hareket geçmişiyle takip, JSON dostu tek bir API ile yapılır. SOAP zarfları harici bir kütüphane kullanılmadan core'un XML yardımcılarıyla oluşturulur ([ADR-0004](../../docs/adr/0004-no-soap-library.md)).

> [!WARNING]
> Köprü `0.x` sürümlerinde. API, küçük (minor) sürümler arasında değişebilir. Operasyon adları ve parametreler Aras'ın kendi servis tanımlarından doğrulandı. Aras'ın entegrasyon kılavuzu ise herkese açık değil, bu yüzden yanıt sütun adları, durum kodları ve iptal hata kodları gerçek servise karşı henüz doğrulanmadı. Ayrıntılar ve doğrulanması gereken varsayımlar: [`NOTES.md`](./NOTES.md).

## Kurulum

```bash
pnpm add @kopru/core @kopru/aras
```

Node.js 22 ya da üzeri gerekir.

## Yetenekler

| Yetenek          | Destek | Not                                                        |
| ---------------- | ------ | ---------------------------------------------------------- |
| `createShipment` | ✅     | Takip numarası kargo şubede teslim alındıktan sonra oluşur |
| `cancelShipment` | ✅     | Kargo teslim alınmadan önce                                |
| `trackShipment`  | ✅     | Durum + hareket geçmişi (eskiden yeniye)                   |
| `cashOnDelivery` | ❌     | Alanların anlamı doğrulanana kadar                         |

## Konfigürasyon

```ts
import { createCargoClient } from '@kopru/core';
import { aras } from '@kopru/aras';

const cargo = createCargoClient({
  provider: aras({
    username: process.env.ARAS_USERNAME,
    password: process.env.ARAS_PASSWORD,
    customerCode: process.env.ARAS_CUSTOMER_CODE,
    sandbox: true,
  }),
});
```

| Alan                   | Varsayılan | Açıklama                                                                                                     |
| ---------------------- | ---------- | ------------------------------------------------------------------------------------------------------------ |
| `username`, `password` | (zorunlu)  | Web servis kullanıcı adı ve şifresi. esasweb giriş bilgilerinden ayrıdır. Şifre asla loglanmaz.              |
| `customerCode`         | (zorunlu)  | Aras müşteri kodu; takip sorguları müşteri koduyla yapılır                                                   |
| `sandbox`              | `false`    | `true` ise `https://customerservicestest.araskargo.com.tr`, aksi halde `https://customerws.araskargo.com.tr` |
| `baseUrl`              | —          | Kök adresi elle belirler (örn. mock server). `/arascargoservice.asmx` eklenir; `sandbox` yok sayılır         |

Hatalı konfigürasyon `ConfigurationError` fırlatır. Web servis kullanıcısı ve müşteri kodu esasweb.araskargo.com.tr'nin XML servisleri bölümünden alınır.

## Kullanım

### Gönderi oluşturma

```ts
const created = await cargo.createShipment({
  referenceId: 'S-1001', // Aras entegrasyon kodu; benzersiz olmalı
  recipient: {
    name: 'Ad Soyad',
    phone: '0532 000 00 00',
    address: {
      cityCode: '06',
      district: 'Çankaya',
      neighborhood: 'Kızılay',
      addressLine: 'Örnek Caddesi No: 1',
    },
  },
  pieceCount: 1,
  desi: 3,
  paymentType: 'recipient', // varsayılan: 'sender'
});

if (!created.ok) {
  created.error.code; // örn. CARGO_ADDRESS_INVALID
}
```

`referenceId` Aras'a entegrasyon kodu, sevk irsaliye numarası ve fatura numarası olarak iletilir. Gönderen bilgisi Aras hesabınızdan alınır; `sender` alanı gönderilmez. Alıcı adresi `mahalle, açık adres` biçiminde, il adı plaka kodundan çevrilerek iletilir. Telefon numarası Türkiye numarası olmalıdır (10 hane). Yurtiçi'nden farklı olarak ödeme tipi gönderi başına seçilir.

### Takip

```ts
const tracking = await cargo.trackShipment({ referenceId: 'S-1001' });
if (tracking.ok) {
  tracking.value.status; // 'in_transit'
  tracking.value.trackingNumber; // kargo teslim alındıktan sonra dolar
  tracking.value.events; // [{ status: 'picked_up', description: 'Kargo Teslim Alındı', location: 'Kadıköy Şube, İstanbul', … }]
}
```

Arama entegrasyon koduyla, yani `referenceId` ile yapılır; yalnızca `trackingNumber` verilirse `VALIDATION_FAILED` döner. Kargo henüz teslim alınmadıysa durum `created` olur ve hareket listesi boştur.

### İptal

```ts
const cancelled = await cargo.cancelShipment({ referenceId: 'S-1001' });
```

İptal, kargo şubede teslim alınmadan önce yapılabilir. Aras'ın iptal hata kodları doğrulanamadığı için başarısız iptaller `PROVIDER_UNEXPECTED_RESPONSE` olarak döner; Aras'ın kodu ve mesajı `providerCode` / `providerMessage` alanlarında korunur. İptal edilen sipariş sonraki takip sorgularında bulunamaz.

## Durum ve Hata Eşleme

| Aras durum kodu (`DURUM_KODU`) | Köprü                |
| ------------------------------ | -------------------- |
| Kargo kaydı yok, sipariş var   | `created`            |
| `1` Çıkış şubesinde            | `picked_up`          |
| `2`, `3`, `5`, `7`             | `in_transit`\*       |
| `4` Dağıtımda                  | `out_for_delivery`\* |
| `6` Teslim edildi              | `delivered`          |
| Eşlenmeyen değerler            | `unknown`\*          |

\* Son hareket başarısız teslimatı veya iadeyi gösteriyorsa `delivery_failed` / `returned`. Hareketlerde kod olmadığından durumları açıklamadan çıkarılır (`ARAS_EVENT_KEYWORDS`). Ham değer her zaman `providerStatus` alanında korunur.

| Aras sonuç kodu              | Köprü                            |
| ---------------------------- | -------------------------------- |
| `1000`                       | `PROVIDER_AUTHENTICATION_FAILED` |
| `938`, `940`, `941`          | `CARGO_ADDRESS_INVALID`          |
| `935`, `937`, `939`, `700xx` | `VALIDATION_FAILED`              |
| Eşlenmeyen kodlar            | `PROVIDER_UNEXPECTED_RESPONSE`   |

Tam tablolar: [`src/errors.ts`](./src/errors.ts), [`src/status-map.ts`](./src/status-map.ts).

## Test

Testler gerçek Aras'a değil, [`@kopru/mock-server`](../mock-server/README.md) içindeki Aras eklentisine karşı çalışır. Eklenti aynı SOAP sözleşmesini taklit eder ve hazır gönderilerle (teslim edildi, yolda, dağıtımda, iade) deterministik hareket geçmişi sunar.

```ts
import {
  ARAS_MOCK_CUSTOMER_CODE,
  ARAS_MOCK_PASSWORD,
  ARAS_MOCK_USERNAME,
} from '@kopru/mock-server';

aras({
  username: ARAS_MOCK_USERNAME,
  password: ARAS_MOCK_PASSWORD,
  customerCode: ARAS_MOCK_CUSTOMER_CODE,
  baseUrl: `${mockUrl}/aras`,
});
```

## Bilinen Sınırlamalar

- Kargo bilgisi ve hareket sorgularının sütun adları, `DURUM_KODU` tablosu ve iptal hata kodları gerçek servise karşı doğrulanmadı ([`NOTES.md`](./NOTES.md) §3–§5).
- Kapıda ödeme, parça ayrıntıları (barkod) ve gönderen adresinin istekte verilmesi desteklenmez.
- Takip numarasıyla arama desteklenmez; Aras'ın WCF sorgu servisi (`GetQueryJSON`) kullanılmaz.
