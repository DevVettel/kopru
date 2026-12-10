import { describe, expect, it } from 'vitest';
import {
  createBinToken,
  createInstallmentRatesToken,
  createNotificationHash,
  createPaymentToken,
  createRefundToken,
  createStatusToken,
} from '../src/auth.js';

// Beklenen değerler `openssl dgst -sha256 -hmac key -binary | base64` ile bağımsız üretilmiştir.
const credentials = { merchantId: '100001', merchantKey: 'key', merchantSalt: 'salt' };

describe('PayTR tokens', () => {
  it('signs the Direct API payment form in the documented field order', () => {
    expect(
      createPaymentToken(credentials, {
        user_ip: '127.0.0.1',
        merchant_oid: 'ORDER1',
        email: 'test@example.com',
        payment_amount: '10.50',
        payment_type: 'card',
        installment_count: '0',
        currency: 'TL',
        test_mode: '1',
        non_3d: '0',
      }),
    ).toBe('WGEHjVzj6fyBoPGWsm1aJiYk5vCNkj5n/e3RJpFzbp8=');
  });

  it('computes the notification hash', () => {
    expect(
      createNotificationHash(credentials, {
        merchant_oid: 'ORDER1',
        status: 'success',
        total_amount: '1050',
      }),
    ).toBe('tJSNgPVAap4m63M0AO8YLsqIV/gug8z65yn9wy1mgyI=');
  });

  it('signs refund, status, BIN and installment rate requests', () => {
    expect(createRefundToken(credentials, 'ORDER1', '5.25')).toBe(
      'lYg//ObpXeNUA6MrOTjL0C0WHraOjfc59oMHeeCCOWE=',
    );
    expect(createStatusToken(credentials, 'ORDER1')).toBe(
      'uj16DD2NZArBXmKC874XnW8tixs9FpF89MTo5stD5No=',
    );
    expect(createBinToken(credentials, '43550843')).toBe(
      '/lEVsS53AoEexd5akXb22bUT3myqDX6ZttpqwCEynjA=',
    );
    expect(createInstallmentRatesToken(credentials, 'req1')).toBe(
      'Rt1mZNN5tOMzJzMAB80mH485Co5JSL8nXGiCOCDfbZk=',
    );
  });
});
