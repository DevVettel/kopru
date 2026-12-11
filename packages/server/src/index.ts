/**
 * @packageDocumentation
 * Köprü REST sunucusu. Ödeme ve kargo sağlayıcılarını dilden bağımsız bir JSON/REST
 * API'si olarak sunar: Bearer API anahtarı, `Idempotency-Key`, OpenAPI 3.1 dokümanı,
 * sağlayıcı bildirim uçları ve `kopru-server` CLI'ı.
 */

/** Paketin npm üzerindeki adı. */
export const PACKAGE_NAME = '@kopru/server';

export {
  DEFAULT_BODY_LIMIT_BYTES,
  ServerOptionsSchema,
  createServer,
  type PaymentNotificationEvent,
  type ServerApp,
  type ServerOptions,
} from './app.js';

export {
  DEFAULT_SERVER_HOSTNAME,
  DEFAULT_SERVER_PORT,
  ListenOptionsSchema,
  startServer,
  type RunningServer,
  type StartServerOptions,
} from './node.js';

export { MIN_API_KEY_LENGTH } from './auth.js';

export {
  CATEGORY_HTTP_STATUS,
  CODE_HTTP_STATUS,
  ErrorBodySchema,
  ErrorEnvelopeSchema,
  httpStatusOf,
  type ErrorEnvelope,
  type ErrorHttpStatus,
} from './errors.js';

export {
  DEFAULT_IDEMPOTENCY_TTL_MS,
  IDEMPOTENCY_KEY_HEADER,
  IDEMPOTENT_REPLAY_HEADER,
  IdempotencyKeySchema,
  createMemoryIdempotencyStore,
  type IdempotencyBeginResult,
  type IdempotencyStore,
  type MemoryIdempotencyStoreOptions,
  type StoredResponse,
} from './idempotency.js';

export { REQUEST_ID_HEADER } from './request-id.js';

export {
  createJsonLineLogger,
  type ErrorLogEvent,
  type NotificationLogEvent,
  type RequestLogEvent,
  type ServerLogEvent,
  type ServerLogger,
  type UpstreamLogEvent,
  type WarningLogEvent,
} from './logger.js';

export {
  API_VERSION,
  HealthResponseSchema,
  ReadyResponseSchema,
  buildOpenApiDocument,
} from './openapi.js';

export { PAYMENT_PATHS } from './routes/payments.js';
export { CARGO_PATHS, ShipmentIdTypeSchema } from './routes/cargo.js';

export {
  DEFAULT_CONFIG_FILE,
  ProviderSelectionSchema,
  ResolvedServerConfigSchema,
  ServerConfigFileSchema,
  loadProviders,
  providerConfigFromEnv,
  providerEnvPrefix,
  readConfigFile,
  resolveServerConfig,
  type Environment,
  type LoadedProviders,
  type ModuleImporter,
  type ProviderSelection,
  type ResolvedServerConfig,
  type ServerConfigFile,
} from './config.js';
