---
'@kopru/core': minor
---

Add `callSoapOperation`, the shared SOAP transport for providers: it posts the envelope through the provider context, maps SOAP faults and non-XML 5xx responses to provider errors, and validates the response element with a Zod schema.
