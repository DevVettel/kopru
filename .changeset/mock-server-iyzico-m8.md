---
'@kopru/mock-server': minor
---

iyzico eklentisine kısmi iade (kalan tutar takibi, `10245`), taksit sorgusu (`/payment/iyzipos/installment`, `IYZICO_MOCK_BINS`) ve imzalı webhook isteği üreten `createIyzicoMockNotification` yardımcısı eklendi. Tutarı aşan iade artık `10232` yerine `10245` döner.
