import { ServerError, err, hash, ok, type KopruError, type Result } from '@kopru/core';
import {
  IDEMPOTENCY_KEY_HEADER,
  IDEMPOTENT_REPLAY_HEADER,
  IdempotencyKeySchema,
  type IdempotencyStore,
  type StoredResponse,
} from './idempotency.js';
import {
  errorResponse,
  jsonResponse,
  readBody,
  sendError,
  toResponse,
  type ServerContext,
} from './http.js';
import { safeLog, type ServerLogger } from './logger.js';

/** Bir işlemin isteği: ayrıştırılmış JSON gövde ve yol/sorgu parametreleri. */
export interface OperationRequest {
  /** JSON gövde; gövdesiz uçlarda `undefined`. */
  readonly body: unknown;
  readonly param: (name: string) => string | undefined;
  readonly query: (name: string) => string | undefined;
}

/** REST ucunun çalıştırdığı işlem. */
export interface Operation {
  /** İstek gövdesi JSON olarak okunur mu? */
  readonly hasBody: boolean;
  /**
   * `Idempotency-Key` başlığı desteklenir mi? Yanıtı kart verisi taşıyabilen uçlarda
   * `false` olmalıdır: kaydedilen yanıt TTL boyunca depoda kalır.
   */
  readonly idempotent: boolean;
  /** Başarılı yanıtın durum kodu. */
  readonly successStatus: 200 | 201;
  readonly run: (request: OperationRequest) => Promise<Result<unknown, KopruError>>;
}

/** İşlem yürütücüsünün bağımlılıkları. */
export interface OperationDeps {
  readonly idempotencyStore: IdempotencyStore;
  readonly idempotencyTtlMs: number;
  /** İstek gövdesi üst sınırı (bayt). */
  readonly bodyLimitBytes: number;
  /** Log olaylarını alan fonksiyon (örn. idempotency deposu hataları). */
  readonly logger?: ServerLogger | undefined;
}

function malformed(message: string): ServerError {
  return new ServerError({ code: 'SERVER_MALFORMED_REQUEST', message });
}

/**
 * Ham gövdeyi JSON olarak ayrıştırır. İçerik tipi `application/json` (veya `+json`)
 * olmalıdır.
 */
export function parseJsonBody(
  contentType: string | undefined,
  raw: string,
): Result<unknown, KopruError> {
  const mediaType = contentType?.split(';')[0]?.trim().toLowerCase() ?? '';
  if (mediaType !== 'application/json' && !mediaType.endsWith('+json')) {
    return err(malformed('Request body must be JSON (Content-Type: application/json)'));
  }
  try {
    const value: unknown = JSON.parse(raw);
    return ok(value);
  } catch {
    return err(malformed('Request body is not valid JSON'));
  }
}

/**
 * İşlemi Hono işleyicisine çevirir: gövde okuma → (varsa) idempotency kontrolü →
 * işlem → JSON yanıt veya hata zarfı.
 */
export function createOperationHandler(
  operation: Operation,
  deps: OperationDeps,
): (c: ServerContext) => Promise<Response> {
  return async (c) => {
    const read = operation.hasBody ? await readBody(c.req.raw, deps.bodyLimitBytes) : ok('');
    if (!read.ok) return sendError(c, read.error);
    const raw = read.value;

    const execute = async (): Promise<StoredResponse> => {
      const body = operation.hasBody
        ? parseJsonBody(c.req.header('content-type'), raw)
        : ok(undefined);
      if (!body.ok) return errorResponse(c, body.error);
      const result = await operation.run({
        body: body.value,
        param: (name) => c.req.param(name),
        query: (name) => c.req.query(name),
      });
      return result.ok
        ? jsonResponse(operation.successStatus, result.value)
        : errorResponse(c, result.error);
    };

    const header = c.req.header(IDEMPOTENCY_KEY_HEADER);
    if (!operation.idempotent || header === undefined) return toResponse(await execute());
    return toResponse(...(await withIdempotency(c, header, raw, execute, deps)));
  };
}

/**
 * Idempotency akışı (ADR-0009): aynı anahtar + aynı istek → kayıtlı yanıt; farklı
 * istek → `IDEMPOTENCY_KEY_CONFLICT`; ilk istek sürerken → `IDEMPOTENCY_REQUEST_IN_PROGRESS`.
 * Beklenmeyen bir istisnada yanıt kaydedilmez ve kilit bırakılır.
 */
async function withIdempotency(
  c: ServerContext,
  header: string,
  raw: string,
  execute: () => Promise<StoredResponse>,
  deps: OperationDeps,
): Promise<[StoredResponse, Record<string, string>?]> {
  const key = IdempotencyKeySchema.safeParse(header);
  if (!key.success) {
    return [errorResponse(c, malformed(key.error.issues[0]?.message ?? 'Invalid Idempotency-Key'))];
  }

  const url = new URL(c.req.url);
  const scope = [c.get('apiKey')?.id ?? 'anonymous', c.req.method, url.pathname, key.data].join(
    '\n',
  );
  // Parmak izi sorgu dizesini de kapsar (örn. `?by=trackingNumber`).
  const fingerprint = hash('sha256', `${url.search}\n${raw}`);
  const { idempotencyStore: store, idempotencyTtlMs: ttlMs } = deps;

  const begun = await store.begin(scope, fingerprint, ttlMs);
  if (begun.state !== 'acquired') {
    if (begun.fingerprint !== fingerprint) {
      return [
        errorResponse(
          c,
          new ServerError({
            code: 'IDEMPOTENCY_KEY_CONFLICT',
            message: 'This Idempotency-Key was already used with a different request',
          }),
        ),
      ];
    }
    if (begun.state === 'in_progress') {
      return [
        errorResponse(
          c,
          new ServerError({
            code: 'IDEMPOTENCY_REQUEST_IN_PROGRESS',
            message: 'A request with this Idempotency-Key is still being processed',
          }),
        ),
      ];
    }
    c.set('idempotentReplay', true);
    return [begun.response, { [IDEMPOTENT_REPLAY_HEADER]: 'true' }];
  }

  let response: StoredResponse;
  try {
    response = await execute();
  } catch (error) {
    try {
      await store.release(scope);
    } catch {
      // Asıl hata korunur; bırakılamayan kilit TTL sonunda düşer.
    }
    throw error;
  }
  try {
    await store.complete(scope, response, ttlMs);
  } catch (error) {
    // İşlem sağlayıcıda yapıldı: 500 dönmek istemciyi tekrar denemeye ve çift işleme
    // yöneltirdi. Yanıt yine verilir; kilit kalır, aynı anahtarla tekrar deneme TTL
    // dolana kadar 409 alır.
    safeLog(deps.logger, {
      type: 'error',
      requestId: c.get('requestId'),
      message: `Idempotency store could not save the response (${error instanceof Error ? error.name : typeof error}); the key stays locked until it expires`,
    });
  }
  return [response];
}
