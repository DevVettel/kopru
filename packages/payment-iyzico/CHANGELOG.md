# @kopru/iyzico

## 0.2.0

### Minor Changes

- 9077886: Add partial refunds (`refund.partial`, amount-based `/v2/payment/refund`), BIN-based installment queries (`queryInstallments`, `installments.query`, `/payment/iyzipos/installment`) and webhook verification with `X-IYZ-SIGNATURE-V3` (`parseNotification`, `notifications`). A partial refund of a same-day payment is not turned into a cancellation; it returns `PAYMENT_REFUND_FAILED`. 3DS completion stays on v1 (see NOTES.md §6.10).

### Patch Changes

- Updated dependencies [4b11fd8]
- Updated dependencies [0055b83]
- Updated dependencies [ac1a33a]
  - @kopru/core@0.2.0

## 0.1.0

### Minor Changes

- 480c425: Add the `@kopru/iyzico` payment provider (non-3DS charge, 3D Secure, full refund with same-day cancel fallback, IYZWSv2 signing, error code mapping) and the iyzico mock server plugin with deterministic sandbox test cards.

### Patch Changes

- Take the `orderId` of a completed 3D Secure payment from iyzico's server response (`basketId`) instead of the browser-supplied callback, so a tampered callback can no longer attribute a payment to another order.
- Updated dependencies [dcdfee8]
- Updated dependencies [3d1e4a7]
- Updated dependencies [e3b9109]
  - @kopru/core@0.1.0
