import type { KopruErrorCode, PaymentNotificationStatus } from '@kopru/core';

/** Tamamlanan HTTP isteği. Gövde, sorgu ve başlıklar loglanmaz. */
export interface RequestLogEvent {
  readonly type: 'request';
  readonly requestId: string;
  readonly method: string;
  /** İstek yolu (sorgu dizesi olmadan). */
  readonly path: string;
  readonly status: number;
  readonly durationMs: number;
  /** İsteği yapan API anahtarının kimliği (anahtarın kendisi değil). */
  readonly apiKeyId?: string;
  /** Hata yanıtıysa Köprü hata kodu. */
  readonly errorCode?: KopruErrorCode;
  /** Yanıt idempotency kaydından tekrar verildiyse `true`. */
  readonly idempotentReplay?: boolean;
}

/** Sağlayıcıya giden HTTP isteği (core HTTP istemcisinin maskeli olayından üretilir). */
export interface UpstreamLogEvent {
  readonly type: 'upstream';
  readonly method: string;
  /** Maskelenmiş adres. */
  readonly url: string;
  readonly status: number | undefined;
  readonly durationMs: number;
  readonly attempt: number;
  readonly errorCode?: KopruErrorCode;
}

/** İşlenen sağlayıcı bildirimi. */
export interface NotificationLogEvent {
  readonly type: 'notification';
  readonly requestId: string;
  readonly provider: string;
  readonly orderId: string;
  readonly status: PaymentNotificationStatus;
}

/** Beklenmeyen hata. Mesaj maskelenmiştir; yığın izi loglanmaz. */
export interface ErrorLogEvent {
  readonly type: 'error';
  readonly requestId: string;
  readonly message: string;
}

/** Başlangıç uyarıları (örn. kimlik doğrulamanın kapalı olması). */
export interface WarningLogEvent {
  readonly type: 'warning';
  readonly message: string;
}

/** Sunucunun ürettiği log olayları. Hiçbiri kart, anahtar veya kimlik verisi içermez. */
export type ServerLogEvent =
  RequestLogEvent | UpstreamLogEvent | NotificationLogEvent | ErrorLogEvent | WarningLogEvent;

/** Log olaylarını alan fonksiyon. */
export type ServerLogger = (event: ServerLogEvent) => void;

/**
 * Olayları zaman damgalı tek satırlık JSON olarak yazan logger oluşturur.
 *
 * @param write - Satırı yazan fonksiyon (örn. `process.stdout`)
 * @param now - Zaman kaynağı; testlerde sabitlenebilir
 */
export function createJsonLineLogger(
  write: (line: string) => void,
  now: () => Date = () => new Date(),
): ServerLogger {
  return (event) => {
    const level = event.type === 'error' ? 'error' : event.type === 'warning' ? 'warn' : 'info';
    write(JSON.stringify({ time: now().toISOString(), level, ...event }));
  };
}

/** Logger hatasının isteği bozmaması için güvenli çağrı. */
export function safeLog(logger: ServerLogger | undefined, event: ServerLogEvent): void {
  try {
    logger?.(event);
  } catch {
    // Log hedefindeki bir hata isteği etkilememelidir.
  }
}
