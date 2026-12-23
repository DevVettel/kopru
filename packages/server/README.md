<img src="https://raw.githubusercontent.com/DevVettel/kopru/main/docs/assets/logo.svg" alt="Köprü logosu" width="120" align="right">

# @kopru/server

Köprü'nün JSON/REST sunucusu. Ödeme ve kargo sağlayıcılarını dilden bağımsız bir HTTP API'si olarak sunar. Böylece PHP, Python, Go ya da başka bir dilde yazılmış uygulamalar da Köprü'yü kullanabilir. Bearer API anahtarı, `Idempotency-Key`, OpenAPI 3.1 dokümanı, sağlayıcı bildirim (webhook) uçları, `kopru-server` CLI'ı ve Docker imajı içerir.

> [!WARNING]
> Köprü `0.x` sürümlerinde. REST sözleşmesi `/v1` altında sürümlenir, ancak `0.x` boyunca küçük sürümler arasında değişebilir.

## Kurulum

Sunucu, kullanılacak sağlayıcı paketleriyle birlikte kurulur. Sağlayıcılar `peerDependency`'dir, sunucu hiçbirini zorunlu olarak getirmez:

```bash
pnpm add @kopru/server @kopru/core @kopru/iyzico @kopru/yurtici
```

Node.js 22 ya da üzeri gerekir.

## Hızlı Başlangıç (CLI)

```bash
export KOPRU_SERVER_API_KEYS="$(openssl rand -hex 32)"
export KOPRU_PAYMENT_PROVIDER=iyzico
export KOPRU_IYZICO_API_KEY=...
export KOPRU_IYZICO_SECRET_KEY=...
export KOPRU_IYZICO_SANDBOX=true

npx kopru-server --port 3000
```

```bash
curl -X POST http://127.0.0.1:3000/v1/payments/installments/query \
  -H "Authorization: Bearer $KOPRU_SERVER_API_KEYS" \
  -H "Content-Type: application/json" \
  -d '{ "bin": "552879", "amount": { "value": 10000, "currency": "TRY" } }'
```

Sunucu varsayılan olarak yalnızca `127.0.0.1` adresini dinler. Dışarıya açmak için `--host 0.0.0.0` verilir; Docker imajı bunu kendisi yapar.

## Uçlar

| Yöntem   | Yol                                    | Açıklama                                  | Kimlik doğrulama | `Idempotency-Key` |
| -------- | -------------------------------------- | ----------------------------------------- | ---------------- | ----------------- |
| `POST`   | `/v1/payments/charge`                  | Karttan tek adımda tahsilat (Non-3DS)     | Bearer           | ✅                |
| `POST`   | `/v1/payments/3ds/init`                | 3D Secure akışını başlatır                | Bearer           | —                 |
| `POST`   | `/v1/payments/3ds/complete`            | Banka callback verisiyle ödemeyi tamamlar | Bearer           | ✅                |
| `POST`   | `/v1/payments/refunds`                 | Tam veya kısmi iade                       | Bearer           | ✅                |
| `POST`   | `/v1/payments/installments/query`      | BIN ve tutara göre taksit seçenekleri     | Bearer           | —                 |
| `POST`   | `/v1/payments/notifications/:provider` | Sağlayıcı bildirimi (webhook)             | Sağlayıcı imzası | —                 |
| `POST`   | `/v1/cargo/shipments`                  | Gönderi oluşturur (`201`)                 | Bearer           | ✅                |
| `DELETE` | `/v1/cargo/shipments/:id`              | Gönderiyi iptal eder                      | Bearer           | ✅                |
| `GET`    | `/v1/cargo/shipments/:id/tracking`     | Gönderi durumu ve hareket geçmişi         | Bearer           | —                 |
| `GET`    | `/health`                              | Canlılık kontrolü                         | —                | —                 |
| `GET`    | `/ready`                               | Hazırlık kontrolü (kapanırken `503`)      | —                | —                 |
| `GET`    | `/openapi.json`                        | OpenAPI 3.1 dokümanı                      | —                | —                 |

İstek ve yanıt gövdeleri `@kopru/core` şemalarının aynısıdır. Tutarlar her zaman **kuruş cinsinden tam sayıdır** (`{ "value": 1050, "currency": "TRY" }` = 10,50 TL). Gönderi uçlarında `:id` varsayılan olarak gönderi referansıdır; `?by=trackingNumber` ile takip numarası olarak yorumlanır.

