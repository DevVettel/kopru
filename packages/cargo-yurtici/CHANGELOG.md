# @kopru/yurtici

## 0.2.0

### Minor Changes

- ac1a33a: Use the shared `callSoapOperation` from `@kopru/core` for SOAP calls. Behavior is unchanged; `@kopru/core` `^0.2.0` is now required.

### Patch Changes

- Updated dependencies [4b11fd8]
- Updated dependencies [0055b83]
- Updated dependencies [ac1a33a]
  - @kopru/core@0.2.0

## 0.1.0

### Minor Changes

- e3b9109: Add the `@kopru/yurtici` cargo provider (create, cancel and track shipments over Yurtiçi Kargo's SOAP web service, status and error code mapping) and the Yurtiçi mock server plugin with seeded tracking histories. Core gains `xmlList`, `istanbulLocalToDateTime` and suffix-based redaction of `*password` / `*secret` keys.

### Patch Changes

- Updated dependencies [dcdfee8]
- Updated dependencies [3d1e4a7]
- Updated dependencies [e3b9109]
  - @kopru/core@0.1.0
