# PayTR API Notları (M9.0)

Bu dosya, `@kopru/paytr` uygulanmadan önce PayTR'nin güncel geliştirici dokümanından çıkarılan bilgileri ve verilen tasarım kararlarını özetler. Son kontrol: **2026-12-10**.

**Kaynaklar:** [dev.paytr.com](https://dev.paytr.com/) — Direkt API 1. ve 2. adım, İade API, BIN Sorgulama Servisi, Taksit Sorgulama (ve indirilebilir örnek kod/PDF), Durum Sorgu, Test Kart Bilgileri, Hata Kodları; karşılaştırma için iFrame API 2. adım.

---

## 1. Ortam ve Kimlik Doğrulama

- Tek kök adres: `https://www.paytr.com`. Ayrı bir sandbox yoktur; test işlemleri `test_mode=1` ile gönderilir (mağaza canlı moddayken test kartlarıyla deneme).
- Mağaza bilgileri: `merchant_id`, `merchant_key`, `merchant_salt`.
- Her istekte `paytr_token = base64( HMAC-SHA256( merchant_key, mesaj ) )`. Mesaj uç noktaya göre değişir (§3). Örnek kodlardaki PHP karşılığı `base64_encode(hash_hmac('sha256', $mesaj, $merchant_key, true))`.
- İstekler `application/x-www-form-urlencoded` POST, yanıtlar JSON'dur (`status`: `success` | `error` | `failed`; hatada `err_no` ve/veya `err_msg`).
- Token test vektörleri `openssl dgst -sha256 -hmac key -binary | base64` ile bağımsız olarak üretilmiştir (`test/auth.test.ts`).

## 2. Hangi API? → **Direkt API**

PayTR'nin iki ödeme API'si vardır:

| API        | Kart verisi                                                               | Köprü sözleşmesine uyum                                     |
| ---------- | ------------------------------------------------------------------------- | ----------------------------------------------------------- |
| iFrame API | PayTR'nin iframe'inde girilir; mağaza kart bilgisini hiç görmez           | `ThreeDSInitRequest.card` zorunlu olduğundan uymaz          |
| Direkt API | Mağazanın formunda girilir, **tarayıcıdan doğrudan** PayTR'ye POST edilir | `initThreeDS` → `redirect` (POST) eylemiyle birebir taşınır |

Karar: Direkt API. iFrame API, kart verisi almayan bir sözleşme değişikliği (Faz 3+ değerlendirmesi) gerektirir.

## 3. Kullanılan Uç Noktalar

| İşlem            | Uç nokta                      | Token mesajı                                                                                                                                       |
| ---------------- | ----------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------- |
| Ödeme formu      | `POST /odeme` (tarayıcıdan)   | `merchant_id + user_ip + merchant_oid + email + payment_amount + payment_type + installment_count + currency + test_mode + non_3d + merchant_salt` |
| Bildirim (gelen) | Panelde tanımlı Bildirim URL  | `hash = base64(HMAC(merchant_key, merchant_oid + merchant_salt + status + total_amount))`                                                          |
| Durum sorgu      | `POST /odeme/durum-sorgu`     | `merchant_id + merchant_oid + merchant_salt`                                                                                                       |
| İade             | `POST /odeme/iade`            | `merchant_id + merchant_oid + return_amount + merchant_salt`                                                                                       |
| BIN sorgu        | `POST /odeme/api/bin-detail`  | `bin_number + merchant_id + merchant_salt`                                                                                                         |
| Taksit oranları  | `POST /odeme/taksit-oranlari` | `merchant_id + request_id + merchant_salt`                                                                                                         |

### Ödeme formu (Direkt API 1. adım)

- Kart verisi içerdiği için form **yalnızca PayTR'ye**, alıcının tarayıcısından POST edilmelidir.
- `payment_amount` nokta ayraçlı ondalık metindir (`"10.50"`); kuruş değildir.
- `installment_count`: tek çekimde `0`, taksitte `2`–`12` (`1` listede yoktur).
- `currency`: `TL`, `USD`, `EUR` (USD/EUR için PayTR onayı gerekir). Boşsa `TL`.
- `card_type`: taksitte kartın programı (`world`, `bonus`, `axess` …); BIN sorgusundaki `brand`.
- Zorunlu alıcı alanları: `user_ip`, `email`, `user_name`, `user_address`, `user_phone`, `user_basket` (`[[ad, birim fiyat, adet], …]` JSON).
- `merchant_oid`: en fazla 64 karakter, **yalnızca harf ve rakam**.
- 3DS sonrası başarıda tarayıcı `merchant_ok_url`'e veri olmadan, hatada `merchant_fail_url`'e `fail_message` ile döner. Doküman siparişin bu yönlendirmeyle değil, bildirimle kesinleştirilmesini ister.
- `non_3d=1` + `sync_mode=1` (Non-3D yetkisi gerekir) JSON döner: `status` = `success` | `failed` | `wait_callback`, `msg`. Hata kodu yoktur.

### Bildirim (Direkt API 2. adım)

Alanlar: `merchant_oid`, `status` (`success` | `failed`), `total_amount`, `hash`, `failed_reason_code`, `failed_reason_msg`, `test_mode`, `payment_type` (`card` | `eft`), `currency`, `payment_amount`, `installment_count`.

- Yanıt gövdesi tam olarak düz metin `OK` olmalıdır; aksi halde PayTR bildirimi tekrarlar ve sipariş panelde "Devam Ediyor" kalır. Aynı bildirim birden çok kez gelebilir.
- `payment_amount` 100 ile çarpılmış sipariş tutarıdır (34,56 → `3456`). **İmzaya dahil değildir.**
- `total_amount` imzaya dahildir; başarısızlıkta `0`. iFrame API dokümanı bunu "müşteriden tahsil edilen toplam, 100 ile çarpılmış, vade farkı dahil" olarak tanımlar; Direkt API sayfası birimi belirtmez (bkz. §5).

`failed_reason_code` → Köprü:

| Kod | Anlam                          | Köprü                               |
| --- | ------------------------------ | ----------------------------------- |
| 0   | Değişken (örn. yetersiz limit) | `PAYMENT_CARD_DECLINED`             |
| 1   | Kimlik doğrulama yapılmadı     | `PAYMENT_THREEDS_FAILED`            |
| 2   | Kimlik doğrulama başarısız     | `PAYMENT_THREEDS_FAILED`            |
| 3   | Güvenlik kontrolü onay vermedi | `PAYMENT_FRAUD_SUSPECTED`           |
| 6   | Müşteri vazgeçti / süre doldu  | `PAYMENT_THREEDS_FAILED`            |
| 8   | Karta taksit yapılamaz         | `PAYMENT_INSTALLMENT_NOT_AVAILABLE` |
| 9   | Bu kartla işlem yetkisi yok    | `PAYMENT_CARD_DECLINED`             |
| 10  | 3D Secure kullanılmalı         | `PAYMENT_THREEDS_FAILED`            |
| 11  | Güvenlik uyarısı (fraud)       | `PAYMENT_FRAUD_SUSPECTED`           |
| 99  | Teknik entegrasyon hatası      | `PROVIDER_UNEXPECTED_RESPONSE`      |
| —   | Diğer                          | `PROVIDER_UNEXPECTED_RESPONSE`      |

### Durum sorgu

Başarılı yanıt: `payment_amount` (virgül ayraçlı olabilir: `"10,8"`), `payment_total`, `payment_date` (`YYYY-MM-DD hh:mm:ss`), `currency` (`TL` veya `TRY`), `taksit`, `kart_marka`, `masked_pan`, `returns[]` (`return_amount` …). Hatalar: `001` geçersiz istek/pasif mağaza, `002` geçersiz `merchant_oid`, `003` geçersiz token, `004` işlem yok veya başarılı ödeme yok.

### İade

`return_amount` nokta ayraçlı ondalıktır; kısmi iade desteklenir. Başarıda `merchant_oid`, `return_amount`, `is_test`, (gönderildiyse) `reference_no`; iade için ayrı kimlik dönmez. `status: "failed"` sipariş bulunamadığını gösterir.

| `err_no` | Anlam                                                                   | Köprü                                       |
| -------- | ----------------------------------------------------------------------- | ------------------------------------------- |
| 000      | Servis geçici olarak kilitli                                            | `PROVIDER_UNAVAILABLE` (tekrar denenebilir) |
| 001      | Geçersiz istek / pasif mağaza                                           | `PROVIDER_AUTHENTICATION_FAILED`            |
| 002, 003 | Geçersiz `merchant_oid` / `return_amount`                               | `VALIDATION_FAILED`                         |
| 004      | Geçersiz token                                                          | `PROVIDER_AUTHENTICATION_FAILED`            |
| 005–011  | Ödeme yok, bildirilmemiş, tutar aşımı, bakiye yetersiz, 1 yıldan eski … | `PAYMENT_REFUND_FAILED`                     |

Dokümandaki örnek yanıt tutar aşımı için `006`, hata tablosu `009` gösterir; ikisi de `PAYMENT_REFUND_FAILED`'e eşlenir.

### BIN sorgu

Başarıda `cardType` (`credit` | `debit`), `businessCard` (`y` | `n`), `bank`, `brand` (programa dahil değilse `none` → taksit yapılamaz), `schema` (`VISA`, `MASTERCARD`, `AMEX`, `TROY`, `OTHER`), `bankCode`, `allow_non3d`. Tanınmayan BIN (örn. yurt dışı kartı) `status: "failed"`.

### Taksit oranları

`request_id` (en fazla 32 karakter, her istekte benzersiz), yanıtta `max_inst_non_bus` (ticari olmayan kartlarda en fazla taksit, metin) ve `oranlar` (kart programı → oranlar). Doküman oranların günlük değişebileceğini söyler.

## 4. Test Kartları

| Kart                  | Not        |
| --------------------- | ---------- |
| `4355 0843 5508 4358` | Visa       |
| `5406 6754 0667 5403` | Mastercard |
| `9792 0303 9444 0796` | Troy       |

Kart sahibi `PAYTR TEST`, son kullanma herhangi bir gelecek tarih (örn. `12/30`), CVV `000`. Mock'taki banka/program eşlemesi (World/Bonus/Troy debit) Köprü'nün seçimidir.

## 5. Doğrulanamayan Varsayımlar

1. **`oranlar` iç yapısı:** Doküman, PDF ve örnek kodlar kart programı nesnelerinin içini göstermez. Anahtarların `taksit_N` (N = 2…12), değerlerin yüzde oran (sayı veya metin) olduğu varsayılır. Tanınmayan anahtarlar ve geçersiz değerler atlanır.
2. **Toplam formülü:** Dokümanda yoktur. `toplam = tutar + yuvarla(tutar × oran / 100)` kullanılır ve vade farkının alıcıya yansıtıldığı varsayılır. Aylık taksit `yuvarla(toplam / N)`'dir; kuruş farkı olabilir.
3. **Bildirimde `total_amount` birimi:** iFrame dokümanına göre 100 ile çarpılmış ve vade farkı dahildir; Direkt API'de de aynı olduğu varsayılır.
4. **Durum sorgunun zamanlaması:** Tarayıcı `merchant_ok_url`'e döndüğünde durum sorgunun ödemeyi başarılı göstereceği varsayılır. Henüz göstermiyorsa `completeThreeDS` `PAYMENT_THREEDS_FAILED` (`004`) döner; kesin sonuç bildirimle gelir.
5. **Banka kartında taksit:** Banka kartlarının (debit) taksit yapamadığı varsayılır (Türkiye'de genel kural); BIN yanıtında programı olsa bile yalnızca tek çekim döner.

Sandbox/canlı mağaza bilgisi olmadığından paket yalnızca mock server'a karşı denenmiştir.

## 6. Tasarım Kararları

1. **`charge` (non-3DS) desteklenmez:** Non-3D yetkisi mağazaya özel açılır; `sync_mode` yanıtı hata kodu taşımaz (`msg` serbest metin) ve `wait_callback` ara durumu `ChargeResult`'a sığmaz. Yetenek bildirilmez; `charge` ağ isteği yapılmadan `PROVIDER_CAPABILITY_NOT_SUPPORTED` döner.
2. **`initThreeDS` ağ isteği yapmaz (tek çekimde):** Sonuç `{ type: 'redirect', method: 'POST', url: 'https://www.paytr.com/odeme', fields }` eylemidir. `fields` kart numarası ve CVV içerir; uygulama bunu yalnızca tarayıcıya otomatik gönderilen bir form olarak basmalı, **loglamamalı ve saklamamalıdır.** Taksitli ödemede `card_type` için önce BIN sorgusu yapılır; taksite uygun olmayan kartta `PAYMENT_INSTALLMENT_NOT_AVAILABLE` döner.
3. **`completeThreeDS` durum sorgusuyla kesinleşir:** `merchant_ok_url` ve `merchant_fail_url`, `callbackUrl`'e `merchant_oid` sorgu parametresi eklenerek üretilir. Callback'ten yalnızca hangi siparişin sorgulanacağı alınır; tutar, taksit ve kart bilgisi sunucudan sunucuya durum sorgudan gelir. Callback değiştirilebileceği için uygulama dönen `orderId`'yi kendi oturumundaki siparişle karşılaştırmalıdır. Kesin ve ayrıntılı sonuç (başarısızlık nedeni dahil) bildirimdir; `completeThreeDS` başarısız ödemede neden ayırt etmeden `PAYMENT_THREEDS_FAILED` döner.
4. **`transactionId` = `merchant_oid`:** PayTR ayrı bir işlem kimliği vermez; durum sorgu ve iade sipariş numarasıyla yapılır. Bu yüzden `orderId` yalnızca harf/rakam içermelidir; aksi halde ağ isteği yapılmadan `VALIDATION_FAILED`.
5. **İade:** Önce durum sorgu yapılır; kalan tutar = `payment_amount` − `returns` toplamı. Tutarsız iade kalanın tamamını iade eder; kalanı aşan tutar ve iade edilmiş ödeme ağ isteği yapılmadan `PAYMENT_REFUND_FAILED`, farklı para birimi `VALIDATION_FAILED`. Her istekte rastgele `reference_no` (32 hane hex) gönderilir ve `refundId` olarak döner. Vade farkı iadesi kapsam dışıdır; sınır sipariş tutarıdır.
6. **Taksit sorgusu:** Yalnızca TRY. 7 haneli BIN'in ilk 6 hanesi gönderilir. Taksite uygun olmayan kartta oran servisi çağrılmaz. Ticari olmayan kartlarda `max_inst_non_bus` sınırı uygulanır, en fazla 12. Tek çekim her zaman sonuçtadır. Oranlar her sorguda yeniden alınır (global durum yasağı); önbellek uygulamanın sorumluluğundadır.
7. **Bildirim:** Gövde form olarak çözülür; `hash` yoksa veya uyuşmazsa `WEBHOOK_SIGNATURE_INVALID`. Tutar imzalı `total_amount`'tan alınır; imzasız `payment_amount` kullanılmaz. `success` → `succeeded`, `failed` → `failed`, diğerleri `pending`. Yanıt düz metin `200 OK`'tir.
8. **Tekrar deneme:** Yalnızca okuma servisleri (durum sorgu, BIN, oranlar) yeniden denenebilir; iade denenmez.
9. **Hata eşleme servise özgüdür:** Aynı `err_no` farklı servislerde farklı anlama gelir (örn. `004`: iadede geçersiz token, durum sorguda işlem yok). Eşleme servis ve işlem bağlamına göre yapılır (`mapPaytrError`).
