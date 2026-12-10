import {
  ValidationError,
  err,
  getCityName,
  ok,
  toValidationIssues,
  type CreateShipmentRequest,
  type KopruError,
  type Result,
  type ShipmentLookup,
  type ValidationIssue,
} from '@kopru/core';
import type { ArasConfig } from '../config.js';
import { ARAS_PROVIDER_ID } from '../errors.js';
import { ArasOrderSchema, type ArasOrder } from '../schemas/request.js';

/** Aras alanı → core alanı; doğrulama hatalarının kullanıcıya tanıdık yolla dönmesi için. */
const FIELD_PATHS: Readonly<Record<string, string>> = {
  TradingWaybillNumber: 'referenceId',
  InvoiceNumber: 'referenceId',
  IntegrationCode: 'referenceId',
  ReceiverName: 'recipient.name',
  ReceiverAddress: 'recipient.address',
  ReceiverPhone1: 'recipient.phone',
  ReceiverCityName: 'recipient.address.cityCode',
  ReceiverTownName: 'recipient.address.district',
  ReceiverQuarterName: 'recipient.address.neighborhood',
  VolumetricWeight: 'desi',
  Weight: 'weightKg',
  PieceCount: 'pieceCount',
  Description: 'description',
};

/** Ödeme tipi → Aras `PayorTypeCode` (`NOTES.md` §3, varsayım). */
const PAYOR_TYPE_CODES = { sender: '1', recipient: '2' } as const;

const TURKISH_PHONE_PREFIX = '+90';

function validationError(message: string, issues: ValidationIssue[]): ValidationError {
  return new ValidationError({
    message,
    provider: ARAS_PROVIDER_ID,
    details: { issues },
  });
}

/** E.164 numarayı Aras'ın beklediği 10 haneye çevirir; Türkiye dışı numaralar olduğu gibi kalır. */
function toArasPhone(phone: string): string {
  return phone.startsWith(TURKISH_PHONE_PREFIX) ? phone.slice(TURKISH_PHONE_PREFIX.length) : phone;
}

/**
 * Core gönderi isteğini Aras `Order` kaydına çevirir. Saf fonksiyondur.
 *
 * - `referenceId` entegrasyon kodu (`IntegrationCode`), sevk irsaliye numarası
 *   (`TradingWaybillNumber`) ve fatura numarası (`InvoiceNumber`) olur.
 * - Gönderen bilgisi Aras hesabından alındığı için `sender` gönderilmez.
 * - Aras biçim kurallarını karşılamayan değerler ağ isteği yapılmadan `VALIDATION_FAILED` döner.
 */
export function toArasOrder(
  input: CreateShipmentRequest,
  config: Pick<ArasConfig, 'username' | 'password'>,
): Result<ArasOrder, KopruError> {
  const { recipient } = input;
  const { address } = recipient;
  const order = {
    UserName: config.username,
    Password: config.password,
    TradingWaybillNumber: input.referenceId,
    InvoiceNumber: input.referenceId,
    ReceiverName: recipient.name,
    ReceiverAddress: [address.neighborhood, address.addressLine]
      .filter((part) => part !== undefined)
      .join(', '),
    ReceiverPhone1: toArasPhone(recipient.phone),
    ReceiverCityName: getCityName(address.cityCode),
    ReceiverTownName: address.district,
    ...(input.desi === undefined ? {} : { VolumetricWeight: String(input.desi) }),
    ...(input.weightKg === undefined ? {} : { Weight: String(input.weightKg) }),
    PieceCount: String(input.pieceCount),
    IntegrationCode: input.referenceId,
    ...(input.description === undefined ? {} : { Description: input.description }),
    ...(address.neighborhood === undefined ? {} : { ReceiverQuarterName: address.neighborhood }),
    PayorTypeCode: PAYOR_TYPE_CODES[input.paymentType],
    IsWorldWide: '0',
    IsCod: '0',
  };

  const parsed = ArasOrderSchema.safeParse(order);
  if (parsed.success) return ok(parsed.data);
  const issues = toValidationIssues(parsed.error).map((issue) => {
    const [field = '', ...rest] = issue.path.split('.');
    const mapped = FIELD_PATHS[field];
    return mapped === undefined ? issue : { ...issue, path: [mapped, ...rest].join('.') };
  });
  return err(
    validationError(
      `Shipment does not satisfy Aras field rules: ${issues.map((i) => `${i.path}: ${i.message}`).join('; ')}`,
      issues,
    ),
  );
}

/**
 * Gönderi arama anahtarından Aras entegrasyon kodunu (`IntegrationCode`) çıkarır. Sipariş
 * iptali ve takip sorguları entegrasyon koduyla yapıldığı için `referenceId` zorunludur.
 */
export function toIntegrationCode(lookup: ShipmentLookup): Result<string, KopruError> {
  if (lookup.referenceId !== undefined) return ok(lookup.referenceId);
  return err(
    validationError(
      'Aras lookups require referenceId (IntegrationCode); trackingNumber alone is not supported',
      [{ path: 'referenceId', code: 'custom', message: 'Required for Aras' }],
    ),
  );
}
