import { runPaymentProviderContract } from '@kopru/core/testing';
import { IYZICO_MOCK_SETTLED_CARD, IYZICO_MOCK_SUCCESS_CARD } from '@kopru/mock-server';
import { iyzico } from '../src/index.js';
import { chargeInput, mockConfig, notificationInput, threeDSInput } from './fixtures.js';

const valid = notificationInput();

runPaymentProviderContract({
  createProvider: () => iyzico(mockConfig()),
  fixtures: {
    // Gün sonu yapılmış sayılan kart: tam ve kısmi iade tutar bazlı iade uç noktasından yapılır.
    successfulCharge: chargeInput(IYZICO_MOCK_SETTLED_CARD),
    declinedCharge: chargeInput('4129111111111111'),
    threeDSInit: threeDSInput(),
    installmentQuery: {
      bin: IYZICO_MOCK_SUCCESS_CARD.slice(0, 8),
      amount: { value: 10_000, currency: 'TRY' },
    },
    notification: {
      valid,
      tampered: { ...valid, body: valid.body.replace('SUCCESS', 'FAILURE') },
    },
  },
});
