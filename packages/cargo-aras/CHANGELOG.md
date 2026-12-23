# @kopru/aras

## 0.2.0

### Minor Changes

- 2aa96cb: Add the `@kopru/aras` cargo provider (Aras Kargo SOAP order service): order creation with `SetOrder`, cancellation with `CancelDispatch`, and tracking by integration code through `GetCargoInfo` and `GetCargoTransaction`, falling back to `GetOrderWithIntegrationCode` for orders that have not been picked up yet. Cash on delivery is not supported.

### Patch Changes

- Updated dependencies [4b11fd8]
- Updated dependencies [0055b83]
- Updated dependencies [ac1a33a]
  - @kopru/core@0.2.0