Yapılandırılmamış bir alanın (örn. yalnızca kargo sağlayıcısı varken ödeme) uçları `404 SERVER_NOT_FOUND` döner. Sağlayıcının desteklemediği bir işlem `501 PROVIDER_CAPABILITY_NOT_SUPPORTED` döner.

## Hata Zarfı

Tüm hatalar aynı JSON zarfıyla döner. `requestId`, `X-Request-Id` yanıt başlığıyla aynıdır:

```json
{
  "error": {
    "code": "PAYMENT_INSUFFICIENT_FUNDS",
    "category": "payment",
    "message": "Kart limiti yetersiz, yetersiz bakiye",
    "userMessage": "Kartınızın bakiyesi yetersiz.",
    "retryable": false,
    "provider": "iyzico",
    "providerCode": "10051"
  },
  "requestId": "req_5f2c..."
}
```

`userMessage` son kullanıcıya gösterilebilir. `message` geliştirici içindir; sağlayıcı hatalarında sağlayıcının kendi mesajını taşıyabilir.

| Kategori / kod                                                      | HTTP |
| ------------------------------------------------------------------- | ---- |
| `SERVER_MALFORMED_REQUEST` (JSON olmayan gövde, geçersiz başlık)    | 400  |
| `SERVER_UNAUTHORIZED`, `WEBHOOK_SIGNATURE_INVALID`                  | 401  |
| `payment` (kart reddi, yetersiz bakiye…)                            | 402  |
| `SERVER_NOT_FOUND`, `CARGO_SHIPMENT_NOT_FOUND`                      | 404  |
| `CARGO_CANCELLATION_NOT_ALLOWED`, `IDEMPOTENCY_REQUEST_IN_PROGRESS` | 409  |
| `SERVER_PAYLOAD_TOO_LARGE`                                          | 413  |
| `validation`, `cargo`, `IDEMPOTENCY_KEY_CONFLICT`                   | 422  |
| `config`, `server`                                                  | 500  |
| `PROVIDER_CAPABILITY_NOT_SUPPORTED`                                 | 501  |
| `provider`, `network`                                               | 502  |
| `NETWORK_TIMEOUT`                                                   | 504  |

Eşleme `CATEGORY_HTTP_STATUS` ve `CODE_HTTP_STATUS` tablolarında tek yerde tanımlıdır ve paketten export edilir.

## Kimlik Doğrulama

`/v1/*` uçları `Authorization: Bearer <anahtar>` başlığı ister. Anahtarlar en az 16 karakterdir ve `KOPRU_SERVER_API_KEYS` ile virgülle ayrılarak verilir. Birden çok anahtar tanımlanabilir, bu sayede anahtarlar kesintisiz değiştirilebilir. Anahtar tanımlanmadan sunucu başlamaz.

Anahtarlar bellekte yalnızca SHA-256 özeti olarak tutulur ve sabit zamanlı karşılaştırılır. Loglarda anahtarın kendisi değil, özetinden türetilen `apiKeyId` görünür.

