import type { ThreeDSAction } from '@kopru/core';

interface Form {
  url: string;
  method: 'GET' | 'POST';
  fields: Record<string, string>;
}

/** Sonsuz form zincirine karşı üst sınır; gerçek akışlar birkaç adımda biter. */
const MAX_STEPS = 5;

/**
 * Kullanıcının tarayıcısını taklit eder: `action`'daki formu gönderir ve dönen sayfalardaki
 * otomatik formları mağazanın callback adresine ulaşana kadar göndermeyi sürdürür
 * (yönlendirmeleri `fetch` izler). Gerçek bir uygulamada bu adımı tarayıcı yapar; siz
 * yalnızca `action`'ı kullanıcıya iletirsiniz.
 *
 * @returns Mağazanın callback yanıtının HTTP durum kodu
 */
export async function followThreeDS(action: ThreeDSAction): Promise<number> {
  let form: Form | undefined = action.type === 'html' ? parseForm(action.html) : action;
  if (form === undefined) throw new Error('3DS page does not contain a form');

  for (let step = 0; step < MAX_STEPS; step++) {
    const response = await submit(form);
    form = parseForm(await response.text());
    if (form === undefined) return response.status;
  }
  throw new Error('3DS flow did not reach the callback');
}

function submit({ url, method, fields }: Form): Promise<Response> {
  const params = new URLSearchParams(fields);
  if (method === 'POST') return fetch(url, { method, body: params });
  const target = new URL(url);
  for (const [name, value] of params) target.searchParams.set(name, value);
  return fetch(target);
}

/** Mock server'ın ürettiği sayfadan form adresini ve gizli alanları okur. */
function parseForm(html: string): Form | undefined {
  const url = /<form[^>]*\saction="([^"]+)"/.exec(html)?.[1];
  if (url === undefined) return undefined;
  const fields: Record<string, string> = {};
  for (const [, name, value] of html.matchAll(/name="([^"]+)" value="([^"]*)"/g)) {
    if (name !== undefined && value !== undefined) fields[name] = unescapeHtml(value);
  }
  return { url: unescapeHtml(url), method: 'POST', fields };
}

function unescapeHtml(text: string): string {
  return text
    .replaceAll('&lt;', '<')
    .replaceAll('&gt;', '>')
    .replaceAll('&quot;', '"')
    .replaceAll('&#39;', "'")
    .replaceAll('&amp;', '&');
}
