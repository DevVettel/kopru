<img src="https://raw.githubusercontent.com/DevVettel/kopru/main/docs/assets/logo.svg" alt="Köprü logosu" width="120" align="right">

# @kopru/mock-server

Köprü'nün sağlayıcı taklit sunucusu. Sağlayıcıların HTTP API'lerini deterministik senaryolarla taklit eder. Böylece gerçek bir sağlayıcı hesabı açmadan bütün akışları (3D Secure dâhil) yerelde ve CI'da test edebilirsiniz. Sağlayıcı paketlerini mock'a yönlendirmek için yalnızca `baseUrl` değerini değiştirmek yeterli.

> [!WARNING]
> Köprü `0.x` sürümlerinde. API, küçük (minor) sürümler arasında değişebilir. Yerleşik eklentiler: örnek `echo`, `iyzico`, `paytr`, `yurtici` ve `aras`.

## Kurulum

```bash
pnpm add -D @kopru/mock-server
```

Node.js 22 ya da üzeri gerekir.

Test kartları, hazır gönderiler ve Köprü hata kodlarıyla karşılıkları: [Mock server ile test rehberi](../../docs/guides/testing-with-mock-server.md).

## Testlerden Kullanım (Vitest `globalSetup`)

```ts
// test/global-setup.ts
import type { TestProject } from 'vitest/node';
import { startMockServer } from '@kopru/mock-server';

declare module 'vitest' {
  export interface ProvidedContext {
    mockServerUrl: string;
  }
}

export async function setup(project: TestProject) {
  const server = await startMockServer(); // port: 0 → boş bir port seçilir
  project.provide('mockServerUrl', server.url);
  return () => server.stop();
}
```

```ts
// test/payment.test.ts
import { inject, it, expect } from 'vitest';
import { createMockServerClient } from '@kopru/mock-server';

const url = inject('mockServerUrl');
const mock = createMockServerClient(url);

it('sağlayıcıya ödeme isteği gider', async () => {
  // ... sağlayıcıyı `${url}/iyzico` adresine yönlendirerek çağır
  const requests = await mock.requests({ plugin: 'iyzico', method: 'POST' });
  expect(requests).toHaveLength(1);
});
```

Sunucuyu test dosyasının içinde de başlatabilirsiniz; bu durumda istek kaydına doğrudan `server.requests.list()` ile erişilir.

## CLI

```bash
kopru-mock --port 4010          # varsayılan: 127.0.0.1:4010
kopru-mock -p 0 -H 0.0.0.0 -q   # rastgele port, tüm arayüzler, istekleri yazma
```

Gelen her istek maskelenmiş olarak tek satır hâlinde konsola yazılır. `Ctrl+C` ile sunucu düzgün kapatılır.

## Yönetim Uç Noktaları

| Uç nokta                   | Açıklama                                          |
| -------------------------- | ------------------------------------------------- |
| `GET /__kopru/health`      | Sağlık kontrolü                                   |
| `GET /__kopru/scenarios`   | Kayıtlı eklentiler ve senaryoları                 |
| `GET /__kopru/requests`    | İstek kaydı (en fazla 1000 kayıt, eskiler atılır) |
| `DELETE /__kopru/requests` | İstek kaydını temizler                            |

## İstek Kaydı ve Güvenlik

Kayda alınan isteklerin başlıkları, sorgu parametreleri ve gövdesi `@kopru/core` maskeleme yardımcılarından geçirilir: kart numarasının yalnızca son 4 hanesi kalır; CVC, API anahtarı, `Authorization` başlığı, parola ve TCKN `[REDACTED]` olarak saklanır. Bu nedenle testlerde imza başlığı gibi gizli değerler istek kaydından doğrulanamaz; bunlar sağlayıcı paketinin birim testlerinde doğrulanır.

## Yerleşik Eklentiler

### `echo` (`/echo`)

