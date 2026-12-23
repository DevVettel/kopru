---
'@kopru/server': minor
---

Add `@kopru/server`, the JSON/REST layer: payment and cargo endpoints under `/v1`, Bearer API key authentication, `Idempotency-Key` support with a pluggable `IdempotencyStore` (`3ds/init` responses may carry card data and are never stored), provider notification (webhook) endpoints verified by the provider signature, an OpenAPI 3.1 document generated from the core Zod schemas, `/health` and `/ready`, structured logs without sensitive data, the `kopru-server` CLI configured through environment variables or `kopru.config.json`, and a Docker image.
