/**
 * @packageDocumentation
 * Köprü Aras Kargo sağlayıcısı. `createCargoClient` ile birlikte kullanılır;
 * Aras'a özgü ham şemalar ve mapper'lar dışarı açılmaz.
 */

/** Paketin npm üzerindeki adı. */
export const PACKAGE_NAME = '@kopru/aras';

export { aras } from './provider.js';

export {
  ARAS_PRODUCTION_BASE_URL,
  ARAS_SERVICE_PATH,
  ARAS_TEST_BASE_URL,
  ArasConfigSchema,
  type ArasConfig,
  type ArasConfigInput,
} from './config.js';

export { ARAS_ERROR_MAP, ARAS_PROVIDER_ID } from './errors.js';

export { ARAS_EVENT_KEYWORDS, ARAS_STATUS_MAP } from './status-map.js';