| Senaryo    | Tetikleyici                            | Sonuç                                                      |
| ---------- | -------------------------------------- | ---------------------------------------------------------- |
| `echo`     | `ANY /echo/*`                          | İsteği JSON olarak yansıtır                                |
| `status`   | `GET /echo/status/:code`               | Verilen durum koduyla yanıt (200–599; 204/205/304 hariç)   |
| `delay`    | `GET /echo/delay/:ms`                  | Yanıtı geciktirir (en fazla 30 sn); zaman aşımı testleri   |
| `three-ds` | `GET /echo/3ds?callbackUrl=…&status=…` | `status` alanını callback'e otomatik POST eden 3DS sayfası |

### `iyzico` (`/iyzico`)

iyzico API'sinin (`/payment/auth`, `/payment/3dsecure/initialize`, `/payment/3dsecure/auth`, `/payment/detail`, `/v2/payment/refund`, `/payment/cancel`, `/payment/iyzipos/installment`) taklidi. Her istekte IYZWSv2 imzası doğrulanır; kimlik bilgileri `IYZICO_MOCK_API_KEY` ve `IYZICO_MOCK_SECRET_KEY` sabitleriyle dışa aktarılır. Ödemeler sunucu ömrü boyunca bellekte tutulur; ödeme kimlikleri `10000001`'den başlayarak artar.

Kart numaraları iyzico'nun resmi sandbox test kartlarıyla aynıdır (zaman aşımı kartı hariç):

| Kart numarası      | Sonuç                                                          |
| ------------------ | -------------------------------------------------------------- |
| `5528790000000008` | Başarılı. Aynı gün sayılır: iade `10223` döner, iptal başarılı |
| `5400360000000003` | Başarılı. Gün sonu yapılmış sayılır: tutar bazlı iade başarılı |
| `5406670000000009` | Başarılı; iade ve iptal `10202` ile başarısız                  |
| `4111111111111129` | `10051` yetersiz bakiye                                        |
| `4129111111111111` | `10005` işlem onaylanmadı                                      |
| `4128111111111112` | `10012` geçersiz işlem                                         |
| `4127111111111113` | `10041` kayıp kart                                             |
| `4126111111111114` | `10043` çalıntı kart                                           |
| `4125111111111115` | `10054` son kullanma tarihi hatalı                             |
| `4124111111111116` | `10084` hatalı CVC2                                            |
| `4123111111111117` | `10057` kart sahibi bu işlemi yapamaz                          |
| `4122111111111118` | `10058` terminal yetkisiz                                      |
| `4121111111111119` | `10034` dolandırıcılık şüphesi                                 |
| `4120111111111110` | `10041` karta el koyunuz                                       |
| `4130111111111118` | `10202` genel hata                                             |
| `4131111111111117` | 3DS: callback `status=failure`, `mdStatus=0`                   |
| `4141111111111115` | 3DS: callback `status=failure`, `mdStatus=4`                   |
| `4151111111111112` | 3DS başlatma `10202` ile başarısız                             |
| `4000000000000002` | Köprü'ye özgü: yanıt 10 sn gecikir (zaman aşımı testleri)      |

Hata kartları non-3DS tahsilatta hemen, 3DS akışında ise `/payment/3dsecure/auth` aşamasında hata döner. 3DS başlatma yanıtındaki `threeDSHtmlContent`, callback alanlarını (`status`, `paymentId`, `conversationData`, `conversationId`, `mdStatus`) `callbackUrl` adresine otomatik POST eden bir sayfadır. Hatalı imza `1000`, sepet toplamı uyuşmazlığı `5062`, çözülemeyen gövde `11`, bulunamayan ödeme `5087` döner.

**Kısmi iade:** Gün sonu yapılmış kartta (`5400360000000003`) `/v2/payment/refund` tahsil edilen tutardan küçük tutarlarla tekrar çağrılabilir; toplam iade kalan tutarı aşarsa `10245` (`QUOTA`) döner. Kısmi iade yapılmış ödeme iptal edilemez.

