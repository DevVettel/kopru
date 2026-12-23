import {
  ChargeRequestSchema,
  ChargeResultSchema,
  CreateShipmentRequestSchema,
  InstallmentQueryRequestSchema,
  InstallmentQueryResultSchema,
  RefundRequestSchema,
  RefundResultSchema,
  ShipmentSchema,
  ShipmentTrackingSchema,
  ThreeDSCallbackSchema,
  ThreeDSInitRequestSchema,
  ThreeDSInitResultSchema,
} from '@kopru/core';
import { z } from 'zod';
import { ErrorEnvelopeSchema } from './errors.js';
import { IDEMPOTENCY_KEY_HEADER, IDEMPOTENT_REPLAY_HEADER } from './idempotency.js';
import { REQUEST_ID_HEADER } from './request-id.js';
import { CARGO_PATHS } from './routes/cargo.js';
import { PAYMENT_PATHS } from './routes/payments.js';

/** REST API sözleşmesinin sürümü (`/v1` yollarıyla birlikte değişir). */
export const API_VERSION = '1.0.0';

/** OpenAPI dokümanının (düz JSON) nesne düğümü. */
type JsonObject = Record<string, unknown>;

/** `/health` yanıtı şeması. */
export const HealthResponseSchema = z.object({ status: z.literal('ok') });

/** `/ready` yanıtı şeması. */
export const ReadyResponseSchema = z.object({
  status: z.enum(['ready', 'draining']),
  providers: z.object({
    payment: z.string().nullable(),
    cargo: z.string().nullable(),
  }),
});

/**
 * Zod şemasını OpenAPI 3.1 bileşen şemasına çevirir. İstek gövdeleri `input`, yanıtlar
 * `output` modunda üretilir (ADR-0008); `$schema` anahtarı bileşenlerde yer almaz.
 */
function component(schema: z.ZodType, io: 'input' | 'output', description?: string): JsonObject {
  const json = z.toJSONSchema(schema, { io, target: 'draft-2020-12' });
  delete json.$schema;
  return description === undefined ? { ...json } : { ...json, description };
}

const ref = (name: string): JsonObject => ({ $ref: `#/components/schemas/${name}` });

const jsonContent = (name: string): JsonObject => ({
  'application/json': { schema: ref(name) },
});

const ERROR_RESPONSE: JsonObject = {
  description: 'Köprü hata zarfı; HTTP durum kodu hata kategorisine göre belirlenir.',
  content: jsonContent('ErrorEnvelope'),
};

const IDEMPOTENCY_PARAMETER: JsonObject = {
  name: IDEMPOTENCY_KEY_HEADER,
  in: 'header',
  required: false,
  description:
    'Tekrarlanan isteğin işlemi ikinci kez yapmasını önler. Aynı anahtar ve aynı istek kayıtlı yanıtı döner; farklı istek 422 (IDEMPOTENCY_KEY_CONFLICT), ilk istek sürerken 409 (IDEMPOTENCY_REQUEST_IN_PROGRESS).',
  schema: { type: 'string', minLength: 1, maxLength: 255, pattern: '^[\\x21-\\x7E]+$' },
};

const SHIPMENT_ID_PARAMETERS: unknown[] = [
  {
    name: 'id',
    in: 'path',
    required: true,
    description: 'Gönderi referansı (varsayılan) veya `by=trackingNumber` ile takip numarası.',
    schema: { type: 'string', minLength: 1 },
  },
  {
    name: 'by',
    in: 'query',
    required: false,
    schema: { type: 'string', enum: ['referenceId', 'trackingNumber'], default: 'referenceId' },
  },
];

const RESPONSE_HEADERS: JsonObject = {
  [REQUEST_ID_HEADER]: {
    description: 'İsteğin kimliği; hata zarfındaki `requestId` ile aynıdır.',
    schema: { type: 'string' },
  },
};

interface OperationSpec {
  operationId: string;
  summary: string;
  description?: string;
  tag: 'payments' | 'cargo';
  request?: string;
  response: string;
  successStatus?: 200 | 201;
  idempotent?: boolean;
  parameters?: unknown[];
}

