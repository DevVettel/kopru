import { describe, expect, it } from 'vitest';
import { z } from 'zod';
import {
  NetworkError,
  buildSoapEnvelope,
  callSoapOperation,
  err,
  ok,
  type HttpRequest,
  type HttpResponse,
  type ProviderContext,
  type SoapOperationCall,
} from '../src/index.js';

function context(
  response: HttpResponse | NetworkError,
  signal?: AbortSignal,
): ProviderContext & { requests: HttpRequest[] } {
  const requests: HttpRequest[] = [];
  return {
    requests,
    signal,
    now: () => new Date('2026-12-10T10:00:00Z'),
    http: {
      request(request) {
        requests.push(request);
        return Promise.resolve(response instanceof NetworkError ? err(response) : ok(response));
      },
    },
  };
}

const xml = (body: string) =>
  `<?xml version="1.0"?><s:Envelope xmlns:s="http://schemas.xmlsoap.org/soap/envelope/"><s:Body>${body}</s:Body></s:Envelope>`;

const call: SoapOperationCall<z.ZodObject<{ code: z.ZodString }>> = {
  provider: 'acme',
  providerName: 'Acme',
  url: 'https://acme.test/service.asmx',
  operation: 'Ping',
  envelope: buildSoapEnvelope({ body: { Ping: { '@_xmlns': 'http://tempuri.org/' } } }),
  soapAction: '"http://tempuri.org/Ping"',
  responseSchema: z.object({ code: z.string() }),
};

const reply = (status: number, body: string): HttpResponse => ({ status, headers: {}, body });

describe('callSoapOperation', () => {
  it('SOAP 1.1 isteği gönderir ve <operation>Response elemanını doğrular', async () => {
    const controller = new AbortController();
    const ctx = context(
      reply(200, xml('<PingResponse xmlns="http://tempuri.org/"><code>0</code></PingResponse>')),
      controller.signal,
    );
    const result = await callSoapOperation(ctx, { ...call, idempotent: true });
    expect(result).toEqual({ ok: true, value: { code: '0' } });
    expect(ctx.requests[0]).toMatchObject({
      method: 'POST',
      url: 'https://acme.test/service.asmx',
      idempotent: true,
      signal: controller.signal,
      headers: {
        'Content-Type': 'text/xml; charset=utf-8',
        SOAPAction: '"http://tempuri.org/Ping"',
      },
    });
  });

  it('SOAP 1.2 için SOAPAction başlığı göndermez; yanıt elemanı adı değiştirilebilir', async () => {
    const ctx = context(reply(200, xml('<PingResult><code>1</code></PingResult>')));
    const result = await callSoapOperation(ctx, {
      ...call,
      version: '1.2',
      responseElement: 'PingResult',
    });
    expect(result).toEqual({ ok: true, value: { code: '1' } });
    expect(ctx.requests[0]?.headers).toEqual({
      'Content-Type': 'application/soap+xml; charset=utf-8',
      Accept: 'application/soap+xml',
    });
    expect(ctx.requests[0]?.idempotent).toBe(false);
  });

  it('ağ hatalarını olduğu gibi döner', async () => {
    const error = new NetworkError({ code: 'NETWORK_TIMEOUT', message: 'timeout' });
    expect(await callSoapOperation(context(error), call)).toEqual({ ok: false, error });
  });

  it('SOAP Fault, zarfsız 5xx, XML olmayan yanıt ve şema uyuşmazlığını eşler', async () => {
    const fault = await callSoapOperation(
      context(
        reply(
          500,
          xml(
            '<s:Fault><faultcode>s:Server</faultcode><faultstring>Hatalı şifre</faultstring></s:Fault>',
          ),
        ),
      ),
      call,
    );
    expect(fault.ok || fault.error).toMatchObject({
      code: 'PROVIDER_UNEXPECTED_RESPONSE',
      provider: 'acme',
      providerCode: 's:Server',
      providerMessage: 'Hatalı şifre',
    });

    const unavailable = await callSoapOperation(context(reply(503, '<html>Down')), call);
    expect(unavailable.ok || unavailable.error).toMatchObject({
      code: 'PROVIDER_UNAVAILABLE',
      provider: 'acme',
      message: 'Acme responded with HTTP 503',
    });

    const notXml = await callSoapOperation(context(reply(200, 'OK')), call);
    expect(notXml.ok || notXml.error).toMatchObject({
      code: 'PROVIDER_UNEXPECTED_RESPONSE',
      message: 'Acme Ping failed: Response is not XML',
    });

    const mismatch = await callSoapOperation(context(reply(200, xml('<Other/>'))), call);
    expect(mismatch.ok || mismatch.error.message).toBe(
      'Acme Ping response did not match the expected schema',
    );
    expect(mismatch.ok || mismatch.error.details).toHaveProperty('issues');
  });
});
