import type { MockPlugin } from '../plugin.js';
import { arasPlugin } from './aras/index.js';
import { echoPlugin } from './echo.js';
import { iyzicoPlugin } from './iyzico/index.js';
import { paytrPlugin } from './paytr/index.js';
import { yurticiPlugin } from './yurtici/index.js';

export * from './aras/index.js';
export { ECHO_MAX_DELAY_MS, echoPlugin } from './echo.js';
export * from './iyzico/index.js';
export * from './paytr/index.js';
export * from './yurtici/index.js';

/**
 * Pakette gelen eklentiler. `startMockServer` ve CLI, eklenti listesi verilmediğinde
 * bunların tamamını kaydeder. Yeni sağlayıcı eklentileri eklendikçe bu listeye katılır.
 */
export const BUILTIN_PLUGINS: readonly MockPlugin[] = [
  echoPlugin,
  iyzicoPlugin,
  paytrPlugin,
  yurticiPlugin,
  arasPlugin,
];
