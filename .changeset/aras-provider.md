---
'@kopru/aras': minor
---

Add the `@kopru/aras` cargo provider (Aras Kargo SOAP order service): order creation with `SetOrder`, cancellation with `CancelDispatch`, and tracking by integration code through `GetCargoInfo` and `GetCargoTransaction`, falling back to `GetOrderWithIntegrationCode` for orders that have not been picked up yet. Cash on delivery is not supported.
