# Aras Kargo Web Servis Notları (M10.0)

Bu dosya, `@kopru/aras` uygulanmadan önce Aras Kargo web servisi hakkında toplanan bilgileri ve verilen tasarım kararlarını özetler. Son kontrol: **2026-12-10**.

> ⚠️ **Kaynak uyarısı:** Aras Kargo'nun entegrasyon kılavuzu (sorgu tipleri, alan uzunlukları, durum ve hata kodları) herkese açık yayımlanmıyor. Kılavuz, esasweb üzerinden entegrasyon başvurusu yapan müşteriye iletiliyor. Operasyon adları, parametreler ve tipler **Aras'ın kendi sunucusundaki ASMX tanım sayfalarından ve WSDL'den** doğrulandı. Yanıt alanlarının anlamı ve kodlar ise açık kaynak entegrasyonlardan derlendi. Doğrulanamayan noktalar "**Varsayım**" etiketiyle işaretlenmiştir. Gerçek kimlik bilgisiyle yapılacak ilk duman testinde öncelikle bunlar kontrol edilmelidir.

**Birincil kaynaklar (Aras sunucusu):**

- `https://customerws.araskargo.com.tr/arascargoservice.asmx` (operasyon listesi ve `?op=` sayfaları: `SetOrder`, `GetOrderWithIntegrationCode`, `GetCargoInfo`, `GetCargoTransaction`, `GetCargoTransactionByWaybillId`, `GetDeliveryInfo`, `SetCanceledShipment`)
- `https://customerservicestest.araskargo.com.tr/arascargoservice/arascargoservice.asmx?op=CancelDispatch` ve aynı adresin `?WSDL`'i (`Order`, `OrderResultInfo`, `PieceDetail`, `DispatchResultInfo` tipleri)
- `https://customerservices.araskargo.com.tr/ArasCargoCustomerIntegrationService/ArasCargoIntegrationService.svc?singleWsdl` (`GetQueryJSON`, `GetQueryXML`)

**İkincil kaynaklar:**

