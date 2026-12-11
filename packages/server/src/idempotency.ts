import { z } from 'zod';

/** İstemcinin idempotency anahtarını gönderdiği başlık. */
export const IDEMPOTENCY_KEY_HEADER = 'Idempotency-Key';

/** Kayıttan tekrar verilen yanıtlara eklenen başlık. */
export const IDEMPOTENT_REPLAY_HEADER = 'Idempotent-Replayed';

/** Varsayılan kayıt ömrü: 24 saat. */
export const DEFAULT_IDEMPOTENCY_TTL_MS = 24 * 60 * 60 * 1000;

/** `Idempotency-Key` değeri: 1–255 karakter, boşluksuz yazdırılabilir ASCII. */
export const IdempotencyKeySchema = z
  .string()
  .regex(/^[\x21-\x7E]{1,255}$/, 'Idempotency-Key must be 1-255 printable ASCII characters');

/** Kaydedilen HTTP yanıtı. */
export interface StoredResponse {
  readonly status: number;
  readonly contentType: string;
  readonly body: string;
}

/** `IdempotencyStore.begin` sonucu. */
export type IdempotencyBeginResult =
  /** Anahtar bu istek için kilitlendi; işlem yapılabilir. */
  | { readonly state: 'acquired' }
  /** Aynı anahtarla bir istek hâlâ işleniyor. */
  | { readonly state: 'in_progress'; readonly fingerprint: string }
  /** Anahtarın kayıtlı yanıtı var. */
  | {
      readonly state: 'completed';
      readonly fingerprint: string;
      readonly response: StoredResponse;
    };

/**
 * Idempotency kayıtlarının deposu (ADR-0009). Birden çok sunucu örneği çalışıyorsa
 * paylaşılan bir depo (örn. Redis) ile uygulanmalıdır; `begin` atomik olmalıdır.
 */
export interface IdempotencyStore {
  /**
   * Anahtarı atomik olarak kilitler. Anahtar zaten varsa mevcut durumunu döner.
   *
   * @param key - Kayıt anahtarı (API anahtarı kimliği + uç + `Idempotency-Key`)
   * @param fingerprint - İstek gövdesinin SHA-256 parmak izi
   * @param ttlMs - Kaydın ömrü
   */
  begin(key: string, fingerprint: string, ttlMs: number): Promise<IdempotencyBeginResult>;
  /** İşlenen isteğin yanıtını kaydeder ve kilidi kaldırır. */
  complete(key: string, response: StoredResponse, ttlMs: number): Promise<void>;
  /** Yanıt kaydedilmeden kilidi bırakır (örn. beklenmeyen hata); anahtar yeniden kullanılabilir. */
  release(key: string): Promise<void>;
}

/** `createMemoryIdempotencyStore` seçenekleri. */
export interface MemoryIdempotencyStoreOptions {
  /** Zaman kaynağı (ms); testlerde sabitlenebilir. Varsayılan: `Date.now`. */
  now?: () => number;
  /**
   * Tutulacak en fazla kayıt sayısı. Aşıldığında önce süresi dolanlar, ardından en
   * eski tamamlanmış kayıtlar silinir; işlemdeki kayıtlar silinmez. Varsayılan: 10000.
   */
  maxEntries?: number;
}

interface MemoryEntry {
  fingerprint: string;
  response: StoredResponse | undefined;
  expiresAt: number;
}

/**
 * Bellek içi, TTL'li idempotency deposu. Tek sunucu örneği için uygundur; kayıtlar
 * süreç yeniden başladığında kaybolur.
 */
export function createMemoryIdempotencyStore(
  options: MemoryIdempotencyStoreOptions = {},
): IdempotencyStore {
  const now = options.now ?? Date.now;
  const maxEntries = options.maxEntries ?? 10_000;
  const entries = new Map<string, MemoryEntry>();

  function live(key: string): MemoryEntry | undefined {
    const entry = entries.get(key);
    if (entry === undefined) return undefined;
    if (entry.expiresAt > now()) return entry;
    entries.delete(key);
    return undefined;
  }

  function evict(): void {
    if (entries.size < maxEntries) return;
    const time = now();
    for (const [key, entry] of entries) {
      if (entry.expiresAt <= time) entries.delete(key);
    }
    // Map ekleme sırasını korur; en eski tamamlanmış kayıtlar önce silinir.
    for (const [key, entry] of entries) {
      if (entries.size < maxEntries) break;
      if (entry.response !== undefined) entries.delete(key);
    }
  }

  return {
    begin(key, fingerprint, ttlMs) {
      const existing = live(key);
      if (existing === undefined) {
        evict();
        entries.set(key, { fingerprint, response: undefined, expiresAt: now() + ttlMs });
        return Promise.resolve({ state: 'acquired' });
      }
      if (existing.response === undefined) {
        return Promise.resolve({ state: 'in_progress', fingerprint: existing.fingerprint });
      }
      return Promise.resolve({
        state: 'completed',
        fingerprint: existing.fingerprint,
        response: existing.response,
      });
    },
    complete(key, response, ttlMs) {
      const entry = entries.get(key);
      if (entry !== undefined) {
        entry.response = response;
        entry.expiresAt = now() + ttlMs;
      }
      return Promise.resolve();
    },
    release(key) {
      const entry = entries.get(key);
      if (entry?.response === undefined) entries.delete(key);
      return Promise.resolve();
    },
  };
}