**Taksit sorgusu:** `/payment/iyzipos/installment` yalnızca `IYZICO_MOCK_BINS` tablosundaki BIN'leri tanır (8 haneli sorgularda ilk 6 hane); diğerleri için `installmentDetails` boş döner. Taksit tutarları `IYZICO_MOCK_INSTALLMENT_RATES_PER_MILLE` vade farklarıyla deterministik hesaplanır.

| BIN      | Kart                                     | Taksitler         |
| -------- | ---------------------------------------- | ----------------- |
| `552879` | Halkbank, MasterCard kredi, Paraf        | 1, 2, 3, 6, 9     |
| `540036` | Garanti Bankası, MasterCard kredi, Bonus | 1, 2, 3, 6, 9, 12 |
| `460345` | Denizbank, Visa banka kartı, Bankamatik  | 1                 |

**Webhook:** iyzico webhook adresi istek başına değil panelden tanımlandığı için mock bildirimi kendisi göndermez. `createIyzicoMockNotification({ paymentId, paymentConversationId, secretKey })`, dokümandaki formülle (`X-IYZ-SIGNATURE-V3`) imzalanmış `{ headers, body }` üretir; bunu kendi bildirim ucunuza gönderebilir veya doğrudan `parseNotification`'a verebilirsiniz.

### `paytr` (`/paytr`)

PayTR Direkt API'sinin taklidi: tarayıcıdan gelen ödeme formu (`/odeme`), banka 3DS simülasyonu (`/mock-bank/3ds`, `PAYTR_MOCK_THREEDS_PATH`), durum sorgu (`/odeme/durum-sorgu`), tam/kısmi iade (`/odeme/iade`), BIN sorgu (`/odeme/api/bin-detail`) ve taksit oranları (`/odeme/taksit-oranlari`). Her istekte `paytr_token` doğrulanır; mağaza bilgileri `PAYTR_MOCK_MERCHANT_ID`, `PAYTR_MOCK_MERCHANT_KEY` ve `PAYTR_MOCK_MERCHANT_SALT` sabitleriyle dışa aktarılır. Ödemeler sunucu ömrü boyunca bellekte, sipariş numarasıyla (`merchant_oid`) tutulur.

**3DS akışı:** `/odeme` formu doğrular ve `/mock-bank/3ds` adresine otomatik POST eden bir sayfa döner. Bu adım ödemeyi sonuçlandırır: başarıda tarayıcı `merchant_ok_url`'e (302) yönlendirilir, hatada `fail_message` alanıyla `merchant_fail_url`'e POST edilir. Non-3D istekler (`non_3d=1`) reddedilir.

| Kart / BIN                    | Sonuç                                                                   |
| ----------------------------- | ----------------------------------------------------------------------- |
| `4355084355084358` (`435508`) | Başarılı. World, Visa kredi, bireysel (PayTR test kartı)                |
| `5406675406675403` (`540667`) | Başarılı. Bonus, Mastercard kredi, ticari (PayTR test kartı)            |
| `9792030394440796` (`979203`) | Tek çekimde başarılı; Troy banka kartı, taksitte `failed_reason_code=8` |
| `4111110000000013`            | `failed_reason_code=0` (yetersiz bakiye)                                |
| `4111110000000021`            | `failed_reason_code=2` (3DS kimlik doğrulama başarısız)                 |
| `4111110000000039`            | `failed_reason_code=11` (güvenlik uyarısı)                              |
| BIN `40000000`                | Köprü'ye özgü: BIN sorgusu 10 sn gecikir (zaman aşımı testleri)         |

**Bildirim:** PayTR'de Bildirim URL'i panelden tanımlandığı için varsayılan `paytrPlugin` bildirim göndermez. `createPaytrMockPlugin({ notificationUrl })` ile oluşturulan eklenti, ödeme sonuçlandığında imzalı bildirimi bu adrese POST eder (tek deneme). `createPaytrMockNotification({ merchantOid, totalAmount, merchantKey, merchantSalt })` aynı biçimde imzalanmış `{ headers, body }` üretir. Taksitli ödemede `total_amount` vade farkı dahildir.

