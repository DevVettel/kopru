<img src="https://raw.githubusercontent.com/DevVettel/kopru/main/docs/assets/logo.svg" alt="Köprü logosu" width="120" align="right">

# @kopru/paytr

Köprü'nün [PayTR](https://www.paytr.com/) ödeme sağlayıcısı. PayTR Direkt API'sini `@kopru/core` ödeme sözleşmesinin arkasına yerleştirir: 3D Secure, tam/kısmi iade, BIN bazlı taksit sorgusu ve bildirim (Bildirim URL) doğrulaması tek bir standart API ile yapılır.

> [!WARNING]
> Köprü `0.x` sürümlerinde. API, küçük (minor) sürümler arasında değişebilir. PayTR'ye karşı henüz uçtan uca denenmedi; testler mock server'a karşı çalışır. Doğrulanamayan varsayımlar [`NOTES.md`](./NOTES.md) §5'te listelenmiştir.

## Kurulum

```bash
pnpm add @kopru/core @kopru/paytr
```

Node.js 22 ya da üzeri gerekir.

## Yetenekler

| Yetenek              | Destek | Not                                                                                |
| -------------------- | ------ | ---------------------------------------------------------------------------------- |
| `charge`             | ❌     | Non-3DS tahsilat desteklenmez (bkz. [Bilinen Sınırlamalar](#bilinen-sınırlamalar)) |
| `threeDS`            | ✅     | `initThreeDS` (tarayıcı formu) + `completeThreeDS` (durum sorgu)                   |
| `refund`             | ✅     | Tam iade (kalan tutarın tamamı)                                                    |
| `refund.partial`     | ✅     | Tutar bazlı iade; birden çok kez yapılabilir                                       |
| `installments`       | ✅     | 2–12 taksit; kart programı BIN sorgusuyla otomatik bulunur                         |
| `installments.query` | ✅     | `queryInstallments` — BIN + taksit oranları (yalnızca TRY)                         |
| `notifications`      | ✅     | `parseNotification` — `hash` imzalı Bildirim URL isteği                            |

Desteklenmeyen bir işlem ağ isteği yapılmadan `PROVIDER_CAPABILITY_NOT_SUPPORTED` döner.

## Konfigürasyon

```ts
import { createPaymentClient } from '@kopru/core';
import { paytr } from '@kopru/paytr';

const payments = createPaymentClient({
  provider: paytr({
    merchantId: process.env.PAYTR_MERCHANT_ID,
    merchantKey: process.env.PAYTR_MERCHANT_KEY,
    merchantSalt: process.env.PAYTR_MERCHANT_SALT,
    testMode: true,
  }),
});
```

| Alan                          | Varsayılan              | Açıklama                                                             |
| ----------------------------- | ----------------------- | -------------------------------------------------------------------- |
| `merchantId`                  | (zorunlu)               | Mağaza numarası (metin veya sayı)                                    |
| `merchantKey`, `merchantSalt` | (zorunlu)               | PayTR panelindeki mağaza parolası ve gizli anahtarı. Asla loglanmaz. |
| `testMode`                    | `false`                 | `true` ise ödemeler test işlemi olarak gönderilir (`test_mode=1`)    |
| `debug`                       | `false`                 | PayTR'nin ayrıntılı entegrasyon hatalarını açar (`debug_on=1`)       |
| `language`                    | `tr`                    | PayTR ödeme/hata sayfalarının dili (`tr` / `en`)                     |
| `baseUrl`                     | `https://www.paytr.com` | Kök adresi elle belirler (örn. mock server)                          |

PayTR'de ayrı bir sandbox ortamı yoktur. Hatalı konfigürasyon `ConfigurationError` fırlatır.

## PayTR'ye Özgü Kurallar

Aşağıdakiler eksik veya hatalıysa ağ isteği yapılmadan `VALIDATION_FAILED` döner; yer tutucu değer **gönderilmez.**

- `orderId` yalnızca harf ve rakam içerebilir (en fazla 64 karakter). PayTR'de `orderId` aynı zamanda işlem kimliğidir (`transactionId`).
- `buyer.ip`, `buyer.phone` ve adres (`billingAddress` veya `buyer.address`) zorunludur.
- En fazla 12 taksit.

`items` verilmezse sipariş tek kalemlik sepet olarak gönderilir.

## Kullanım

### 3D Secure

PayTR, kart bilgisi içeren formun mağaza sunucusundan değil **alıcının tarayıcısından** doğrudan PayTR'ye gönderilmesini ister. `initThreeDS` bu yüzden bir `redirect` (POST) eylemi döner:

```ts
// 1) Başlat: dönen alanları tarayıcıda otomatik gönderilen bir formla PayTR'ye POST edin.
const init = await payments.initThreeDS({
  orderId: 'S1001',
  amount: { value: 1050, currency: 'TRY' }, // 10,50 TL (kuruş cinsinden)
  card: { holderName: 'Ad Soyad', number: '4355084355084358', expiry: '12/30', cvc: '000' },
  buyer: {
    id: 'U-1',
    firstName: 'Ad',
    lastName: 'Soyad',
    email: 'ad@example.com',
    phone: '0532 000 00 00',
    ip: req.ip,
    address: { cityCode: '34', district: 'Kadıköy', addressLine: 'Örnek Sokak No: 1' },
  },
  callbackUrl: 'https://magaza.example/paytr/donus',
});
if (init.ok && init.value.action.type === 'redirect') {
  const { url, fields } = init.value.action;
  res.send(renderAutoSubmitForm(url, fields)); // alanları HTML'e kaçışlayarak yazın
}

// 2) PayTR tarayıcıyı callbackUrl?merchant_oid=S1001 adresine döndürür (başarıda GET, hatada POST).
app.all('/paytr/donus', async (req, res) => {
  const result = await payments.completeThreeDS({ payload: { ...req.query, ...req.body } });
  // result.ok → ödeme durum sorguyla doğrulandı; aksi halde PAYMENT_THREEDS_FAILED
});
```

> [!CAUTION]
> `action.fields` kart numarası ve CVV içerir. Yalnızca tarayıcıya giden forma yazın; **loglamayın, saklamayın, önbelleğe almayın.**

- `completeThreeDS` callback'ten yalnızca sipariş numarasını alır; sonuç sunucudan PayTR'ye yapılan **durum sorgusuyla** kesinleşir. Callback adresi değiştirilebileceği için dönen `orderId`'yi kendi oturumunuzdaki siparişle karşılaştırın.
- PayTR siparişin kesin sonucu için **bildirimi** esas alır; başarısızlık nedeni (`PAYMENT_CARD_DECLINED`, `PAYMENT_FRAUD_SUSPECTED` …) yalnızca bildirimde gelir. `completeThreeDS` başarısız ödemede nedeni ayırt etmeden `PAYMENT_THREEDS_FAILED` döner.
- Taksitli ödemede (`installments > 1`) kart programı BIN sorgusuyla bulunur; taksite uygun olmayan kartta `PAYMENT_INSTALLMENT_NOT_AVAILABLE` döner.

### Tam ve kısmi iade

```ts
// transactionId = orderId (PayTR merchant_oid)
const refund = await payments.refund({ transactionId: 'S1001' });
const partial = await payments.refund({
  transactionId: 'S1001',
  amount: { value: 250, currency: 'TRY' }, // 2,50 TL
});
```

Köprü önce durum sorguyla iade edilebilir kalan tutarı hesaplar (sipariş tutarı − önceki iadeler). Tutarsız iade kalanın tamamını iade eder; kalanı aşan tutar ağ isteği yapılmadan `PAYMENT_REFUND_FAILED` döner. `refundId`, Köprü'nün her iadede ürettiği `reference_no`'dur.

### Taksit sorgusu

```ts
const options = await payments.queryInstallments({
  bin: '43550843', // kartın ilk 6 veya 8 hanesi
  amount: { value: 10_000, currency: 'TRY' },
});
if (options.ok) {
  // options.value.cardFamily → 'world', options.value.options → [{ installments: 1, … }, …]
}
```

- BIN sorgusu ve mağazanın taksit oranları birleştirilir. Toplam `tutar + tutar × oran / 100` olarak hesaplanır (vade farkının alıcıya yansıtıldığı varsayılır).
- Ticari olmayan kartlarda taksit sayısı mağazanın `max_inst_non_bus` sınırıyla kısıtlanır. Banka kartları ve programa dahil olmayan kartlar yalnızca tek çekim alır.
- Tanınmayan BIN `PAYMENT_INVALID_CARD`, TRY dışı tutar ağ isteği yapılmadan `VALIDATION_FAILED` döner.
- PayTR oranların günlük değişebileceğini belirtir; Köprü her sorguda oranları yeniden alır. Gerekirse sonucu kendiniz önbelleğe alın.

### Bildirim (Bildirim URL) doğrulaması

Bildirim URL'i PayTR panelinde (Destek & Kurulum › Ayarlar) tanımlanır. Gövdeyi ayrıştırmadan ham metin olarak iletin:

```ts
app.post('/webhooks/paytr', express.text({ type: '*/*' }), async (req, res) => {
  const result = await payments.parseNotification({ body: req.body });
  if (!result.ok) return res.status(400).end(); // örn. WEBHOOK_SIGNATURE_INVALID
  const { notification, acknowledgement } = result.value;
  // notification.orderId, notification.status ('succeeded' | 'failed'), notification.amount
  res.status(acknowledgement.status).type(acknowledgement.contentType).send(acknowledgement.body);
});
```

- PayTR yanıtın tam olarak düz metin `OK` olmasını bekler; `acknowledgement` bunu döner. Başka bir yanıtta bildirim tekrarlanır.
- Aynı bildirim birden çok kez gelebilir; `orderId` + `status` ile tekilleştirin.
- `amount`, imzaya dahil olan `total_amount`'tır: müşteriden tahsil edilen toplam, **vade farkı dahil.** Sipariş tutarınızdan büyük olabilir.
- Başarısız bildirimde `failure.code` PayTR'nin `failed_reason_code` değerinden eşlenir (örn. `8` → `PAYMENT_INSTALLMENT_NOT_AVAILABLE`).

## Hata Eşleme

PayTR hata numaraları servise özgüdür; eşleme servis ve işlem bağlamına göre yapılır. Ham kod ve mesaj `providerCode` / `providerMessage` alanlarında korunur.

| PayTR                                 | Köprü                            |
| ------------------------------------- | -------------------------------- |
| İade `000`                            | `PROVIDER_UNAVAILABLE`           |
| İade `001`, `004`; durum `001`, `003` | `PROVIDER_AUTHENTICATION_FAILED` |
| İade `005`–`011`                      | `PAYMENT_REFUND_FAILED`          |
| Durum `004` (3DS tamamlamada)         | `PAYMENT_THREEDS_FAILED`         |
| BIN `status: failed`                  | `PAYMENT_INVALID_CARD`           |
| Bildirim `failed_reason_code`         | NOTES.md §3 tablosu              |

Tam tablo: [`src/errors.ts`](./src/errors.ts); dokümandan çıkarılan notlar ve tasarım kararları: [`NOTES.md`](./NOTES.md).

## Test

Testler gerçek PayTR'ye değil, [`@kopru/mock-server`](../mock-server/README.md) içindeki PayTR eklentisine karşı çalışır. Eklenti tüm token'ları doğrular; başarılı ödeme kartları PayTR'nin resmi test kartlarıyla aynıdır.

```ts
import {
  PAYTR_MOCK_MERCHANT_ID,
  PAYTR_MOCK_MERCHANT_KEY,
  PAYTR_MOCK_MERCHANT_SALT,
} from '@kopru/mock-server';

paytr({
  merchantId: PAYTR_MOCK_MERCHANT_ID,
  merchantKey: PAYTR_MOCK_MERCHANT_KEY,
  merchantSalt: PAYTR_MOCK_MERCHANT_SALT,
  baseUrl: `${mockUrl}/paytr`,
});
```

## Bilinen Sınırlamalar

- **Non-3DS tahsilat (`charge`) yok:** PayTR'de Non-3D yetkisi mağazaya özel açılır ve senkron yanıt hata kodu taşımaz.
- **iFrame API desteklenmez:** Kart verisini hiç almayan bu akış, core sözleşmesinde (kartsız 3DS başlatma) değişiklik gerektirir.
- Taksit oran tablosunun iç yapısı ve toplam formülü PayTR dokümanında yoktur; [`NOTES.md`](./NOTES.md) §5'teki varsayımlar sandbox ile doğrulanmalıdır.
- Vade farkının iadesi, kart saklama, ön provizyon ve pazaryeri (Platform Transfer) kapsam dışıdır.