function operation(spec: OperationSpec): JsonObject {
  const parameters: unknown[] = [
    ...(spec.idempotent === true ? [IDEMPOTENCY_PARAMETER] : []),
    ...(spec.parameters ?? []),
  ];
  const successHeaders: JsonObject =
    spec.idempotent === true
      ? {
          ...RESPONSE_HEADERS,
          [IDEMPOTENT_REPLAY_HEADER]: {
            description: 'Yanıt idempotency kaydından tekrar verildiyse `true`.',
            schema: { type: 'string', enum: ['true'] },
          },
        }
      : RESPONSE_HEADERS;
  return {
    operationId: spec.operationId,
    summary: spec.summary,
    ...(spec.description === undefined ? {} : { description: spec.description }),
    tags: [spec.tag],
    ...(parameters.length > 0 ? { parameters } : {}),
    ...(spec.request === undefined
      ? {}
      : { requestBody: { required: true, content: jsonContent(spec.request) } }),
    responses: {
      [String(spec.successStatus ?? 200)]: {
        description: 'Başarılı.',
        headers: successHeaders,
        content: jsonContent(spec.response),
      },
      default: ERROR_RESPONSE,
    },
  };
}

/**
 * Sunucunun OpenAPI 3.1 dokümanını üretir. Şemalar core'daki Zod şemalarından
 * `z.toJSONSchema()` ile türetilir; çapraz alan kuralları (`refine`) açıklamada yer alır
 * ve çalışma zamanında Zod ile doğrulanır.
 */
