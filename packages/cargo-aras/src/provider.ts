import { defineCargoProvider } from '@kopru/core';
import { ArasConfigSchema } from './config.js';
import { ARAS_PROVIDER_ID } from './errors.js';
import {
  toCancelledShipment,
  toCreatedShipment,
  toPendingTracking,
  toShipmentTracking,
} from './mappers/results.js';
import { toArasOrder, toIntegrationCode } from './mappers/shipment.js';
import {
  CancelDispatchResponseSchema,
  GetCargoInfoResponseSchema,
  GetCargoTransactionResponseSchema,
  GetOrderResponseSchema,
  SetOrderResponseSchema,
} from './schemas/response.js';
import { callAras } from './soap.js';

/**
 * Aras Kargo sağlayıcısı fabrikası. Konfigürasyon geçersizse `ConfigurationError` fırlatır.
 *
 * Yetenekler: `createShipment`, `cancelShipment`, `trackShipment`. Kapıda ödeme, alanların
 * anlamı doğrulanana kadar desteklenmez (`NOTES.md` §6).
 *
 * @example
 * const cargo = createCargoClient({
 *   provider: aras({ username: '…', password: '…', customerCode: '…', sandbox: true }),
 * });
 */
export const aras = defineCargoProvider({
  id: ARAS_PROVIDER_ID,
  configSchema: ArasConfigSchema,
  capabilities: ['createShipment', 'cancelShipment', 'trackShipment'],
  create: (config) => {
    const credentials = { userName: config.username, password: config.password };
    const queryCredentials = { username: config.username, password: config.password };

    return {
      async createShipment(input, ctx) {
        const order = toArasOrder(input, config);
        if (!order.ok) return order;
        const response = await callAras(config, ctx, {
          operation: 'SetOrder',
          fields: { orderInfo: { Order: order.value }, ...credentials },
          responseSchema: SetOrderResponseSchema,
        });
        if (!response.ok) return response;
        return toCreatedShipment(response.value, input.referenceId);
      },

      async cancelShipment(input, ctx) {
        const integrationCode = toIntegrationCode(input);
        if (!integrationCode.ok) return integrationCode;
        const response = await callAras(config, ctx, {
          operation: 'CancelDispatch',
          fields: { ...credentials, integrationCode: integrationCode.value },
          responseSchema: CancelDispatchResponseSchema,
        });
        if (!response.ok) return response;
        return toCancelledShipment(response.value, integrationCode.value);
      },

      /**
       * Önce kargo bilgisi sorgulanır. Kayıt yoksa gönderi henüz teslim alınmamıştır; siparişin
       * varlığı `GetOrderWithIntegrationCode` ile kontrol edilir. Kayıt varsa hareket geçmişi
       * `GetCargoTransaction` ile alınır. Her durumda en fazla iki istek yapılır.
       */
      async trackShipment(input, ctx) {
        const integrationCode = toIntegrationCode(input);
        if (!integrationCode.ok) return integrationCode;
        const info = await callAras(config, ctx, {
          operation: 'GetCargoInfo',
          fields: {
            ...queryCredentials,
            customerCode: config.customerCode,
            integrationCode: integrationCode.value,
          },
          responseSchema: GetCargoInfoResponseSchema,
          idempotent: true,
        });
        if (!info.ok) return info;

        const [cargo] = info.value.GetCargoInfoResult;
        if (cargo === undefined) {
          const order = await callAras(config, ctx, {
            operation: 'GetOrderWithIntegrationCode',
            fields: { ...credentials, integrationCode: integrationCode.value },
            responseSchema: GetOrderResponseSchema,
            idempotent: true,
          });
          if (!order.ok) return order;
          return toPendingTracking(order.value, integrationCode.value);
        }

        const transactions = await callAras(config, ctx, {
          operation: 'GetCargoTransaction',
          fields: {
            ...queryCredentials,
            code: config.customerCode,
            integrationCode: integrationCode.value,
          },
          responseSchema: GetCargoTransactionResponseSchema,
          idempotent: true,
        });
        if (!transactions.ok) return transactions;
        return toShipmentTracking(
          cargo,
          transactions.value.GetCargoTransactionResult,
          integrationCode.value,
        );
      },
    };
  },
});
