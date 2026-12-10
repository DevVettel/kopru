/**
 * @packageDocumentation
 * Köprü PayTR ödeme sağlayıcısı (Direkt API). `createPaymentClient` ile birlikte kullanılır;
 * PayTR'ye özgü ham şemalar ve mapper'lar dışarı açılmaz.
 */

/** Paketin npm üzerindeki adı. */
export const PACKAGE_NAME = '@kopru/paytr';

export { paytr } from './provider.js';

export {
  PAYTR_BASE_URL,
  PaytrConfigSchema,
  type PaytrConfig,
  type PaytrConfigInput,
} from './config.js';

export { PAYTR_FAILED_REASON_MAP, PAYTR_PROVIDER_ID, PAYTR_REFUND_ERROR_MAP } from './errors.js';

export { PAYTR_CALLBACK_ORDER_PARAM } from './mappers/three-ds.js';