- [tcgunel/omniship-aras](https://github.com/tcgunel/omniship-aras) (`src/Carrier.php`, README'deki `SetOrder` hata kodu tablosu)
- [ismail0234/aras-kargo-php-api](https://github.com/ismail0234/aras-kargo-php-api) (`GetQueryJSON` sorgu tipleri)
- [samilkahraman gist](https://gist.github.com/samilkahraman/fff61d2a7586002db6412948c4cecf11), [sharedcodefr gist](https://gist.github.com/12eeffb3b69350388819) (`loginInfo` / `queryInfo` biçimi, `KARGO_TAKIP_NO` alanı)

---

## 1. Ortamlar ve Servisler

Aras iki ayrı SOAP servisi sunar:

| Servis                                  | Test                                                                                   | Canlı                                                                                                           |
| --------------------------------------- | -------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------- |
| Sipariş servisi (ASMX, `tempuri.org`)   | `https://customerservicestest.araskargo.com.tr/arascargoservice/arascargoservice.asmx` | `https://customerws.araskargo.com.tr/arascargoservice.asmx`                                                     |
| Sorgu servisi (WCF, `GetQueryJSON/XML`) | `https://customerservicestest.araskargo.com.tr/ArasCargoIntegrationService.svc`        | `https://customerservices.araskargo.com.tr/ArasCargoCustomerIntegrationService/ArasCargoIntegrationService.svc` |

- Köprü yalnızca **sipariş servisini** kullanır (bkz. §6.2). Test ve canlı adreslerin yolları farklı olduğu için kök adresler `…/arascargoservice` (test) ve `customerws.araskargo.com.tr` (canlı) olarak tanımlanır, servis yolu `/arascargoservice.asmx` eklenir. `baseUrl` ile değiştirilebilir.
- `omniship-aras` README'si canlı adres olarak `customerservices.araskargo.com.tr/arascargoservice/arascargoservice.asmx` veriyor, kodundaki sabit ise `customerws.araskargo.com.tr` adresidir. Operasyon sayfaları ikincisinde yanıt verdiği için o kullanıldı.
- 2026-12-10 tarihinde test sunucusundaki bazı `?op=` sayfaları HTTP 500 döndü; `CancelDispatch` sayfası ve WSDL yanıt verdi.
- Web servis kullanıcı adı/şifresi, esasweb.araskargo.com.tr giriş bilgilerinden **ayrıdır**. Müşteri kodu ve servis kullanıcısı esasweb'in XML servisleri bölümünden alınır.

## 2. SOAP Ayrıntıları

| Konu          | Değer                                                                          | Durum                                 |
| ------------- | ------------------------------------------------------------------------------ | ------------------------------------- |
| SOAP sürümü   | 1.1 (1.2, HTTP GET/POST da sunuluyor)                                          | Tanım sayfasıyla doğrulandı           |
| Namespace     | `http://tempuri.org/`                                                          | Tanım sayfasıyla doğrulandı           |
| Alt elemanlar | Hedef namespace'te (`elementFormDefault="qualified"`, ASMX varsayılanı)        | Operasyon elemanına `xmlns` yazılarak |
| `SOAPAction`  | `"http://tempuri.org/<Operasyon>"`                                             | Tanım sayfasıyla doğrulandı           |
| Kimlik        | Her operasyonun parametresi; ad operasyona göre `userName` **veya** `username` | Tanım sayfasıyla doğrulandı           |
| Alan sırası   | `Order` tipi `sequence`; `XmlSerializer` sırası bozuk elemanları yok sayar     | Şema ve mapper WSDL sırasını izler    |
| Dizi tipleri  | `ArrayOfOrder` → `<Order/>…`, `ArrayOfOrderResultInfo` → `<OrderResultInfo/>…` | WSDL ile doğrulandı                   |

## 3. Operasyonlar

### `SetOrder` (sipariş oluşturma)

Parametreler (sırayla): `orderInfo` (`ArrayOfOrder`), `userName`, `password`. Yanıt: `SetOrderResult` → `OrderResultInfo[]` (`ResultCode`, `ResultMessage`, `InvoiceKey`, `OrgReceiverCustId`).

`Order` tipinin 40 alanı WSDL'de tanımlıdır; tümü `xsd:string`, `minOccurs=0`. Köprü'nün gönderdikleri (WSDL sırasıyla):

| `Order` alanı                           | Köprü kaynağı                                     | Not                                     |
| --------------------------------------- | ------------------------------------------------- | --------------------------------------- |
| `UserName`, `Password`                  | Konfigürasyon                                     | Parametrelerde de gönderilir            |
| `TradingWaybillNumber`, `InvoiceNumber` | `referenceId`                                     | **Varsayım:** uzunluk sınırı bilinmiyor |
| `ReceiverName` \*                       | `recipient.name`                                  | `939`                                   |
| `ReceiverAddress` \*                    | `recipient.address.neighborhood` + `addressLine`  | `938`                                   |
| `ReceiverPhone1` \*                     | `recipient.phone` (E.164 → `+90` atılır, 10 hane) | `935`: sayısal olmalı                   |
| `ReceiverCityName` \*                   | `getCityName(recipient.address.cityCode)`         | `940`                                   |
| `ReceiverTownName` \*                   | `recipient.address.district`                      | `941`                                   |
| `VolumetricWeight`, `Weight`            | `desi`, `weightKg`                                | **Varsayım:** nokta ondalık ayracı      |
| `PieceCount`                            | `pieceCount`                                      |                                         |
| `IntegrationCode` \*                    | `referenceId`                                     | `937`; iptal ve takip anahtarı          |
| `Description`                           | `description`                                     |                                         |
| `ReceiverQuarterName`                   | `recipient.address.neighborhood`                  | Mahalle                                 |
| `PayorTypeCode`                         | `paymentType`: `sender` → `1`, `recipient` → `2`  | **Varsayım**                            |
| `IsWorldWide`, `IsCod`                  | Sabit `0`                                         | Yurt içi, kapıda ödemesiz               |

\* Zorunlu (`omniship-aras` hata kodu tablosu).

- `PieceDetails` (`VolumetricWeight`, `Weight`, `BarcodeNumber`, `ProductNumber`, `Description`) gönderilmez. Parça barkodu Aras tarafında zorunlu tutulan hesaplarda `70022` dönebilir (**Varsayım**: barkod yalnızca parça ayrıntısı gönderilirse zorunludur).
- **Varsayım:** Aynı `IntegrationCode` ile tekrar gönderilen sipariş, kargo işlem görmediyse güncellenir (açık kaynak entegrasyonlardaki gözlem). Mock bu davranışı taklit eder.
- Takip numarası `SetOrder` yanıtında **dönmez**; kargo şubede teslim alınıp irsaliyesi düzenlendikten sonra oluşur.

### `CancelDispatch` (sipariş iptali)

Parametreler: `userName`, `password`, `integrationCode`. Yanıt: `CancelDispatchResult` → `DispatchResultInfo` (`ResultCode`, `ResultMessage`, `CargoKey`). Tanım sayfasıyla doğrulandı.

- **Varsayım:** `ResultCode = 0` başarıdır (`SetOrder` ile aynı kural). Teslim alınmış kargo için ve bilinmeyen kod için dönen kodlar **bilinmiyor**.
- Aynı serviste `SetCanceledShipment` (`cargoKey[]`, `canceledDescription`; yanıt `CanceledShipmentInfo[]`: `SuccessFlag`, `OperationCode`, `OperationMessage` …) da var. İrsaliyesi kesilmiş gönderinin iptali için olduğu değerlendirildi; Köprü kullanmaz.

### `GetOrderWithIntegrationCode` (sipariş sorgusu)

Parametreler: `userName`, `password`, `integrationCode`. Yanıt: `ArrayOfOrder`. Köprü yalnızca kaydın varlığını kullanır (teslim alınmamış gönderinin `created` olarak raporlanması). **Varsayım:** İptal edilen sipariş bu sorguda dönmez.

### `GetCargoInfo` (kargo bilgisi) ve `GetCargoTransaction` (hareketler)

| Operasyon             | Parametreler                                              | Yanıt tipi                                     |
| --------------------- | --------------------------------------------------------- | ---------------------------------------------- |
| `GetCargoInfo`        | `username`, `password`, `customerCode`, `integrationCode` | Tipsiz `DataTable` (`IrsDataDataTable`)        |
| `GetCargoTransaction` | `username`, `password`, `code`, `integrationCode`         | Tipsiz `DataTable` (`WEBCARGODATA13DataTable`) |

Parametre adları tanım sayfalarıyla doğrulandı. Yanıtlar .NET `DataTable` biçimindedir: bir XML şeması (`xs:schema`) ve satırları taşıyan bir diffgram (`diffgr:diffgram > DocumentElement > <Tablo>`). Sütun adları WSDL'de **yoktur**.

- **Varsayım:** `GetCargoTransaction`'daki `code` parametresi müşteri kodudur.
- **Varsayım:** Satırlar, kargo teslim alınıp irsaliye düzenlenene kadar boştur.
- **Varsayım (sütunlar):** Kargo bilgisi `KARGO_TAKIP_NO` (takip numarası; `GetQueryXML` örneklerinde doğrulanan ad), `DURUM_KODU`, `DURUMU`. Hareket satırı `ISLEM_TARIHI`, `IL`, `BIRIM`, `ISLEM` (Aras'ın herkese açık takip sayfasındaki "Tarih, İl, Birim, İşlem" sütunlarına göre).
- Veri kümesi ve tablo adları doğrulanamadığı için ayrıştırıcı adlara bakmaz: diffgram'ın ilk alt elemanının ilk alt elemanını satırlar kabul eder.
- Tarih biçimleri: ofsetli ISO 8601 (`DataSet` `DateTime` serileştirmesi), ofsetsiz ISO 8601 ve `dd.MM.yyyy HH:mm[:ss]` kabul edilir. Ofsetsiz değerler İstanbul yerel saati sayılır.

### `GetQueryJSON` / `GetQueryXML` (kullanılmıyor)

WCF sorgu servisi; parametreler `loginInfo` (`<LoginInfo><UserName/><Password/><CustomerCode/></LoginInfo>` XML metni) ve `queryInfo` (`<QueryInfo><QueryType/>…</QueryInfo>`), yanıt JSON/XML **metni** (`{ "QueryResult": { "Cargo": [...] } }`). `ismail0234/aras-kargo-php-api`'deki sorgu tipleri: `1` takip numarasıyla kargo bilgisi, `9` takip numarasıyla hareketler, `2`–`8`, `12`, `13`, `16`, `18`, `19` tarih bazlı listeler, `22`–`24`, `31`, `36` diğer. Entegrasyon koduyla sorgu tipi bulunamadı (bkz. §6.2).

## 4. Hata Kodu Eşleme

`SetOrder` sonuç kodları (`omniship-aras` README'si). Tablonun tamamı `src/errors.ts` içindedir. Eşlenmeyen kodlar `PROVIDER_UNEXPECTED_RESPONSE` olur; Aras mesajı `providerMessage` alanında korunur.

| Aras kodu                 | Anlam                                                     | Köprü kodu                       |
| ------------------------- | --------------------------------------------------------- | -------------------------------- |
| `0`                       | Başarılı                                                  | —                                |
| `1000`                    | Kullanıcı adı veya şifre hatalı                           | `PROVIDER_AUTHENTICATION_FAILED` |
| `938`, `940`, `941`       | Alıcı adresi / il / ilçe eksik veya kabul edilmedi        | `CARGO_ADDRESS_INVALID`          |
| `935`, `937`, `939`       | Telefon sayısal değil / entegrasyon kodu / alıcı adı yok  | `VALIDATION_FAILED`              |
| `70022`, `70027`, `70030` | Parça barkodu eksik / kullanılmış / tekrarlı              | `VALIDATION_FAILED`              |
| `1006`                    | Gönderici adres kimliği (`SenderAccountAddressId`) hatalı | `PROVIDER_UNEXPECTED_RESPONSE`   |
| SOAP Fault                | Sorgu operasyonlarında kimlik hatası vb.                  | `PROVIDER_UNEXPECTED_RESPONSE`   |

- **Varsayım:** `CancelDispatch` aynı kod ailesini kullanır. Bulunamayan sipariş ve teslim alınmış kargo için dönen kodlar bilinmediğinden `CARGO_SHIPMENT_NOT_FOUND` / `CARGO_CANCELLATION_NOT_ALLOWED` eşlemesi **yapılmadı**. Mock bu iki durum için Köprü'ye özgü `-1` / `-2` kodlarını kullanır. Gerçek kodlar görüldüğünde `ARAS_ERROR_MAP`'e eklenmelidir.
- **Varsayım:** Sorgu operasyonlarında hatalı kimlik bilgisi SOAP Fault olarak döner.

## 5. Durum Eşleme

### Gönderi durumu (`DURUM_KODU`) — **Varsayım**

Kod listesi Aras'ın müşteri kılavuzundan alıntılanan ve e-ticaret entegrasyonlarında yaygın kullanılan tablodur; Aras'ın yayımlanmış bir kaynağıyla doğrulanamadı.

| Kod | Aras açıklaması    | Köprü              |
| --- | ------------------ | ------------------ |
| 1   | Çıkış şubesinde    | `picked_up`        |
| 2   | Yolda              | `in_transit`       |
| 3   | Teslimat şubesinde | `in_transit`       |
| 4   | Dağıtımda          | `out_for_delivery` |
| 5   | Parçalı teslimat   | `in_transit`       |
| 6   | Teslim edildi      | `delivered`        |
| 7   | Yönlendirildi      | `in_transit`       |

Eşlenemeyen kodlar `unknown` olur, ham kod `providerStatus` alanında korunur. Kargo kaydı yoksa ama sipariş varsa durum `created` olur.

### Hareket durumu (`ISLEM`)

Aras hareketlerinde kod yoktur. Açıklama Türkçe büyük harfe çevrilir ve `ARAS_EVENT_KEYWORDS` tablosundaki kalıplar sırayla aranır: `İADE` → `returned`, `TESLİM EDİLEMEDİ` → `delivery_failed`, `TESLİM EDİLDİ` → `delivered`, `DAĞITIM` → `out_for_delivery`, `TESLİM ALINDI` / `KABUL` → `picked_up`, `TRANSFER` / `YOLA ÇIKTI` / `ŞUBEYE ULAŞTI` / `YÖNLENDİR` → `in_transit`; diğerleri `unknown`. Ham durum olarak açıklamanın kendisi kullanılır.

Genel durum, son hareket dağıtıma çıkışı, başarısız teslimatı veya iadeyi gösteriyorsa ve durum kodu henüz bunu yansıtmıyorsa (`picked_up`, `in_transit`, `out_for_delivery`, `unknown`) son hareketin durumuyla netleştirilir. Durum kodu eşlenemezse son hareketin durumu kullanılır.

## 6. Tasarım Kararları

1. **Referans anahtarı:** `referenceId` entegrasyon kodu (`IntegrationCode`), sevk irsaliye numarası ve fatura numarası olarak gönderilir. İptal ve takip entegrasyon koduyla yapılır.
2. **Yalnızca sipariş servisi:** Takip için WCF sorgu servisi (`GetQueryJSON`) yerine sipariş servisindeki `GetCargoInfo` + `GetCargoTransaction` seçildi. Gerekçe: bu operasyonlar entegrasyon koduyla (`referenceId`) çalışır ve parametreleri Aras'ın tanım sayfalarıyla doğrulandı. `GetQueryJSON` ise yalnızca takip numarasıyla sorgu yapar (sorgu tipi `1`/`9`), yanıtı ikinci kez çözülmesi gereken bir metindir ve şifreyi XML metni içinde taşıdığı için anahtar bazlı log maskelemesi uygulanamaz.
3. **Arama yalnızca `referenceId` ile:** Yalnızca `trackingNumber` verilirse `VALIDATION_FAILED` döner (Yurtiçi ile aynı).
4. **Takip akışı:** Önce `GetCargoInfo`. Satır yoksa `GetOrderWithIntegrationCode` ile siparişin varlığı denetlenir: varsa `created`, yoksa `CARGO_SHIPMENT_NOT_FOUND`. Satır varsa hareketler `GetCargoTransaction` ile alınır. Her durumda en fazla iki istek yapılır.
5. **Ödeme tipi gönderi başınadır:** Yurtiçi'nden farklı olarak Aras tek hesapta `PayorTypeCode` alanını kabul eder; konfigürasyonda ödeme tipi yoktur.
6. **Gönderen bilgisi:** Aras göndereni web servis hesabından (veya `SenderAccountAddressId`) alır. `sender` alanı gönderilmez.
7. **Kapıda ödeme desteklenmiyor:** `IsCod`, `CodAmount`, `CodCollectionType`, `CodBillingType` alanları WSDL'de var, ancak değerlerin anlamı (tahsilat tipi kodları, tutar biçimi) doğrulanamadı. `cashOnDelivery` yeteneği bildirilmez; istek ağa çıkmadan `PROVIDER_CAPABILITY_NOT_SUPPORTED` döner.
8. **İptal tekrar edilebilirliği:** Aras'ın "zaten iptal" kodu bilinmediğinden ikinci iptal başarı sayılmaz; Aras'ın yanıtı olduğu gibi döner (§4).
9. **Tekrar deneme:** Yalnızca sorgu operasyonları idempotent kabul edilir ve yeniden denenebilir. `SetOrder` ve `CancelDispatch` yeniden denenmez.
10. **Hassas veri:** Şifre hem `Order.Password` hem `password` parametresinde gider. Core'daki XML etiket maskelemesi her iki adı da (büyük/küçük harf duyarsız) maskeler; bu bir testle doğrulanır.
11. **Ortak SOAP taşıması:** Yurtiçi ve Aras'taki SOAP çağrı, Fault ve şema doğrulama mantığı core'a `callSoapOperation` olarak taşındı (CLAUDE.md §4: tek doğruluk kaynağı).
