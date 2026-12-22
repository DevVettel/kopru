import {
  ConfigurationError,
  ServerError,
  createCargoClient,
  createHttpClient,
  createPaymentClient,
  isKopruError,
  redactText,
  validate,
  type CargoProvider,
  type HttpClient,
  type HttpClientOptions,
  type PaymentNotification,
  type PaymentProvider,
} from '@kopru/core';
import { Hono } from 'hono';
import { z } from 'zod';
import { authenticate, createApiKeyEntries, type ApiKeyEntry } from './auth.js';
import { toKopruError } from './errors.js';
import {
  jsonResponse,
  readBody,
  sendError,
  toResponse,
  type ServerContext,
  type ServerEnv,
} from './http.js';
import {
  DEFAULT_IDEMPOTENCY_TTL_MS,
  createMemoryIdempotencyStore,
  type IdempotencyStore,
} from './idempotency.js';
import { safeLog, type ServerLogger } from './logger.js';
import { buildOpenApiDocument } from './openapi.js';
import { createOperationHandler, type Operation, type OperationDeps } from './operation.js';
import { REQUEST_ID_HEADER, resolveRequestId } from './request-id.js';
import { CARGO_PATHS, cargoOperations } from './routes/cargo.js';
import { PAYMENT_PATHS, paymentOperations } from './routes/payments.js';

/** Varsayılan istek gövdesi üst sınırı: 1 MiB. */
export const DEFAULT_BODY_LIMIT_BYTES = 1024 * 1024;

/** `createServer` seçeneklerinin Zod ile doğrulanan kısmı. */
export const ServerOptionsSchema = z.object({
  /** Kabul edilen Bearer API anahtarları (en az 16 karakter). */
  apiKeys: z.array(z.string()).default([]),
  /**
   * `true` ise API anahtarı istenmez. Yalnızca yerel geliştirme içindir; sunucu
   * başlarken uyarı loglanır.
   */
  insecureNoAuth: z.boolean().default(false),
  /** Idempotency kayıtlarının ömrü (ms). Varsayılan: 24 saat. */
  idempotencyTtlMs: z.number().int().positive().default(DEFAULT_IDEMPOTENCY_TTL_MS),
  /** İstek gövdesi üst sınırı (bayt). Varsayılan: 1 MiB. */
  bodyLimitBytes: z.number().int().positive().default(DEFAULT_BODY_LIMIT_BYTES),
});

/** Sağlayıcı bildirimi işlendiğinde çağrılan fonksiyonun girdisi. */
export interface PaymentNotificationEvent {
  /** Bildirimi gönderen sağlayıcının kimliği. */
  readonly provider: string;
  readonly notification: PaymentNotification;
  readonly requestId: string;
}

/** `createServer` seçenekleri. */
export type ServerOptions = z.input<typeof ServerOptionsSchema> & {
  /** Ödeme sağlayıcısı (örn. `iyzico({...})`). */
  payment?: PaymentProvider;
  /** Kargo sağlayıcısı (örn. `yurtici({...})`). */
  cargo?: CargoProvider;
  /** Idempotency deposu. Varsayılan: bellek içi (tek sunucu örneği için). */
  idempotencyStore?: IdempotencyStore;
  /** Log olaylarını alan fonksiyon. Verilmezse log üretilmez. */
  logger?: ServerLogger;
  /** Sağlayıcıların kullanacağı HTTP istemcisi veya seçenekleri. */
  http?: HttpClient | HttpClientOptions;
  /** Zaman kaynağı; testlerde sabitlenebilir. */
  now?: () => Date;
  /** `/ready` ucunun durumu; `startServer` kapanırken `false` döndürür. */
  isReady?: () => boolean;
  /**
   * Doğrulanmış sağlayıcı bildirimi için çağrılır (örn. siparişi güncellemek). Hata
   * fırlatırsa sağlayıcıya 500 dönülür ve sağlayıcı bildirimi yeniden dener.
   */
  onPaymentNotification?: (event: PaymentNotificationEvent) => void | Promise<void>;
};

/** `createServer`'ın döndürdüğü Hono uygulaması. */
export type ServerApp = Hono<ServerEnv>;

const NOTIFICATIONS_PREFIX = '/v1/payments/notifications/';

function isHttpClient(value: HttpClient | HttpClientOptions): value is HttpClient {
  return 'request' in value && typeof value.request === 'function';
}

