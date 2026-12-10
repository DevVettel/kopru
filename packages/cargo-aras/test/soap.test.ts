import { createHttpClient, ok, type HttpRequest, type ProviderContext } from '@kopru/core';
import { describe, expect, it } from 'vitest';
import { z } from 'zod';
import { ArasConfigSchema } from '../src/config.js';
import { buildArasEnvelope, callAras } from '../src/soap.js';

const config = ArasConfigSchema.parse({
  username: 'USER',
  password: 'super-secret',
  customerCode: '42',
  baseUrl: 'https://aras.test',
});

describe('buildArasEnvelope', () => {
  it('qualifies the operation and its children with the tempuri namespace', () => {
    expect(
      buildArasEnvelope('CancelDispatch', { userName: 'USER', integrationCode: 'R' }),
    ).toContain(
      '<soap:Body><CancelDispatch xmlns="http://tempuri.org/"><userName>USER</userName><integrationCode>R</integrationCode></CancelDispatch></soap:Body>',
    );
  });
});

describe('callAras', () => {
  it('sends the operation-specific SOAPAction and parses the response element', async () => {
    const requests: HttpRequest[] = [];
    const ctx: ProviderContext = {
      signal: undefined,
      now: () => new Date(),
      http: {
        request(request) {
          requests.push(request);
          return Promise.resolve(
            ok({
              status: 200,
              headers: {},
              body: '<soap:Envelope xmlns:soap="http://schemas.xmlsoap.org/soap/envelope/"><soap:Body><CancelDispatchResponse xmlns="http://tempuri.org/"><CancelDispatchResult><ResultCode>0</ResultCode></CancelDispatchResult></CancelDispatchResponse></soap:Body></soap:Envelope>',
            }),
          );
        },
      },
    };
    const result = await callAras(config, ctx, {
      operation: 'CancelDispatch',
      fields: { integrationCode: 'R' },
      responseSchema: z.object({ CancelDispatchResult: z.object({ ResultCode: z.string() }) }),
    });
    expect(result).toEqual({ ok: true, value: { CancelDispatchResult: { ResultCode: '0' } } });
    expect(requests[0]).toMatchObject({
      url: 'https://aras.test/arascargoservice.asmx',
      idempotent: false,
      headers: { SOAPAction: '"http://tempuri.org/CancelDispatch"' },
    });
  });

  it('never logs the web service password', async () => {
    const logs: string[] = [];
    const http = createHttpClient({
      retry: { retries: 0 },
      fetch: () => Promise.resolve(new Response('not xml', { status: 200 })),
      hooks: { onRequest: (event) => logs.push(event.body ?? '') },
    });
    await callAras(
      config,
      { http, signal: undefined, now: () => new Date() },
      {
        operation: 'SetOrder',
        fields: {
          orderInfo: { Order: { UserName: 'USER', Password: config.password } },
          userName: 'USER',
          password: config.password,
        },
        responseSchema: z.unknown(),
      },
    );
    expect(logs).toHaveLength(1);
    expect(logs[0]).not.toContain('super-secret');
    expect(logs[0]).toContain('<Password>[REDACTED]</Password>');
    expect(logs[0]).toContain('<password>[REDACTED]</password>');
  });
});
