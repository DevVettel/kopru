import { ConfigurationError, hash, safeEqual } from '@kopru/core';

/** API anahtarının en az uzunluğu; tahmin edilebilir kısa anahtarlar reddedilir. */
export const MIN_API_KEY_LENGTH = 16;

/** Tanımlı bir API anahtarı ve loglarda/idempotency kayıtlarında kullanılan kimliği. */
export interface ApiKeyEntry {
  /** Anahtarın SHA-256 özetinden türetilen, geri çevrilemeyen kimlik (örn. `key_1a2b3c4d5e6f`). */
  readonly id: string;
  /** Anahtarın SHA-256 özeti (hex); karşılaştırma bu özet üzerinden yapılır. */
  readonly digest: string;
}

/**
 * API anahtarlarını doğrular ve karşılaştırmaya hazır hale getirir. Anahtarın
 * kendisi bellekte yalnızca özet olarak tutulur.
 *
 * @param keys - Tanımlı API anahtarları
 * @throws {ConfigurationError} Anahtar listesi boşsa veya bir anahtar çok kısaysa
 */
export function createApiKeyEntries(keys: readonly string[]): readonly ApiKeyEntry[] {
  if (keys.length === 0) {
    throw new ConfigurationError({
      message:
        'At least one API key is required (KOPRU_SERVER_API_KEYS); use insecureNoAuth only for local development',
    });
  }
  return keys.map((key, index) => {
    if (key.length < MIN_API_KEY_LENGTH) {
      throw new ConfigurationError({
        message: `API key #${String(index + 1)} is shorter than ${String(MIN_API_KEY_LENGTH)} characters`,
      });
    }
    const digest = hash('sha256', key);
    return { id: `key_${digest.slice(0, 12)}`, digest };
  });
}

/**
 * `Authorization: Bearer <anahtar>` başlığını tanımlı anahtarlarla karşılaştırır.
 * Karşılaştırma özetler üzerinden sabit sürede yapılır ve eşleşme bulunsa da tüm
 * anahtarlar denenir; böylece süre, anahtarın varlığını ya da uzunluğunu ele vermez.
 *
 * @param authorization - `Authorization` başlığının değeri
 * @param entries - `createApiKeyEntries` çıktısı
 * @returns Eşleşen anahtar, yoksa `undefined`
 */
export function authenticate(
  authorization: string | undefined,
  entries: readonly ApiKeyEntry[],
): ApiKeyEntry | undefined {
  const match = /^Bearer[ \t]+(\S+)[ \t]*$/i.exec(authorization ?? '');
  const token = match?.[1];
  if (token === undefined) return undefined;

  const digest = hash('sha256', token);
  let found: ApiKeyEntry | undefined;
  for (const entry of entries) {
    if (safeEqual(entry.digest, digest) && found === undefined) found = entry;
  }
  return found;
}
