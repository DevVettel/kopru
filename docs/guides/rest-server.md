# REST Sunucusu Rehberi

`@kopru/server`, Köprü'yü dilden bağımsız bir JSON/REST servisi olarak çalıştırır. Bu rehber sunucuyu Docker ile ayağa kaldırmayı, yapılandırmayı, istemci tarafında güvenli tekrar denemeyi ve birden çok sunucu örneğiyle çalışmayı anlatır. Uçların, ortam değişkenlerinin ve hata kodlarının tam listesi [paketin README'sindedir](../../packages/server/README.md).

Çalışan örnek (`curl` ve `fetch`): [`examples/rest-client`](../../examples/rest-client). Hesap gerekmez:

```bash
pnpm example:rest
```

## Docker ile çalıştırma

İmaj `0.2.0` sürümünden itibaren GitHub Container Registry'de yayımlanır:

```bash
docker pull ghcr.io/devvettel/kopru-server:0.2.0
```

Üretimde `latest` yerine sürüm etiketi kullanın; sürüm etiketleri değişmez. Depodaki kodu denemek için imajı kendiniz derleyip aşağıdaki komutlarda onun adını verebilirsiniz: `docker build -f packages/server/Dockerfile -t kopru-server .`

Gizli değerleri komut satırına yazmak yerine bir ortam dosyasında tutun ve dosyayı sürüm kontrolüne eklemeyin:

```bash
# kopru.env
KOPRU_SERVER_API_KEYS=<openssl rand -hex 32 çıktısı>
KOPRU_PAYMENT_PROVIDER=iyzico
KOPRU_IYZICO_API_KEY=...
KOPRU_IYZICO_SECRET_KEY=...
KOPRU_IYZICO_SANDBOX=true
KOPRU_CARGO_PROVIDER=yurtici
KOPRU_YURTICI_USERNAME=...
KOPRU_YURTICI_PASSWORD=...
```

```bash
docker run --rm -p 127.0.0.1:3000:3000 --env-file kopru.env ghcr.io/devvettel/kopru-server:0.2.0
curl http://127.0.0.1:3000/ready
# {"status":"ready","providers":{"payment":"iyzico","cargo":"yurtici"}}
```

Sunucu TLS sonlandırmaz. İstek gövdelerinde kart verisi taşındığı için dışarıya açarken önüne HTTPS sağlayan bir ters vekil (nginx, Caddy, yük dengeleyici) koyun ve vekilin istek gövdelerini loglamadığından emin olun. Mümkünse yalnızca bildirim ucunu (`/v1/payments/notifications/*`) internete açın, diğer uçları iç ağda tutun.

> [!CAUTION]
> Kart numarası ve CVC alan her sistem PCI DSS kapsamına girer. Köprü kart verisini saklamaz ve loglamaz, ancak bu sizi kapsam dışına çıkarmaz.

### Sağlık kontrolleri

| Uç            | Ne zaman kullanılır                                                                      |
| ------------- | ---------------------------------------------------------------------------------------- |
| `GET /health` | Canlılık (liveness): süreç yanıt veriyor mu? İmajın `HEALTHCHECK`'i bunu kullanır        |
| `GET /ready`  | Hazırlık (readiness): trafik alabilir mi? `SIGTERM` geldikten sonra `503` dönmeye başlar |

`/ready` sağlayıcıya istek atmaz; sağlayıcının erişilebilir olduğunu göstermez.

## Konfigürasyon

Ayarlar ortam değişkenlerinden ve `kopru.config.json` dosyasından okunur, ortam değişkenleri dosyayı ezer. Gizli olmayan ayarları dosyada, gizli olanları ortam değişkenlerinde tutabilirsiniz:

```json
{
  "payment": { "provider": "paytr", "config": { "merchantId": "123456", "testMode": true } },
  "cargo": { "provider": "aras", "config": { "customerCode": "1000001" } }
}
```

```bash
docker run --rm -p 127.0.0.1:3000:3000 --env-file kopru.env \
  -v ./kopru.config.json:/app/kopru.config.json:ro \
  ghcr.io/devvettel/kopru-server:0.2.0
```