/** Sağlayıcı isteklerini (maskeli) `upstream` log olayı olarak yayan HTTP istemcisi. */
function createLoggedHttpClient(
  http: HttpClient | HttpClientOptions | undefined,
  logger: ServerLogger | undefined,
): HttpClient {
  if (http !== undefined && isHttpClient(http)) return http;
  const options = http ?? {};
  if (logger === undefined) return createHttpClient(options);
  return createHttpClient({
    ...options,
    hooks: {
      ...options.hooks,
      onResponse: (event) => {
        options.hooks?.onResponse?.(event);
        safeLog(logger, {
          type: 'upstream',
          method: event.method,
          url: event.url,
          status: event.status,
          durationMs: Math.round(event.durationMs),
          attempt: event.attempt,
          ...(event.error === undefined ? {} : { errorCode: event.error.code }),
        });
      },
    },
  });
}

function assertProviderKind(
  value: PaymentProvider | CargoProvider | undefined,
  kind: 'payment' | 'cargo',
): void {
  if (value !== undefined && value.kind !== kind) {
    throw new ConfigurationError({
      message: `The "${kind}" option must be a ${kind} provider, got "${value.kind}" provider "${value.id}"`,
    });
  }
}

function notConfigured(domain: 'payment' | 'cargo'): ServerError {
  return new ServerError({
    code: 'SERVER_NOT_FOUND',
    message: `No ${domain} provider is configured on this server`,
  });
}

/**
 * Köprü REST sunucusunu bir Hono uygulaması olarak oluşturur. Uygulama `startServer`
 * ile Node.js'te çalıştırılabilir veya mevcut bir Hono/Fetch sunucusuna bağlanabilir.
 *
 * Uçlar: `/v1/payments/*`, `/v1/cargo/*` (Bearer API anahtarı), sağlayıcı bildirimleri
 * (sağlayıcı imzası), `/health`, `/ready`, `/openapi.json` (kimlik doğrulamasız).
 *
 * @example
 * const app = createServer({
 *   payment: iyzico({ apiKey, secretKey }),
 *   cargo: yurtici({ username, password }),
 *   apiKeys: [process.env.KOPRU_SERVER_API_KEY],
 * });
 *
 * @throws {ConfigurationError} Sağlayıcı yoksa, API anahtarı tanımlı değilse veya seçenekler geçersizse
 */