`--insecure-no-auth` (programatik API'de `insecureNoAuth: true`) kimlik doğrulamayı kapatır. **Yalnızca yerel geliştirme içindir**; sunucu başlarken uyarı loglanır.

## Idempotency-Key

`3ds/init` dışındaki yazma uçları `Idempotency-Key` başlığını kabul eder (1–255 karakter, boşluksuz yazdırılabilir ASCII). Ağ hatasından sonra isteği aynı anahtarla tekrar göndermek, işlemin iki kez yapılmasını önler:

| Durum                                  | Yanıt                                                             |
| -------------------------------------- | ----------------------------------------------------------------- |
| İlk istek                              | İşlem yapılır, yanıt kaydedilir                                   |
| Aynı anahtar + aynı istek              | Kayıtlı yanıt (hata yanıtı da dahil), `Idempotent-Replayed: true` |
| Aynı anahtar + farklı gövde veya sorgu | `422 IDEMPOTENCY_KEY_CONFLICT`                                    |
| İlk istek hâlâ sürerken                | `409 IDEMPOTENCY_REQUEST_IN_PROGRESS` (`retryable: true`)         |

Anahtarlar API anahtarı ve uç bazında ayrıdır. Kayıtlar varsayılan olarak 24 saat tutulur (`KOPRU_SERVER_IDEMPOTENCY_TTL_SECONDS`).

Varsayılan depo bellek içidir, bu yüzden tek bir sunucu örneği için uygundur. Birden çok örnek çalışıyorsa paylaşılan bir depo (örn. Redis) `IdempotencyStore` arayüzüyle uygulanıp `createServer({ idempotencyStore })` ile verilir. `begin` işlemi atomik olmalıdır ([ADR-0009](../../docs/adr/0009-idempotency-store.md)). Redis örneği ve tekrar deneme kuralları: [REST sunucusu rehberi](../../docs/guides/rest-server.md).

> [!NOTE]
> `3ds/init` yanıtı kart verisi taşıyabilir (örn. PayTR). Bu yüzden depoya hiç yazılmaz ve bu uçta `Idempotency-Key` yok sayılır. Başlatma para çekmez, tekrarlanması güvenlidir.

## Sağlayıcı Bildirimleri (Webhook)

Sağlayıcı panelinde bildirim adresi olarak `https://<sunucu>/v1/payments/notifications/<sağlayıcı>` verilir (örn. `/v1/payments/notifications/paytr`). Bu uç API anahtarı istemez. İstek sağlayıcının imzasıyla doğrulanır, geçersiz imza `401 WEBHOOK_SIGNATURE_INVALID` alır. Yanıt, sağlayıcının beklediği onaydır (PayTR için düz metin `OK`).

Doğrulanmış bildirimi işlemek için programatik API'de `onPaymentNotification` verilir. Bu fonksiyon hata fırlatırsa sağlayıcıya `500` dönülür ve sağlayıcı bildirimi yeniden dener. CLI ile çalışırken bildirimler doğrulanır, yalnızca loglanır ve sağlayıcıya başarılı yanıt dönülür; bildirimlere ihtiyacınız varsa sunucuyu programatik olarak başlatın. Ayrıntılar: [Webhook rehberi](../../docs/guides/webhooks.md).

## Konfigürasyon

Ayarlar ortam değişkenlerinden ve çalışma dizinindeki `kopru.config.json` dosyasından (veya `--config` / `KOPRU_CONFIG` ile verilen yoldan) okunur. **Ortam değişkenleri dosyayı ezer.** Hatalı konfigürasyonda sunucu başlamaz, hangi alanın hatalı olduğu belirtilir.

| Ortam değişkeni                        | Dosyadaki alan                    | Varsayılan  |
| -------------------------------------- | --------------------------------- | ----------- |
| `KOPRU_SERVER_API_KEYS`                | `server.apiKeys`                  | — (zorunlu) |
| `KOPRU_SERVER_PORT`                    | `server.port`                     | `3000`      |
| `KOPRU_SERVER_HOST`                    | `server.host`                     | `127.0.0.1` |
| `KOPRU_SERVER_IDEMPOTENCY_TTL_SECONDS` | `server.idempotencyTtlSeconds`    | `86400`     |
| `KOPRU_SERVER_BODY_LIMIT_BYTES`        | `server.bodyLimitBytes`           | `1048576`   |
| `KOPRU_PAYMENT_PROVIDER`               | `payment.provider`                | —           |
| `KOPRU_CARGO_PROVIDER`                 | `cargo.provider`                  | —           |
| `KOPRU_<SAĞLAYICI>_<ALAN>`             | `payment.config` / `cargo.config` | —           |

Sağlayıcı ayarları sağlayıcı kimliğinden türetilen ön ekle verilir. Alan adı camelCase'e çevrilir, `true`/`false` değerleri boolean olur:

```bash
KOPRU_IYZICO_API_KEY=...        # → { apiKey: '...' }
KOPRU_IYZICO_SECRET_KEY=...     # → { secretKey: '...' }
KOPRU_IYZICO_SANDBOX=true       # → { sandbox: true }
KOPRU_ARAS_CUSTOMER_CODE=...    # → { customerCode: '...' }
```

Sağlayıcı konfigürasyonu her sağlayıcının kendi Zod şemasıyla doğrulanır. Alanlar için ilgili sağlayıcının README'sine bakılmalıdır.

Örnek `kopru.config.json`:

```json
{
  "server": { "port": 3000, "idempotencyTtlSeconds": 86400 },
  "payment": { "provider": "paytr", "config": { "merchantId": "123456", "testMode": true } },
  "cargo": { "provider": "yurtici" }
}
```

Gizli değerler (API anahtarları, `secretKey`, `merchantKey`, şifreler) dosyaya değil ortam değişkenlerine yazılmalıdır.

Sağlayıcı paketi `@kopru/<sağlayıcı>` adıyla dinamik olarak yüklenir. Köprü dışı bir sağlayıcı için dosyada `package` (paket adı) ve `export` (fabrika fonksiyonunun adı) verilebilir.

## Docker

İmaj `0.2.0` sürümünden itibaren GitHub Container Registry'de `linux/amd64` ve `linux/arm64` için yayımlanır. Yerleşik sağlayıcıların tümünü içerir ve root olmayan `node` kullanıcısıyla çalışır:

```bash
docker run --rm -p 3000:3000 \
  -e KOPRU_SERVER_API_KEYS=... \
  -e KOPRU_CARGO_PROVIDER=yurtici \
  -e KOPRU_YURTICI_USERNAME=... \
  -e KOPRU_YURTICI_PASSWORD=... \
  ghcr.io/devvettel/kopru-server:0.2.0
```

Etiket `@kopru/server` sürümüdür ve yayımlandıktan sonra değişmez; `latest` son sürümü gösterir. İmajı depo kökünden kendiniz de derleyebilirsiniz: `docker build -f packages/server/Dockerfile -t kopru-server .`

İmaj `0.0.0.0:3000` adresini dinler ve `/health` ucuyla `HEALTHCHECK` tanımlar. `SIGTERM` geldiğinde düzgün kapanır: `/ready` `503` dönmeye başlar, açık istekler tamamlanır. Konfigürasyon dosyası `/app/kopru.config.json` yoluna bağlanabilir (`-v ./kopru.config.json:/app/kopru.config.json:ro`).

## Programatik Kullanım

`createServer` bir [Hono](https://hono.dev/) uygulaması döner. Bu uygulama `startServer` ile Node.js'te çalıştırılabilir ya da mevcut bir Hono/Fetch sunucusuna bağlanabilir:

```ts
import { iyzico } from '@kopru/iyzico';
import { createJsonLineLogger, startServer } from '@kopru/server';

const server = await startServer({
  payment: iyzico({ apiKey: IYZICO_API_KEY, secretKey: IYZICO_SECRET_KEY }),
  apiKeys: [KOPRU_API_KEY],
  port: 3000,
  logger: createJsonLineLogger((line) => process.stdout.write(`${line}\n`)),
  onPaymentNotification: async ({ notification }) => {
    await orders.markPaid(notification.orderId);
  },
});

process.once('SIGTERM', () => void server.stop());
```

## Loglar

`createJsonLineLogger` olayları zaman damgalı tek satırlık JSON olarak yazar. CLI bunları standart çıktıya, durum mesajlarını standart hataya yazar. Olay türleri şunlardır: `request` (yöntem, yol, durum, süre, `apiKeyId`, hata kodu), `upstream` (sağlayıcıya giden istek, maskelenmiş adres), `notification`, `error` ve `warning`.

İstek gövdesi, sorgu dizesi ve başlıklar **loglanmaz**. Kart numarası, CVC, API anahtarı, secret ve TCKN hiçbir olayda yer almaz. Köprü dışı istisnaların mesajı da loglanmaz, yalnızca türü yazılır.

## OpenAPI

`GET /openapi.json`, OpenAPI 3.1 dokümanını döner. Şemalar core'daki Zod şemalarından `z.toJSONSchema()` ile üretilir: istekler `input`, yanıtlar `output` modundadır ([ADR-0008](../../docs/adr/0008-openapi-from-zod.md)). Doküman programatik olarak `buildOpenApiDocument()` ile de alınabilir. İstemci kodu üretmek için (örn. `openapi-generator`) bu doküman kullanılabilir.

## Test

```bash
pnpm --filter @kopru/server test
```

Testler `@kopru/mock-server`'a karşı uçtan uca çalışır. OpenAPI dokümanı şema doğrulamasından ve snapshot testinden geçer. API sözleşmesindeki bilinçli bir değişiklikten sonra snapshot `pnpm --filter @kopru/server test -u` ile güncellenir.

## Lisans

MIT