Sağlayıcı değiştirmek için istemci kodunda değişiklik gerekmez. Yine de sağlayıcıların yetenekleri farklıdır: PayTR `charge` işlemini desteklemez ve `501 PROVIDER_CAPABILITY_NOT_SUPPORTED` döner, ödeme 3D Secure uçlarıyla alınır.

## İstek atma

```bash
curl -X POST http://127.0.0.1:3000/v1/payments/refunds \
  -H "Authorization: Bearer $KOPRU_API_KEY" \
  -H "Content-Type: application/json" \
  -H "Idempotency-Key: S-1001-refund" \
  -d '{ "transactionId": "10000001", "amount": { "value": 2500, "currency": "TRY" } }'
```

- Tutarlar **kuruş cinsinden tam sayıdır**: `2500` = 25,00 TL.
- Başarısız yanıtlarda `error.code` alanına göre karar verin. `error.message` geliştirici içindir ve değişebilir; son kullanıcıya `error.userMessage` gösterin.
- Destek taleplerinde ve loglarda `X-Request-Id` değerini kullanın.
- Diğer diller için istemci kodu `GET /openapi.json` dokümanından üretilebilir.

### 3D Secure

1. `POST /v1/payments/3ds/init` çağrısına `callbackUrl` olarak **kendi uygulamanızın** adresini verin.
2. Dönen `action`'ı tarayıcıya iletin: `type: "html"` ise sayfayı gösterin, `type: "redirect"` ise `fields` alanlarını `url` adresine `method` ile gönderen bir form oluşturun. `fields` kart verisi içerebilir (PayTR); loglamayın ve saklamayın.
3. Tarayıcı `callbackUrl` adresinize döndüğünde sorgu ve form alanlarını birleştirip `POST /v1/payments/3ds/complete` ucuna `{ "payload": { ... } }` olarak gönderin. Sonuç GET ile de POST ile de gelebilir.
4. Dönen `orderId` ve `amount` değerlerini kendi sipariş kaydınızla karşılaştırın.

> [!NOTE]
> `3ds/init` yanıtı kart verisi taşıyabildiği için sunucu onu idempotency deposuna yazmaz ve bu uçta `Idempotency-Key` başlığını yok sayar. Başlatma tek başına para çekmez, tekrarlanması güvenlidir.

## Idempotency ve tekrar deneme

Ağ hatasında isteğin sunucuya ulaşıp ulaşmadığı bilinemez. `3ds/init` dışındaki yazma isteklerini `Idempotency-Key` ile gönderirseniz aynı isteği güvenle tekrarlayabilirsiniz.

- Anahtarı **işlemden** türetin (örn. `S-1001-refund-1`) ve isteği göndermeden önce kaydedin. Her denemede rastgele anahtar üretmek korumayı ortadan kaldırır.
- Aynı anahtarla gövdeyi değiştirmeyin; `422 IDEMPOTENCY_KEY_CONFLICT` alırsınız.

| Aldığınız sonuç                          | Ne yapmalı?                                                                                                   |
| ---------------------------------------- | ------------------------------------------------------------------------------------------------------------- |
| Yanıt yok (bağlantı koptu, zaman aşımı)  | **Aynı** anahtarla tekrar deneyin                                                                             |
| `409 IDEMPOTENCY_REQUEST_IN_PROGRESS`    | Kısa bir süre bekleyip **aynı** anahtarla tekrar deneyin                                                      |
| `402` (kart reddi vb.)                   | Kullanıcı başka kartla denerse bu yeni bir işlemdir: **yeni** anahtar                                         |
| `504 NETWORK_TIMEOUT`, `502` (sağlayıcı) | Sonuç belirsiz olabilir. Önce işlemi sağlayıcı panelinden veya bildirimden doğrulayın, sonra **yeni** anahtar |
| `500 SERVER_INTERNAL_ERROR`              | Yanıt kaydedilmez; işlemin durumunu doğruladıktan sonra tekrar deneyin                                        |

