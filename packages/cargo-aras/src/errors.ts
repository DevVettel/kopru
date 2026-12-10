import { createKopruError, type KopruError, type KopruErrorCode } from '@kopru/core';

/** Sağlayıcı kimliği; hatalarda `provider` alanına yazılır. */
export const ARAS_PROVIDER_ID = 'aras';

/** Aras'ın başarılı işlem sonuç kodu (`ResultCode`). */
export const ARAS_SUCCESS_CODE = '0';

function codes(code: KopruErrorCode, list: readonly string[]): [string, KopruErrorCode][] {
  return list.map((providerCode) => [providerCode, code]);
}

/**
 * Aras sonuç kodu (`ResultCode`) → Köprü hata kodu tablosu (ayrıntılar için `NOTES.md` §4).
 * Tabloda olmayan kodlar `PROVIDER_UNEXPECTED_RESPONSE` olur.
 */
export const ARAS_ERROR_MAP: ReadonlyMap<string, KopruErrorCode> = new Map([
  ...codes('PROVIDER_AUTHENTICATION_FAILED', ['1000']),
  ...codes('CARGO_ADDRESS_INVALID', ['938', '940', '941']),
  ...codes('VALIDATION_FAILED', ['935', '937', '939', '70022', '70027', '70030']),
]);

/** Aras yanıtındaki sonuç alanları. */
export interface ArasFailure {
  ResultCode?: string | undefined;
  ResultMessage?: string | undefined;
}

/**
 * Aras sonuç alanlarını standart `KopruError`'a çevirir. Saf fonksiyondur.
 *
 * @param failure - Yanıttaki `ResultCode` ve `ResultMessage`
 * @param operation - Hata mesajında kullanılacak operasyon adı
 */
export function mapArasError(failure: ArasFailure, operation: string): KopruError {
  const providerCode =
    failure.ResultCode === undefined || failure.ResultCode === '' ? undefined : failure.ResultCode;
  const code =
    (providerCode === undefined ? undefined : ARAS_ERROR_MAP.get(providerCode)) ??
    'PROVIDER_UNEXPECTED_RESPONSE';
  const providerMessage =
    failure.ResultMessage === undefined || failure.ResultMessage === ''
      ? undefined
      : failure.ResultMessage;
  return createKopruError({
    code,
    message:
      providerCode === undefined
        ? `Aras ${operation} returned no result code`
        : `Aras ${operation} failed with result code ${providerCode}`,
    provider: ARAS_PROVIDER_ID,
    ...(providerCode === undefined ? {} : { providerCode }),
    ...(providerMessage === undefined ? {} : { providerMessage }),
  });
}
