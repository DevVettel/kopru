# Webhook (Ödeme Bildirimi) Rehberi

Kullanıcı 3D Secure sonrasında tarayıcıyı kapatabilir ya da bağlantısı kopabilir. Bu durumda ödeme alınmış olsa bile callback adresinize kimse dönmez. Sağlayıcılar bu yüzden sonucu sunucudan sunucuya da gönderir. Köprü bu isteğin imzasını doğrular ve sağlayıcıdan bağımsız bir `PaymentNotification` nesnesine çevirir.

| Sağlayıcı | İmza                                 | Beklediği yanıt    | Bildirimde tutar | Başarısızlık nedeni |
| --------- | ------------------------------------ | ------------------ | ---------------- | ------------------- |
| PayTR     | Gövdedeki `hash` alanı (HMAC-SHA256) | Düz metin `OK`     | Var              | Var                 |
| iyzico    | `X-IYZ-SIGNATURE-V3` başlığı         | Herhangi bir `2xx` | Yok              | Yok                 |

İki sağlayıcı da beklediği yanıtı alana kadar bildirimi tekrarlar. Kargo tarafında (Yurtiçi, Aras) herkese açık bir bildirim servisi bulunamadı; durum `trackShipment` ile sorgulanır.

## Seçenek 1: Kendi uygulamanızda

`parseNotification` metoduna başlıkları ve **ayrıştırılmamış** gövdeyi verin. Çerçevenizin gövdeyi JSON'a veya forma çevirmesine izin vermeyin:

```ts
app.post('/webhooks/paytr', express.text({ type: '*/*' }), async (req, res) => {
  const result = await payments.parseNotification({ body: req.body });
  if (!result.ok) {
    res.status(401).end(); // örn. WEBHOOK_SIGNATURE_INVALID
    return;
  }
  const { notification, acknowledgement } = result.value;
  await handleNotification(notification);
  res.status(acknowledgement.status).type(acknowledgement.contentType).send(acknowledgement.body);
});
```

iyzico'da imza başlıktadır, `headers` alanını da verin:

```ts
const result = await payments.parseNotification({
  headers: { 'x-iyz-signature-v3': req.get('x-iyz-signature-v3') ?? '' },
  body: req.body,
});
```

Sağlayıcıya her zaman `acknowledgement` içeriğini aynen dönün. PayTR `OK` dışındaki her yanıtı başarısız sayar.

## Seçenek 2: `@kopru/server` ile

Sağlayıcı panelinde bildirim adresi olarak `https://<sunucu>/v1/payments/notifications/<sağlayıcı>` verin (`paytr` veya `iyzico`). Bu uç API anahtarı istemez, sağlayıcının imzasıyla korunur.

```ts
const server = await startServer({
  payment: paytr({ merchantId, merchantKey, merchantSalt }),
  apiKeys: [kopruApiKey],
  onPaymentNotification: async ({ notification }) => {
    await handleNotification(notification);
  },
});
```

`onPaymentNotification` hata fırlatırsa sağlayıcıya `500` döner ve sağlayıcı bildirimi yeniden gönderir.

> [!WARNING]
> `kopru-server` CLI'ı ve hazır Docker imajı `onPaymentNotification` almaz: bildirimi doğrular, loglar ve sağlayıcıya **başarılı** yanıt döner. Sağlayıcı bildirimi bir daha göndermez ve uygulamanız sonuçtan haberdar olmaz. Bildirimlere ihtiyacınız varsa sunucuyu programatik olarak başlatın.

Uygulamanız başka bir dildeyse bildirimi iç ağdaki bir uca iletebilirsiniz. İletim başarısız olursa hata fırlatın; sağlayıcı yeniden dener:

```ts
onPaymentNotification: async (event) => {
  const response = await fetch('http://app.internal/kopru/notifications', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${internalToken}` },
    body: JSON.stringify(event),
    signal: AbortSignal.timeout(5_000),
  });
  if (!response.ok) throw new Error(`Forwarding failed with ${String(response.status)}`);
},
```

## Bildirimi işleme

```ts
async function handleNotification(notification: PaymentNotification): Promise<void> {
  const order = await orders.find(notification.orderId);
  if (order === undefined || order.status !== 'pending') return; // bilinmeyen sipariş veya tekrar

  if (notification.status === 'succeeded') {
    await orders.markPaid(order.id); // UPDATE ... WHERE id = ? AND status = 'pending'
  } else if (notification.status === 'failed') {
    await orders.markFailed(order.id, notification.failure?.code);
  }
  // 'pending': ara adım, sipariş durumu değişmez.
}
```

- **Tekrarlara hazırlıklı olun.** Aynı bildirim birden çok kez, hatta eşzamanlı gelebilir. Durum geçişini tek bir koşullu güncellemeyle yapın; stok düşme veya e-posta gibi yan etkileri yalnızca güncelleme gerçekten bir satırı değiştirdiyse çalıştırın.
- **Callback ile yarışır.** Bildirim, `completeThreeDS` çağrısından önce de sonra da gelebilir. İki yol da aynı koşullu güncellemeyi kullanmalıdır.
- **Başarısız deneme siparişi kapatmayabilir.** Kullanıcı aynı sipariş için başka kartla tekrar deneyebiliyorsa `failed` durumunu denemeye yazın, siparişe değil.
- **Tutarı karşılaştırın.** PayTR'de `amount`, müşteriden tahsil edilen toplamdır ve vade farkını içerir; taksitli ödemede sipariş tutarından büyük olabilir. iyzico bildiriminde tutar yoktur, kendi kaydınıza güvenin.
- **Hızlı yanıt verin.** Uzun süren işleri kuyruğa atın, ama yanıtı kaydı kalıcı olarak yazdıktan sonra dönün.

## Yerelde test etme

`createPaytrMockNotification`, geçerli imzalı bir bildirim isteği üretir:

```ts
import {
  PAYTR_MOCK_MERCHANT_KEY,
  PAYTR_MOCK_MERCHANT_SALT,
  createPaytrMockNotification,
} from '@kopru/mock-server';

const request = createPaytrMockNotification({
  merchantOid: 'S1001',
  totalAmount: 124_990,
  merchantKey: PAYTR_MOCK_MERCHANT_KEY,
  merchantSalt: PAYTR_MOCK_MERCHANT_SALT,
});

const response = await fetch(`${appUrl}/v1/payments/notifications/paytr`, {
  method: 'POST',
  headers: request.headers,
  body: request.body,
});
// 200, gövde: OK
```

- iyzico için karşılığı `createIyzicoMockNotification` yardımcısıdır.
- Mock PayTR'nin ödeme sonuçlanınca bildirimi kendisinin göndermesi için `createPaytrMockPlugin({ notificationUrl })` kullanın ([mock server README'si](../../packages/mock-server/README.md)).
- Gövdeyi değiştirip `WEBHOOK_SIGNATURE_INVALID` aldığınızı ve aynı bildirimi iki kez gönderip siparişin bir kez güncellendiğini de test edin.

Sözleşmenin gerekçesi: [ADR-0010](../adr/0010-payment-notifications.md).
