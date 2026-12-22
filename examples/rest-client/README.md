# Örnek: REST istemcisi

[`@kopru/server`](../../packages/server) REST API'sine `curl` ve `fetch` ile istek atan örnek. Sunucu, [`@kopru/mock-server`](../../packages/mock-server) üzerindeki iyzico ve Yurtiçi taklitlerine bağlanır. Sağlayıcı hesabı ya da kimlik bilgisi gerekmez.

## Çalıştırma

Depo kökünde:

```bash
pnpm install
pnpm example:rest
```

Bu komut mock server'ı ve REST sunucusunu boş portlarda başlatır, akışı çalıştırır ve ikisini de kapatır.

### curl ile

Paketler bir kez derlendikten sonra (`pnpm build`) bir terminalde sunucuyu açık tutun:

```bash
pnpm --filter @kopru/example-rest-client serve   # http://127.0.0.1:3000
```

Başka bir terminalde:

```bash
./examples/rest-client/curl.sh
```

`curl` 7.82 ya da üzeri gerekir (`--json`). Farklı bir sunucu için `KOPRU_URL` ve `KOPRU_API_KEY` ortam değişkenlerini verin.

## Akış

1. Kartın ilk altı hanesiyle taksit seçenekleri sorgulanır.
2. `Idempotency-Key` ile tahsilat yapılır.
3. Aynı istek aynı anahtarla tekrarlanır: kart ikinci kez çekilmez, kayıtlı yanıt `Idempotent-Replayed: true` başlığıyla döner.
4. Gönderi oluşturulur ve durumu sorgulanır.
5. Gönderi iptal edilir.
6. Ödeme iade edilir.

3D Secure tarayıcı gerektirdiği için bu örnekte yoktur; adımları [REST sunucusu rehberinde](../../docs/guides/rest-server.md#3d-secure) anlatılır.

## Dosyalar

| Dosya                                        | İçerik                                                                      |
| -------------------------------------------- | --------------------------------------------------------------------------- |
| [`src/client.ts`](./src/client.ts)           | İstemci: kimlik doğrulama, hata zarfı, aynı anahtarla güvenli tekrar deneme |
| [`src/flow.ts`](./src/flow.ts)               | Örnek akış                                                                  |
| [`curl.sh`](./curl.sh)                       | Aynı akışın `curl` karşılığı                                                |
| [`src/local-stack.ts`](./src/local-stack.ts) | Mock server + REST sunucusu; gerçekte yerini CLI veya Docker imajı alır     |
| [`src/serve.ts`](./src/serve.ts)             | Yerel ortamı 3000 portunda açık tutar                                       |

İstemci başka bir dile taşınırken `client.ts` içindeki tekrar deneme kuralı korunmalıdır: istek yalnızca yanıt alınamadığında veya `409 IDEMPOTENCY_REQUEST_IN_PROGRESS` geldiğinde, **aynı** anahtarla tekrarlanır.
