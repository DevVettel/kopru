import { randomHex } from '@kopru/core';

/** İstek kimliğinin taşındığı başlık (istek ve yanıt). */
export const REQUEST_ID_HEADER = 'X-Request-Id';

/** İstemcinin gönderebileceği istek kimliği biçimi; log enjeksiyonunu önlemek için kısıtlıdır. */
const INCOMING_REQUEST_ID = /^[A-Za-z0-9._:-]{1,128}$/;

/**
 * İsteğin kimliğini belirler: istemci geçerli bir `X-Request-Id` gönderdiyse o,
 * aksi halde `req_` ön ekli rastgele bir kimlik kullanılır.
 *
 * @param incoming - İstekteki `X-Request-Id` başlığı
 */
export function resolveRequestId(incoming: string | undefined): string {
  if (incoming !== undefined && INCOMING_REQUEST_ID.test(incoming)) return incoming;
  return `req_${randomHex(12)}`;
}
