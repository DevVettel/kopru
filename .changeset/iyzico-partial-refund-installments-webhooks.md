---
'@kopru/iyzico': minor
---

Kısmi iade (`refund.partial`, tutar bazlı `/v2/payment/refund`), BIN bazlı taksit sorgusu (`queryInstallments`, `installments.query`, `/payment/iyzipos/installment`) ve `X-IYZ-SIGNATURE-V3` imzalı webhook doğrulaması (`parseNotification`, `notifications`) eklendi. Aynı gün yapılan ödemede kısmi iade iptale çevrilmez, `PAYMENT_REFUND_FAILED` döner. 3DS tamamlama gerekçesiyle v1'de kalır (bkz. NOTES.md §6.10).
