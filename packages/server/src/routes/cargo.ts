import {
  CreateShipmentRequestSchema,
  ShipmentLookupSchema,
  err,
  fromZodError,
  ok,
  validate,
  type CargoClient,
  type KopruError,
  type Result,
  type ShipmentLookup,
} from '@kopru/core';
import { z } from 'zod';
import type { Operation, OperationRequest } from '../operation.js';

/** Kargo uçlarının yolları. */
export const CARGO_PATHS = {
  shipments: '/v1/cargo/shipments',
  shipment: '/v1/cargo/shipments/:id',
  tracking: '/v1/cargo/shipments/:id/tracking',
} as const;

/** Yoldaki `:id` değerinin hangi anahtar olduğunu belirten `by` sorgu parametresi. */
export const ShipmentIdTypeSchema = z
  .enum(['referenceId', 'trackingNumber'])
  .default('referenceId');

/**
 * Yoldaki gönderi kimliğini `ShipmentLookup`'a çevirir. `?by=trackingNumber` verilirse
 * kimlik takip numarası, aksi halde gönderi referansı olarak yorumlanır.
 */
export function lookupFromRequest(request: OperationRequest): Result<ShipmentLookup, KopruError> {
  const by = ShipmentIdTypeSchema.safeParse(request.query('by'));
  if (!by.success) return err(fromZodError(by.error));
  const lookup = validate(ShipmentLookupSchema, { [by.data]: request.param('id') });
  return lookup.ok ? ok(lookup.value) : lookup;
}

/**
 * Kargo uçlarının işlemleri.
 *
 * @param cargo - Yapılandırılmış kargo istemcisi
 */
export function cargoOperations(
  cargo: CargoClient,
): Record<'createShipment' | 'cancelShipment' | 'trackShipment', Operation> {
  return {
    createShipment: {
      hasBody: true,
      idempotent: true,
      successStatus: 201,
      run: async ({ body }) => {
        const input = validate(CreateShipmentRequestSchema, body);
        return input.ok ? cargo.createShipment(input.value) : input;
      },
    },
    cancelShipment: {
      hasBody: false,
      idempotent: true,
      successStatus: 200,
      run: async (request) => {
        const lookup = lookupFromRequest(request);
        return lookup.ok ? cargo.cancelShipment(lookup.value) : lookup;
      },
    },
    trackShipment: {
      hasBody: false,
      idempotent: false,
      successStatus: 200,
      run: async (request) => {
        const lookup = lookupFromRequest(request);
        return lookup.ok ? cargo.trackShipment(lookup.value) : lookup;
      },
    },
  };
}
