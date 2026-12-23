# @kopru/core

## 0.2.0

### Minor Changes

- 4b11fd8: Add BIN-based installment queries (`queryInstallments`, `installments.query` capability) and signature-verified parsing of provider notifications (`parseNotification`, `notifications` capability). New error codes: `PAYMENT_INSTALLMENT_NOT_AVAILABLE`, `WEBHOOK_SIGNATURE_INVALID`. New helper: `verifyHmacSignature`. The contract test suite now covers partial refunds, installment queries and notifications.
- 0055b83: Add the `server` error category with `ServerError` and the REST layer codes `SERVER_UNAUTHORIZED`, `SERVER_NOT_FOUND`, `SERVER_MALFORMED_REQUEST`, `SERVER_PAYLOAD_TOO_LARGE`, `SERVER_INTERNAL_ERROR`, `IDEMPOTENCY_KEY_CONFLICT` and `IDEMPOTENCY_REQUEST_IN_PROGRESS`.
- ac1a33a: Add `callSoapOperation`, the shared SOAP transport for providers: it posts the envelope through the provider context, maps SOAP faults and non-XML 5xx responses to provider errors, and validates the response element with a Zod schema.

## 0.1.0

### Minor Changes

- dcdfee8: Add core foundations: `Result` type and helpers, `KopruError` hierarchy with error code catalog, Zod → `ValidationError` conversion, and primitives (`Money`, `TCKN`, `VKN`, `PhoneNumber`, `Address`, `IBAN`).
- 3d1e4a7: Add the provider layer: payment and cargo domain schemas, `PaymentProvider` / `CargoProvider` contracts, `definePaymentProvider` / `defineCargoProvider` with capability checks, fetch-based HTTP client with retry and redaction, crypto/XML/SOAP/date utilities, `createPaymentClient` / `createCargoClient`, and the `@kopru/core/testing` contract test suites.
- e3b9109: Add the `@kopru/yurtici` cargo provider (create, cancel and track shipments over Yurtiçi Kargo's SOAP web service, status and error code mapping) and the Yurtiçi mock server plugin with seeded tracking histories. Core gains `xmlList`, `istanbulLocalToDateTime` and suffix-based redaction of `*password` / `*secret` keys.
