import {
  ChargeResultSchema,
  InstallmentQueryResultSchema,
  RefundResultSchema,
  ShipmentSchema,
  ShipmentTrackingSchema,
  err,
  ok,
  type ChargeRequestInput,
  type ChargeResult,
  type CreateShipmentRequestInput,
  type InstallmentQueryRequestInput,
  type InstallmentQueryResult,
  type RefundRequestInput,
  type RefundResult,
  type Result,
  type Shipment,
  type ShipmentTracking,
} from '@kopru/core';
import { ErrorEnvelopeSchema, type ErrorEnvelope } from '@kopru/server';
import type { z } from 'zod';

/** API'nin döndürdüğü hata: HTTP durum kodu + hata zarfı. */
export type ApiError = ErrorEnvelope & { readonly status: number };

/** Başarılı yanıt; `replayed`, yanıtın idempotency kaydından geldiğini belirtir. */
export interface ApiResponse<T> {
  readonly data: T;
  readonly replayed: boolean;
}

/** API çağrısının sonucu. */
export type ApiResult<T> = Promise<Result<ApiResponse<T>, ApiError>>;

/** `createRestClient` seçenekleri. */
export interface RestClientOptions {
  /** Köprü sunucusunun kök adresi (örn. `http://127.0.0.1:3000`). */
  baseUrl: string;
  apiKey: string;
  /** Yanıt alınamadığında yapılacak en fazla deneme. Varsayılan: 3. */
  maxAttempts?: number;
  /** Denemeler arası bekleme (ms). Varsayılan: 200. */
  retryDelayMs?: number;
  /** Bir denemenin zaman aşımı (ms). Varsayılan: 30000. */
  timeoutMs?: number;
  /** Testlerde değiştirilebilir. Varsayılan: global `fetch`. */
  fetch?: typeof fetch;
}

/** Köprü REST API istemcisi. */
export interface RestClient {
  queryInstallments(body: InstallmentQueryRequestInput): ApiResult<InstallmentQueryResult>;
  charge(body: ChargeRequestInput, idempotencyKey: string): ApiResult<ChargeResult>;
  refund(body: RefundRequestInput, idempotencyKey: string): ApiResult<RefundResult>;
  createShipment(body: CreateShipmentRequestInput, idempotencyKey: string): ApiResult<Shipment>;
  cancelShipment(referenceId: string, idempotencyKey: string): ApiResult<Shipment>;
  trackShipment(referenceId: string): ApiResult<ShipmentTracking>;
}

interface ApiRequest<T> {
  method: 'GET' | 'POST' | 'DELETE';
  path: string;
  schema: z.ZodType<T>;
  body?: unknown;
  idempotencyKey?: string;
}

/**
 * `fetch` üzerine kurulu küçük bir istemci. Köprü'ye özgü bir SDK gerektirmez: aynı istekler
 * herhangi bir dilden yapılabilir. TypeScript'te yanıtlar core şemalarıyla doğrulanır.
 *
 * Yanıt alınamazsa (ağ hatası, zaman aşımı) veya ilk istek hâlâ sürüyorsa (`409`) istek
 * **aynı** `Idempotency-Key` ile tekrarlanır; işlem en fazla bir kez yapılır. Alınan diğer
 * hatalar tekrarlanmaz: sunucu aynı anahtara aynı kayıtlı yanıtı verir.
 */
export function createRestClient(options: RestClientOptions): RestClient {
  const { baseUrl, apiKey, maxAttempts = 3, retryDelayMs = 200, timeoutMs = 30_000 } = options;
  const fetchImpl = options.fetch ?? globalThis.fetch;

  async function send<T>(request: ApiRequest<T>): ApiResult<T> {
    const { method, path, schema, body, idempotencyKey } = request;
    // `Idempotency-Key` olmadan bir yazma isteğini tekrarlamak çift işleme yol açabilir.
    const attempts = method === 'GET' || idempotencyKey !== undefined ? maxAttempts : 1;

    for (let attempt = 1; ; attempt++) {
      const isLast = attempt >= attempts;
      let response: Response;
      let json: unknown;
      try {
        response = await fetchImpl(`${baseUrl}${path}`, {
          method,
          headers: {
            Authorization: `Bearer ${apiKey}`,
            ...(body === undefined ? {} : { 'Content-Type': 'application/json' }),
            ...(idempotencyKey === undefined ? {} : { 'Idempotency-Key': idempotencyKey }),
          },
          ...(body === undefined ? {} : { body: JSON.stringify(body) }),
          signal: AbortSignal.timeout(timeoutMs),
        });
        json = await response.json();
      } catch (error) {
        if (isLast) throw error;
        await delay(retryDelayMs);
        continue;
      }

      if (response.ok) {
        return ok({
          data: schema.parse(json),
          replayed: response.headers.get('Idempotent-Replayed') === 'true',
        });
      }
      const failure = { ...ErrorEnvelopeSchema.parse(json), status: response.status };
      if (failure.error.code !== 'IDEMPOTENCY_REQUEST_IN_PROGRESS' || isLast) return err(failure);
      await delay(retryDelayMs);
    }
  }

  const shipmentPath = (referenceId: string): string =>
    `/v1/cargo/shipments/${encodeURIComponent(referenceId)}`;

  return {
    queryInstallments: (body) =>
      send({
        method: 'POST',
        path: '/v1/payments/installments/query',
        schema: InstallmentQueryResultSchema,
        body,
      }),
    charge: (body, idempotencyKey) =>
      send({
        method: 'POST',
        path: '/v1/payments/charge',
        schema: ChargeResultSchema,
        body,
        idempotencyKey,
      }),
    refund: (body, idempotencyKey) =>
      send({
        method: 'POST',
        path: '/v1/payments/refunds',
        schema: RefundResultSchema,
        body,
        idempotencyKey,
      }),
    createShipment: (body, idempotencyKey) =>
      send({
        method: 'POST',
        path: '/v1/cargo/shipments',
        schema: ShipmentSchema,
        body,
        idempotencyKey,
      }),
    cancelShipment: (referenceId, idempotencyKey) =>
      send({
        method: 'DELETE',
        path: shipmentPath(referenceId),
        schema: ShipmentSchema,
        idempotencyKey,
      }),
    trackShipment: (referenceId) =>
      send({
        method: 'GET',
        path: `${shipmentPath(referenceId)}/tracking`,
        schema: ShipmentTrackingSchema,
      }),
  };
}

function delay(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}