**Durum sorgu ve iade:** Durum sorgu tutarları PayTR gibi virgüllü döner (`"10,50"`) ve önceki iadeleri `returns` dizisinde listeler; başarılı ödeme yoksa `004`. İade toplamı sipariş tutarını aşarsa `009`, ödeme yoksa `005`, hatalı token `004` döner.

**Taksit oranları:** World, Bonus, Axess ve Maximum programları için `taksit_N = (N − 1) × %1,25` (N = 2…12); `max_inst_non_bus = "9"`. Tanınmayan BIN `status: "failed"` döner. Hatalı token BIN ve oran servislerinde `status: "error"`.

### `yurtici` (`/yurtici`)

Yurtiçi Kargo `ShippingOrderDispatcherServices` SOAP servisinin taklidi: `POST /yurtici/KOPSWebServices/ShippingOrderDispatcherServices` adresinde `createShipment`, `cancelShipment` ve `queryShipment` operasyonları. Kimlik bilgileri gövdedeki `wsUserName` / `wsPassword` alanlarıyla doğrulanır ve `YURTICI_MOCK_USERNAME` / `YURTICI_MOCK_PASSWORD` sabitleriyle dışa aktarılır. Gönderiler sunucu ömrü boyunca bellekte tutulur.

| Kargo anahtarı / tetikleyici           | Sonuç                                                           |
| -------------------------------------- | --------------------------------------------------------------- |
| Herhangi bir yeni anahtar              | Oluşturma başarılı (`NOP`); tekrar oluşturma kaydı yeniler      |
| `KOPRU-DELIVERED`                      | Takip: `DLV`, takip no `700000000001`, 5 adımlı hareket geçmişi |
| `KOPRU-IN-TRANSIT`                     | Takip: `IND`, son hareket transfer merkezi; iptal reddedilir    |
| `KOPRU-OUT-FOR-DELIVERY`               | Takip: `IND`, son hareket `DG` (dağıtıma çıkarıldı)             |
| `KOPRU-RETURNED`                       | Takip: başarısız teslimat denemesi + iade (`returnStatus=3`)    |
| `KOPRU-EXISTING` veya hazır anahtarlar | Oluşturma `60020` (anahtar daha önce kullanılmış)               |
| Adreste `KOPRU-INVALID-ADDRESS`        | Oluşturma `60019` (geçersiz alıcı adresi)                       |
| `KOPRU-TIMEOUT`                        | Köprü'ye özgü: yanıt 10 sn gecikir (zaman aşımı testleri)       |
| Oluşturulmamış anahtar                 | Takip ve iptal `82519` (bulunamadı)                             |

Oluşturulan bir gönderinin ilk iptali `CNL` döner, ikinci iptal `82520` (zaten iptal) döner. Ayrıca eksik/uzun kargo anahtarı (`80859`/`82500`), eksik alıcı adı (`60018`) ve 10 haneli olmayan telefon (`82516`) gibi alan hataları taklit edilir. Hatalı kimlik bilgisi, çözülemeyen XML ve bilinmeyen operasyonlar HTTP 500 ile SOAP Fault döner. Hareket geçmişi yalnızca `addHistoricalData=true` gönderildiğinde döner; hareketler, sağlayıcının sıralama yaptığını sınamak için bilinçli olarak karışık sırayla verilir.

### `aras` (`/aras`)

Aras Kargo `arascargoservice.asmx` SOAP servisinin taklidi: `POST /aras/arascargoservice.asmx` adresinde `SetOrder`, `CancelDispatch`, `GetOrderWithIntegrationCode`, `GetCargoInfo` ve `GetCargoTransaction` operasyonları. Kimlik bilgileri gövdedeki `userName`/`username` ve `password` alanlarıyla, sorgularda ayrıca müşteri koduyla (`customerCode`/`code`) doğrulanır. Sabitler: `ARAS_MOCK_USERNAME`, `ARAS_MOCK_PASSWORD`, `ARAS_MOCK_CUSTOMER_CODE`. Siparişler sunucu ömrü boyunca bellekte, entegrasyon koduyla tutulur.

