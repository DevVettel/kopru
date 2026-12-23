# @kopru/mock-server

## 0.2.0

### Minor Changes

- 9656a20: Add the Aras Kargo plugin (`arasPlugin`): `SetOrder`, `CancelDispatch`, `GetOrderWithIntegrationCode`, and `GetCargoInfo` / `GetCargoTransaction` answered as .NET DataTables, with seeded delivered, in-transit, out-for-delivery and returned shipments.
- 95f71ae: Extend the iyzico plugin with partial refunds (remaining amount tracking, `10245`), installment queries (`/payment/iyzipos/installment`, `IYZICO_MOCK_BINS`) and the `createIyzicoMockNotification` helper, which builds signed webhook requests. A refund above the remaining amount now returns `10245` instead of `10232`.
- 21305b5: Add the PayTR plugin (`paytrPlugin`, `createPaytrMockPlugin({ notificationUrl })`): Direct API payment form with 3DS simulation, signed notification delivery, status query, partial refunds, BIN lookup and installment rates, all with `paytr_token` verification. Add the `createPaytrMockNotification` helper.

### Patch Changes

- Updated dependencies [4b11fd8]
- Updated dependencies [0055b83]
- Updated dependencies [ac1a33a]
  - @kopru/core@0.2.0

## 0.1.0

### Minor Changes

- 480c425: Add the `@kopru/iyzico` payment provider (non-3DS charge, 3D Secure, full refund with same-day cancel fallback, IYZWSv2 signing, error code mapping) and the iyzico mock server plugin with deterministic sandbox test cards.
- a375b5f: Add the mock server framework: Hono-based app with a plugin and scenario registry, `startMockServer` programmatic API, `kopru-mock` CLI, redacted request log with admin endpoints and `createMockServerClient`, 3DS auto form-post page, and a built-in `echo` plugin.
- e3b9109: Add the `@kopru/yurtici` cargo provider (create, cancel and track shipments over Yurtiçi Kargo's SOAP web service, status and error code mapping) and the Yurtiçi mock server plugin with seeded tracking histories. Core gains `xmlList`, `istanbulLocalToDateTime` and suffix-based redaction of `*password` / `*secret` keys.

### Patch Changes

- Updated dependencies [dcdfee8]
- Updated dependencies [3d1e4a7]
- Updated dependencies [e3b9109]
  - @kopru/core@0.1.0