export function buildOpenApiDocument(): JsonObject {
  return {
    openapi: '3.1.0',
    info: {
      title: 'Köprü REST API',
      version: API_VERSION,
      description:
        "Türkiye'deki ödeme ve kargo sağlayıcıları için standart JSON/REST arayüzü. Tutarlar kuruş cinsinden tam sayıdır.",
      license: { name: 'MIT', identifier: 'MIT' },
    },
    tags: [
      { name: 'payments', description: 'Ödeme işlemleri' },
      { name: 'cargo', description: 'Kargo işlemleri' },
      { name: 'system', description: 'Sağlık ve doküman uçları' },
    ],
    security: [{ bearerAuth: [] }],
    paths: {
      [PAYMENT_PATHS.charge]: {
        post: operation({
          operationId: 'charge',
          summary: 'Karttan tek adımda tahsilat (Non-3DS)',
          tag: 'payments',
          request: 'ChargeRequest',
          response: 'ChargeResult',
          idempotent: true,
        }),
      },
      [PAYMENT_PATHS.threeDSInit]: {
        post: operation({
          operationId: 'initThreeDS',
          summary: '3D Secure akışını başlatır',
          description:
            'Yanıttaki form alanları kart verisi taşıyabilir; loglanmamalı ve saklanmamalıdır. Bu yüzden `Idempotency-Key` desteklenmez, gönderilirse yok sayılır. Başlatma para çekmez, tekrarlanması güvenlidir.',
          tag: 'payments',
          request: 'ThreeDSInitRequest',
          response: 'ThreeDSInitResult',
        }),
      },
      [PAYMENT_PATHS.threeDSComplete]: {
        post: operation({
          operationId: 'completeThreeDS',
          summary: 'Banka callback verisiyle 3D Secure ödemesini tamamlar',
          tag: 'payments',
          request: 'ThreeDSCallback',
          response: 'ChargeResult',
          idempotent: true,
        }),
      },
      [PAYMENT_PATHS.refunds]: {
        post: operation({
          operationId: 'refund',
          summary: 'Tam veya kısmi iade',
          tag: 'payments',
          request: 'RefundRequest',
          response: 'RefundResult',
          idempotent: true,
        }),
      },
      [PAYMENT_PATHS.installmentsQuery]: {
        post: operation({
          operationId: 'queryInstallments',
          summary: 'BIN ve tutara göre taksit seçenekleri',
          tag: 'payments',
          request: 'InstallmentQueryRequest',
          response: 'InstallmentQueryResult',
        }),
      },
      '/v1/payments/notifications/{provider}': {
        post: {
          operationId: 'receivePaymentNotification',
          summary: 'Sağlayıcı bildirimi (webhook) alır',
          description:
            'API anahtarı yerine sağlayıcının imzasıyla korunur. Gövde sağlayıcının gönderdiği biçimde (JSON veya form) olduğu gibi okunur; yanıt sağlayıcının beklediği onaydır (örn. PayTR için düz metin `OK`).',
          tags: ['payments'],
          security: [],
          parameters: [
            {
              name: 'provider',
              in: 'path',
              required: true,
              description: 'Yapılandırılmış ödeme sağlayıcısının kimliği (örn. `iyzico`).',
              schema: { type: 'string' },
            },
          ],
          requestBody: {
            required: true,
            content: {
              'application/json': { schema: {} },
              'application/x-www-form-urlencoded': { schema: {} },
            },
          },
          responses: {
            '200': {
              description: 'Sağlayıcıya dönülen onay.',
              content: { '*/*': { schema: { type: 'string' } } },
            },
            default: ERROR_RESPONSE,
          },
        },
      },
      [CARGO_PATHS.shipments]: {
        post: operation({
          operationId: 'createShipment',
          summary: 'Gönderi oluşturur',
          tag: 'cargo',
          request: 'CreateShipmentRequest',
          response: 'Shipment',
          successStatus: 201,
          idempotent: true,
        }),
      },
      '/v1/cargo/shipments/{id}': {
        delete: operation({
          operationId: 'cancelShipment',
          summary: 'Gönderiyi iptal eder',
          tag: 'cargo',
          response: 'Shipment',
          idempotent: true,
          parameters: SHIPMENT_ID_PARAMETERS,
        }),
      },
      '/v1/cargo/shipments/{id}/tracking': {
        get: operation({
          operationId: 'trackShipment',
          summary: 'Gönderi durumu ve hareket geçmişi',
          tag: 'cargo',
          response: 'ShipmentTracking',
          parameters: SHIPMENT_ID_PARAMETERS,
        }),
      },
      '/health': {
        get: {
          operationId: 'health',
          summary: 'Canlılık kontrolü',
          tags: ['system'],
          security: [],
          responses: { '200': { description: 'Süreç çalışıyor.', content: jsonContent('Health') } },
        },
      },
      '/ready': {
        get: {
          operationId: 'ready',
          summary: 'Hazırlık kontrolü',
          tags: ['system'],
          security: [],
          responses: {
            '200': { description: 'İstek kabul ediliyor.', content: jsonContent('Ready') },
            '503': { description: 'Sunucu kapanıyor.', content: jsonContent('Ready') },
          },
        },
      },
      '/openapi.json': {
        get: {
          operationId: 'openApiDocument',
          summary: 'Bu doküman',
          tags: ['system'],
          security: [],
          responses: {
            '200': {
              description: 'OpenAPI 3.1 dokümanı.',
              content: { 'application/json': { schema: { type: 'object' } } },
            },
          },
        },
      },
    },
    components: {
      securitySchemes: {
        bearerAuth: {
          type: 'http',
          scheme: 'bearer',
          description: 'Sunucuya tanımlı API anahtarlarından biri (`KOPRU_SERVER_API_KEYS`).',
        },
      },
      schemas: {
        ChargeRequest: component(ChargeRequestSchema, 'input'),
        ChargeResult: component(ChargeResultSchema, 'output'),
        ThreeDSInitRequest: component(ThreeDSInitRequestSchema, 'input'),
        ThreeDSInitResult: component(ThreeDSInitResultSchema, 'output'),
        ThreeDSCallback: component(ThreeDSCallbackSchema, 'input'),
        RefundRequest: component(
          RefundRequestSchema,
          'input',
          '`amount` verilmezse tam iade yapılır; verilirse sağlayıcının `refund.partial` yeteneği gerekir.',
        ),
        RefundResult: component(RefundResultSchema, 'output'),
        InstallmentQueryRequest: component(InstallmentQueryRequestSchema, 'input'),
        InstallmentQueryResult: component(InstallmentQueryResultSchema, 'output'),
        CreateShipmentRequest: component(CreateShipmentRequestSchema, 'input'),
        Shipment: component(ShipmentSchema, 'output'),
        ShipmentTracking: component(ShipmentTrackingSchema, 'output'),
        ErrorEnvelope: component(ErrorEnvelopeSchema, 'output'),
        Health: component(HealthResponseSchema, 'output'),
        Ready: component(ReadyResponseSchema, 'output'),
      },
    },
  };
}