| Entegrasyon kodu / tetikleyici  | Sonuç                                                                          |
| ------------------------------- | ------------------------------------------------------------------------------ |
| Herhangi bir yeni kod           | `SetOrder` başarılı (`0`); aynı kodla tekrar gönderim siparişi günceller       |
| `KOPRU-DELIVERED`               | Takip: `DURUM_KODU=6`, takip no `3000000000001`, 5 adımlı hareket geçmişi      |
| `KOPRU-IN-TRANSIT`              | Takip: `DURUM_KODU=2`, son hareket transfer merkezi; iptal `-2` ile reddedilir |
| `KOPRU-OUT-FOR-DELIVERY`        | Takip: `DURUM_KODU=4`, son hareket dağıtıma çıkış                              |
| `KOPRU-RETURNED`                | Takip: başarısız teslimat denemesi + göndericiye iade                          |
| Adreste `KOPRU-INVALID-ADDRESS` | `SetOrder` `938` (geçersiz alıcı adresi)                                       |
| Hatalı kullanıcı adı / şifre    | `SetOrder` ve `CancelDispatch` `1000`; sorgularda SOAP Fault (HTTP 500)        |
| `KOPRU-TIMEOUT`                 | Köprü'ye özgü: yanıt 10 sn gecikir (zaman aşımı testleri)                      |
| Oluşturulmamış kod              | Sorgular boş döner; iptal `-1`                                                 |

Teslim alınmamış siparişte `GetCargoInfo` boş tablo döner, `GetOrderWithIntegrationCode` siparişi döner. Kargo sorguları .NET `DataTable` biçiminde (XML şeması + diffgram; tablolar `IrsData` ve `WEBCARGODATA13`) yanıt verir. İptal edilen sipariş sorgularda bulunamaz, kodu yeniden kullanılabilir. `-1` ve `-2` iptal kodları Köprü'ye özgüdür: Aras'ın iptal hata kodları doğrulanamadı (`ARAS_MOCK_CANCEL_RESULT_CODES`). `935`, `937`, `939`, `940`, `941` alan hataları da taklit edilir.

## Eklenti Yazmak

Sağlayıcı paketinin tamamı için: [Yeni sağlayıcı ekleme rehberi](../../docs/guides/adding-a-provider.md).

Sağlayıcı senaryoları bu paketin `src/plugins/<sağlayıcı>/` dizininde yaşar. Sağlayıcı paketleri yalnızca `@kopru/core`'a bağımlı olabildiğinden mock eklentileri sağlayıcı paketinin içine konmaz; bu ayrım aynı zamanda mock'un sağlayıcı paketinin koduna değil, sağlayıcının **ham HTTP sözleşmesine** göre yazılmasını sağlar.

```ts
// src/plugins/acme/index.ts
import { defineMockPlugin } from '../../plugin.js';
import { renderAutoPostPage } from '../../three-ds.js';

export const acmePlugin = defineMockPlugin({
  name: 'acme',
  basePath: '/acme',
  description: 'Acme ödeme API taklidi',
  scenarios: [
    { id: 'charge-success', description: 'Başarılı ödeme', trigger: 'Kart 5528790000000008' },
  ],
  register: (app, context) => {
    app.post('/payments', async (c) => c.json({ status: 'success' }));
    app.get('/3ds/:id', (c) =>
      c.html(
        renderAutoPostPage({
          action: `${context.baseUrl()}/acme/callback`,
          fields: { id: c.req.param('id') },
        }),
      ),
    );
  },
});
```

Route yolları `basePath`'e göreli yazılır. Eklenti, `src/plugins/index.ts` içindeki `BUILTIN_PLUGINS` listesine eklenince CLI ve `startMockServer` tarafından otomatik kaydedilir. Ad veya yol çakışması `ConfigurationError` ile reddedilir; `/__kopru` yolu yönetim için ayrılmıştır.
