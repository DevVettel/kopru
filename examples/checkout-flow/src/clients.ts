import {
  createCargoClient,
  createPaymentClient,
  type CargoClient,
  type HttpClientOptions,
  type PaymentClient,
} from '@kopru/core';
import { CARGO_CHOICES, PAYMENT_CHOICES, type CargoId, type PaymentId } from './providers.ts';

/** Akışın kullandığı istemciler. İş mantığı sağlayıcıları değil, yalnızca bunları bilir. */
export interface Clients {
  payments: PaymentClient;
  cargo: CargoClient;
}

/** Kullanılacak sağlayıcılar. */
export interface ProviderSelection {
  payment: PaymentId;
  cargo: CargoId;
}

/**
 * Seçilen sağlayıcılarla, mock server'a yönlendirilmiş ödeme ve kargo istemcileri oluşturur.
 *
 * @param mockUrl - Mock server kök adresi
 * @param selection - Ödeme ve kargo sağlayıcısı
 * @param http - HTTP seçenekleri (zaman aşımı, log kancaları)
 */
export function createClients(
  mockUrl: string,
  selection: ProviderSelection,
  http: HttpClientOptions = {},
): Clients {
  return {
    payments: createPaymentClient({
      provider: PAYMENT_CHOICES[selection.payment].create(mockUrl),
      http,
    }),
    cargo: createCargoClient({
      provider: CARGO_CHOICES[selection.cargo].create(mockUrl),
      http,
    }),
  };
}