export function createServer(options: ServerOptions): ServerApp {
  const parsed = validate(ServerOptionsSchema, options);
  if (!parsed.ok) {
    throw new ConfigurationError({
      message: `Invalid server options: ${parsed.error.message}`,
      cause: parsed.error,
    });
  }
  const { apiKeys, insecureNoAuth, idempotencyTtlMs, bodyLimitBytes } = parsed.value;
  const { payment, cargo, logger, onPaymentNotification } = options;
  if (payment === undefined && cargo === undefined) {
    throw new ConfigurationError({
      message: 'At least one provider (payment or cargo) must be configured',
    });
  }
  assertProviderKind(payment, 'payment');
  assertProviderKind(cargo, 'cargo');

  const apiKeyEntries: readonly ApiKeyEntry[] = insecureNoAuth ? [] : createApiKeyEntries(apiKeys);
  if (insecureNoAuth) {
    safeLog(logger, {
      type: 'warning',
      message:
        'API key authentication is disabled (insecureNoAuth); use only for local development',
    });
  }

  const http = createLoggedHttpClient(options.http, logger);
  const clientOptions = { http, ...(options.now === undefined ? {} : { now: options.now }) };
  const payments =
    payment === undefined
      ? undefined
      : createPaymentClient({ provider: payment, ...clientOptions });
  const cargoClient =
    cargo === undefined ? undefined : createCargoClient({ provider: cargo, ...clientOptions });
  const deps: OperationDeps = {
    idempotencyStore: options.idempotencyStore ?? createMemoryIdempotencyStore(),
    idempotencyTtlMs,
    bodyLimitBytes,
    logger,
  };
  const isReady = options.isReady ?? (() => true);
  const openApiDocument = buildOpenApiDocument();

  const app = new Hono<ServerEnv>();

  // İstek kimliği ve istek logu. Gövde, sorgu ve başlıklar loglanmaz.
  app.use('*', async (c, next) => {
    const startedAt = performance.now();
    c.set('requestId', resolveRequestId(c.req.header(REQUEST_ID_HEADER)));
    c.set('apiKey', undefined);
    c.set('errorCode', undefined);
    c.set('idempotentReplay', false);
    await next();
    c.res.headers.set(REQUEST_ID_HEADER, c.get('requestId'));
    const apiKey = c.get('apiKey');
    const errorCode = c.get('errorCode');
    safeLog(logger, {
      type: 'request',
      requestId: c.get('requestId'),
      method: c.req.method,
      path: c.req.path,
      status: c.res.status,
      durationMs: Math.round(performance.now() - startedAt),
      ...(apiKey === undefined ? {} : { apiKeyId: apiKey.id }),
      ...(errorCode === undefined ? {} : { errorCode }),
      ...(c.get('idempotentReplay') ? { idempotentReplay: true } : {}),
    });
  });

  // Bearer API anahtarı (K6). Sağlayıcı bildirimleri sağlayıcı imzasıyla korunur.
  app.use('/v1/*', async (c, next) => {
    if (insecureNoAuth || c.req.path.startsWith(NOTIFICATIONS_PREFIX)) {
      await next();
      return;
    }
    const apiKey = authenticate(c.req.header('authorization'), apiKeyEntries);
    if (apiKey === undefined) {
      return sendError(
        c,
        new ServerError({
          code: 'SERVER_UNAUTHORIZED',
          message: 'A valid API key is required (Authorization: Bearer <key>)',
        }),
        { 'WWW-Authenticate': 'Bearer' },
      );
    }
    c.set('apiKey', apiKey);
    await next();
    return undefined;
  });

  const handle = (
    operation: Operation | undefined,
    domain: 'payment' | 'cargo',
  ): ((c: ServerContext) => Promise<Response>) =>
    operation === undefined
      ? (c) => Promise.resolve(sendError(c, notConfigured(domain)))
      : createOperationHandler(operation, deps);

  const paymentOps = payments === undefined ? undefined : paymentOperations(payments);
  app.post(PAYMENT_PATHS.charge, handle(paymentOps?.charge, 'payment'));
  app.post(PAYMENT_PATHS.threeDSInit, handle(paymentOps?.threeDSInit, 'payment'));
  app.post(PAYMENT_PATHS.threeDSComplete, handle(paymentOps?.threeDSComplete, 'payment'));
  app.post(PAYMENT_PATHS.refunds, handle(paymentOps?.refunds, 'payment'));
  app.post(PAYMENT_PATHS.installmentsQuery, handle(paymentOps?.installmentsQuery, 'payment'));

  app.post(PAYMENT_PATHS.notifications, async (c) => {
    const provider = c.req.param('provider');
    const notifications = payments?.providerId === provider ? payments : undefined;
    if (notifications === undefined) {
      return sendError(
        c,
        new ServerError({
          code: 'SERVER_NOT_FOUND',
          message: `No payment provider "${provider}" is configured on this server`,
        }),
      );
    }
    const body = await readBody(c.req.raw, bodyLimitBytes);
    if (!body.ok) return sendError(c, body.error);
    const result = await notifications.parseNotification({
      headers: Object.fromEntries(c.req.raw.headers),
      body: body.value,
    });
    if (!result.ok) return sendError(c, result.error);

    const { notification, acknowledgement } = result.value;
    const requestId = c.get('requestId');
    await onPaymentNotification?.({ provider, notification, requestId });
    safeLog(logger, {
      type: 'notification',
      requestId,
      provider,
      orderId: notification.orderId,
      status: notification.status,
    });
    return toResponse({
      status: acknowledgement.status,
      contentType: acknowledgement.contentType,
      body: acknowledgement.body,
    });
  });

  const cargoOps = cargoClient === undefined ? undefined : cargoOperations(cargoClient);
  app.post(CARGO_PATHS.shipments, handle(cargoOps?.createShipment, 'cargo'));
  app.delete(CARGO_PATHS.shipment, handle(cargoOps?.cancelShipment, 'cargo'));
  app.get(CARGO_PATHS.tracking, handle(cargoOps?.trackShipment, 'cargo'));

  app.get('/health', (c) => c.json({ status: 'ok' }));
  app.get('/ready', () => {
    const ready = isReady();
    return toResponse(
      jsonResponse(ready ? 200 : 503, {
        status: ready ? 'ready' : 'draining',
        providers: { payment: payment?.id ?? null, cargo: cargo?.id ?? null },
      }),
    );
  });
  app.get('/openapi.json', (c) => c.json(openApiDocument));

  app.notFound((c) =>
    sendError(
      c,
      new ServerError({
        code: 'SERVER_NOT_FOUND',
        message: `No route for ${c.req.method} ${c.req.path}`,
      }),
    ),
  );
  app.onError((error, c) => {
    const kopruError = toKopruError(error);
    safeLog(logger, {
      type: 'error',
      requestId: c.get('requestId'),
      // Köprü dışı istisnaların mesajı hassas veri içerebileceği için loglanmaz; yalnızca türü yazılır.
      message: isKopruError(error)
        ? redactText(error.message)
        : `Unhandled ${error instanceof Error ? error.name : typeof error}`,
    });
    return sendError(c, kopruError);
  });

  return app;
}
