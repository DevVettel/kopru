#!/usr/bin/env bash
#
# Köprü REST API'sine curl ile istek atan örnek. Önce başka bir terminalde
# `pnpm --filter @kopru/example-rest-client serve` çalıştırılmalıdır.
#
# Başka bir sunucu için: KOPRU_URL=... KOPRU_API_KEY=... ./curl.sh
# (örnek kart ve gönderi verisi iyzico ve Yurtiçi mock'una göredir)
set -euo pipefail

KOPRU_URL="${KOPRU_URL:-http://127.0.0.1:3000}"
KOPRU_API_KEY="${KOPRU_API_KEY:-example-api-key-0123456789}"
ORDER_ID="${ORDER_ID:-CURL-$(date +%s)}"

# Kullanım: api <yöntem> <yol> [curl seçenekleri]
# --fail-with-body: 4xx/5xx yanıtında hata zarfını yazar ve betiği durdurur.
api() {
  local method="$1" path="$2"
  shift 2
  curl --silent --show-error --fail-with-body \
    --request "$method" "$KOPRU_URL$path" \
    --header "Authorization: Bearer $KOPRU_API_KEY" "$@"
}

echo "1. Taksit sorgusu"
api POST /v1/payments/installments/query --json '{
  "bin": "552879",
  "amount": { "value": 124990, "currency": "TRY" }
}'

echo -e "\n\n2. Tahsilat"
CHARGE_BODY='{
  "orderId": "'"$ORDER_ID"'",
  "amount": { "value": 124990, "currency": "TRY" },
  "card": {
    "holderName": "Ada Yilmaz",
    "number": "5528790000000008",
    "expiry": "12/30",
    "cvc": "123"
  },
  "buyer": {
    "id": "CUSTOMER-1",
    "firstName": "Ada",
    "lastName": "Yılmaz",
    "email": "ada@example.com",
    "phone": "+905320000000",
    "identityNumber": "10000000146",
    "ip": "127.0.0.1",
    "address": {
      "cityCode": "06",
      "district": "Çankaya",
      "addressLine": "Örnek Caddesi No: 1"
    }
  }
}'
CHARGE="$(api POST /v1/payments/charge \
  --header "Idempotency-Key: $ORDER_ID-charge" --json "$CHARGE_BODY")"
echo "$CHARGE"
TRANSACTION_ID="$(sed -n 's/.*"transactionId":"\([^"]*\)".*/\1/p' <<<"$CHARGE")"

echo -e "\n3. Aynı anahtarla tekrar (yanıtta Idempotent-Replayed: true)"
api POST /v1/payments/charge --include \
  --header "Idempotency-Key: $ORDER_ID-charge" --json "$CHARGE_BODY"

echo -e "\n\n4. Gönderi oluşturma"
api POST /v1/cargo/shipments --header "Idempotency-Key: $ORDER_ID-shipment" --json '{
  "referenceId": "'"$ORDER_ID"'",
  "recipient": {
    "name": "Ada Yılmaz",
    "phone": "+905320000000",
    "address": {
      "cityCode": "06",
      "district": "Çankaya",
      "addressLine": "Örnek Caddesi No: 1"
    }
  },
  "desi": 2
}'

echo -e "\n\n5. Takip"
api GET "/v1/cargo/shipments/$ORDER_ID/tracking"

echo -e "\n\n6. Gönderi iptali"
api DELETE "/v1/cargo/shipments/$ORDER_ID" --header "Idempotency-Key: $ORDER_ID-shipment-cancel"

echo -e "\n\n7. İade"
api POST /v1/payments/refunds --header "Idempotency-Key: $ORDER_ID-refund" \
  --json '{ "transactionId": "'"$TRANSACTION_ID"'" }'
echo
