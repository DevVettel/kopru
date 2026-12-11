import type { ApiKeyEntry } from './auth.js';
import type { Context, Input } from 'hono';
import {
  ServerError,
  err,
  ok,
  type KopruError,
  type KopruErrorCode,
  type Result,
} from '@kopru/core';
import { httpStatusOf, toErrorEnvelope } from './errors.js';
import type { StoredResponse } from './idempotency.js';

/** Hono bağlamında istek boyunca taşınan değerler. */
export interface ServerEnv {
  Variables: {
    requestId: string;
    /** Kimliği doğrulanmış API anahtarı; kimlik doğrulama kapalıysa `undefined`. */
    apiKey: ApiKeyEntry | undefined;
    /** Yanıt bir hataysa kodu (istek logu için). */
    errorCode: KopruErrorCode | undefined;
    /** Yanıt idempotency kaydından verildiyse `true` (istek logu için). */
    idempotentReplay: boolean;
  };
}

/** Sunucunun bağlam tipi. */
export type ServerContext = Context<ServerEnv>;

/** JSON yanıtlarının içerik tipi. */
export const JSON_CONTENT_TYPE = 'application/json; charset=utf-8';

/** Başarılı bir JSON yanıtını kaydedilebilir biçimde üretir. */
export function jsonResponse(status: number, value: unknown): StoredResponse {
  return { status, contentType: JSON_CONTENT_TYPE, body: JSON.stringify(value) };
}

/**
 * Hatayı zarflanmış JSON yanıtına çevirir ve hata kodunu istek logu için bağlama yazar.
 *
 * @param c - İstek bağlamı
 * @param error - Köprü hatası
 */
export function errorResponse<P extends string, I extends Input>(
  c: Context<ServerEnv, P, I>,
  error: KopruError,
): StoredResponse {
  c.set('errorCode', error.code);
  return jsonResponse(httpStatusOf(error), toErrorEnvelope(error, c.get('requestId')));
}

/** Kaydedilmiş yanıtı HTTP yanıtına çevirir. */
export function toResponse(
  stored: StoredResponse,
  headers: Readonly<Record<string, string>> = {},
): Response {
  return new Response(stored.body, {
    status: stored.status,
    headers: { 'Content-Type': stored.contentType, ...headers },
  });
}

/** Hatayı doğrudan HTTP yanıtı olarak döner (ara katmanlar için). */
export function sendError<P extends string, I extends Input>(
  c: Context<ServerEnv, P, I>,
  error: KopruError,
  headers: Readonly<Record<string, string>> = {},
): Response {
  return toResponse(errorResponse(c, error), headers);
}

function payloadTooLarge(limit: number): ServerError {
  return new ServerError({
    code: 'SERVER_PAYLOAD_TOO_LARGE',
    message: `Request body exceeds ${String(limit)} bytes`,
  });
}

/**
 * İstek gövdesini UTF-8 metin olarak okur. Gövde `limit` baytı aşarsa okuma kesilir ve
 * `SERVER_PAYLOAD_TOO_LARGE` döner (`Content-Length` gönderilmeyen akışlarda da).
 *
 * @param request - Ham istek
 * @param limit - En fazla bayt
 */
export async function readBody(
  request: Request,
  limit: number,
): Promise<Result<string, ServerError>> {
  const declared = request.headers.get('content-length');
  if (declared !== null && Number(declared) > limit) return err(payloadTooLarge(limit));
  if (request.body === null) return ok('');

  const reader = request.body.getReader();
  const chunks: Uint8Array[] = [];
  let size = 0;
  for (;;) {
    const chunk = await reader.read();
    if (chunk.done) break;
    // Node.js'te gövde parçaları `Uint8Array`'dir; tip tanımı `any` verdiği için daraltılır.
    const value: unknown = chunk.value;
    if (!(value instanceof Uint8Array)) continue;
    size += value.byteLength;
    if (size > limit) {
      await reader.cancel();
      return err(payloadTooLarge(limit));
    }
    chunks.push(value);
  }
  return ok(Buffer.concat(chunks).toString('utf8'));
}