> [!IMPORTANT]
> Hata yanıtları da kaydedilir. `retryable: true` taşıyan bir `502` / `504` yanıtını aynı anahtarla tekrarlarsanız işlem yeniden denenmez, aynı kayıtlı hata döner. Bu bilinçli bir seçimdir: sağlayıcı zaman aşımına uğradığında tahsilat yapılmış olabilir.

Bu kuralları uygulayan küçük bir istemci: [`client.ts`](../../examples/rest-client/src/client.ts).

## Birden çok sunucu örneği

Varsayılan idempotency deposu bellek içidir. Birden çok örnek çalıştırıyorsanız aynı anahtar farklı örneklere düşebilir ve işlem iki kez yapılabilir. Bu durumda `IdempotencyStore` arayüzünü paylaşılan bir depoyla uygulayın ve sunucuyu programatik olarak başlatın. CLI ve hazır Docker imajı yalnızca bellek içi depoyu kullanır.

[ioredis](https://github.com/redis/ioredis) ile örnek:

```ts
import type { IdempotencyStore } from '@kopru/server';
import type { Redis } from 'ioredis';
import { z } from 'zod';

const RecordSchema = z.object({
  fingerprint: z.string(),
  response: z.object({ status: z.number(), contentType: z.string(), body: z.string() }).optional(),
});

export function createRedisIdempotencyStore(redis: Redis): IdempotencyStore {
  const redisKey = (key: string): string => `kopru:idempotency:${key}`;

  return {
    async begin(key, fingerprint, ttlMs) {
      for (;;) {
        // SET ... NX atomiktir: anahtarı aynı anda yalnızca bir sunucu alabilir.
        const value = JSON.stringify({ fingerprint });
        const acquired = await redis.set(redisKey(key), value, 'PX', ttlMs, 'NX');
        if (acquired === 'OK') return { state: 'acquired' };

        const existing = await redis.get(redisKey(key));
        if (existing === null) continue; // kayıt bu arada silindi; yeniden dene
        const record = RecordSchema.parse(JSON.parse(existing));
        return record.response === undefined
          ? { state: 'in_progress', fingerprint: record.fingerprint }
          : { state: 'completed', fingerprint: record.fingerprint, response: record.response };
      }
    },
    async complete(key, response, ttlMs) {
      // Kilidi yalnızca bu istek tuttuğu için okuma ve yazma arasında yarış yoktur.
      const existing = await redis.get(redisKey(key));
      if (existing === null) return;
      const { fingerprint } = RecordSchema.parse(JSON.parse(existing));
      await redis.set(redisKey(key), JSON.stringify({ fingerprint, response }), 'PX', ttlMs);
    },
    async release(key) {
      await redis.del(redisKey(key));
    },
  };
}
```

```ts
const server = await startServer({
  payment: iyzico({ apiKey, secretKey }),
  apiKeys: [kopruApiKey],
  hostname: '0.0.0.0',
  idempotencyStore: createRedisIdempotencyStore(new Redis(redisUrl)),
});
process.once('SIGTERM', () => void server.stop());
```

- Süreç işlem sırasında ölürse kilit süre dolana kadar kalır ve aynı anahtar `409` alır. İşlemin sonucunu sağlayıcıdan doğrulayın.
- Kayıtlar API yanıtlarını içerir. Redis'i iç ağda tutun ve erişimi kimlik doğrulamayla sınırlayın.
- Redis'in bellek dolduğunda kayıt silmeyecek şekilde (`noeviction`) yapılandırılması gerekir; silinen bir kayıt korumayı kaldırır.

Kararın gerekçesi: [ADR-0009](../adr/0009-idempotency-store.md).

## Sağlayıcı bildirimleri

PayTR ve iyzico ödeme sonucunu sunucunuza ayrıca bildirir. CLI ve hazır Docker imajı bildirimleri doğrular ama yalnızca loglar; siparişi güncellemek için programatik kullanım gerekir. Ayrıntılar: [Webhook rehberi](./webhooks.md).
