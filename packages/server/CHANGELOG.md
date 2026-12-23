# @kopru/server

## 0.2.0

### Minor Changes

- 0055b83: Add `@kopru/server`, the JSON/REST layer: payment and cargo endpoints under `/v1`, Bearer API key authentication, `Idempotency-Key` support with a pluggable `IdempotencyStore` (`3ds/init` responses may carry card data and are never stored), provider notification (webhook) endpoints verified by the provider signature, an OpenAPI 3.1 document generated from the core Zod schemas, `/health` and `/ready`, structured logs without sensitive data, the `kopru-server` CLI configured through environment variables or `kopru.config.json`, and a Docker image.

### Patch Changes

- Updated dependencies [2aa96cb]
- Updated dependencies [4b11fd8]
- Updated dependencies [0055b83]
- Updated dependencies [ac1a33a]
- Updated dependencies [9077886]
- Updated dependencies [8cbb64b]
- Updated dependencies [ac1a33a]
  - @kopru/aras@0.2.0
  - @kopru/core@0.2.0
  - @kopru/iyzico@0.2.0
  - @kopru/paytr@0.2.0
  - @kopru/yurtici@0.2.0
