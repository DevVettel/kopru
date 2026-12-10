import { runPaymentProviderContract } from '@kopru/core/testing';
import { PAYTR_MOCK_SUCCESS_CARD } from '@kopru/mock-server';
import { paytr } from '../src/index.js';
import { mockConfig, notificationInput, threeDSInput } from './fixtures.js';

const valid = notificationInput();
const threeDSInit = threeDSInput();

runPaymentProviderContract({
  createProvider: () => paytr(mockConfig()),
  fixtures: {
    // PayTR non-3DS tahsilatı desteklenmez; bu girdi yalnızca doğrulama testinde kullanılır.
    successfulCharge: threeDSInit,
    threeDSInit,
    installmentQuery: {
      bin: PAYTR_MOCK_SUCCESS_CARD.slice(0, 8),
      amount: { value: 10_000, currency: 'TRY' },
    },
    notification: {
      valid,
      tampered: { ...valid, body: valid.body.replace('status=success', 'status=failed') },
    },
  },
});
