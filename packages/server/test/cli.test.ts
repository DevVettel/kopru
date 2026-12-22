import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  IYZICO_MOCK_API_KEY,
  IYZICO_MOCK_SECRET_KEY,
  IYZICO_MOCK_SUCCESS_CARD,
  YURTICI_MOCK_DELIVERED_KEY,
  YURTICI_MOCK_PASSWORD,
  YURTICI_MOCK_USERNAME,
} from '@kopru/mock-server';
import { afterEach, describe, expect, it } from 'vitest';
import { CLI_USAGE, parseCliArgs, runCli, type CliIO, type RunCliResult } from '../src/cli/run.js';
import type { RunningServer } from '../src/index.js';
import { API_KEY, chargeBody, mockUrl } from './fixtures.js';

/** Testin çıktısını toplayan CLI bağlantıları. */
function testIO(env: CliIO['env'], cwd = mkdtempSync(join(tmpdir(), 'kopru-cli-'))) {
  const out: string[] = [];
  const err: string[] = [];
  const io: CliIO = {
    out: (line) => out.push(line),
    err: (line) => err.push(line),
    env,
    cwd,
  };
  return { io, out, err };
}

/** Mock server'a yönlendirilmiş iyzico + Yurtiçi ortamı. */
function mockEnv(): CliIO['env'] {
  return {
    KOPRU_SERVER_API_KEYS: API_KEY,
    KOPRU_PAYMENT_PROVIDER: 'iyzico',
    KOPRU_IYZICO_API_KEY: IYZICO_MOCK_API_KEY,
    KOPRU_IYZICO_SECRET_KEY: IYZICO_MOCK_SECRET_KEY,
    KOPRU_IYZICO_BASE_URL: `${mockUrl()}/iyzico`,
    KOPRU_CARGO_PROVIDER: 'yurtici',
    KOPRU_YURTICI_USERNAME: YURTICI_MOCK_USERNAME,
    KOPRU_YURTICI_PASSWORD: YURTICI_MOCK_PASSWORD,
    KOPRU_YURTICI_BASE_URL: `${mockUrl()}/yurtici`,
  };
}

const running: RunningServer[] = [];

afterEach(async () => {
  await Promise.all(running.splice(0).map((server) => server.stop()));
});

function started(result: RunCliResult): RunningServer {
  if (result.kind !== 'started')
    throw new Error(`Expected the server to start, got ${result.kind}`);
  running.push(result.server);
  return result.server;
}

describe('parseCliArgs', () => {
  it('seçenekleri ayrıştırır', () => {
    expect(parseCliArgs(['-p', '8080', '--host', '0.0.0.0', '--insecure-no-auth'])).toEqual({
      ok: true,
      value: { port: 8080, host: '0.0.0.0', insecureNoAuth: true, help: false },
    });
  });

  it('bilinmeyen seçeneği ve geçersiz portu reddeder', () => {
    expect(parseCliArgs(['--prot', '1'])).toMatchObject({ ok: false });
    expect(parseCliArgs(['--port', '70000'])).toMatchObject({
      ok: false,
      message: expect.stringContaining('port') as unknown,
    });
  });
});

describe('runCli', () => {
  it('--help kullanım metnini yazar', async () => {
    const { io, out } = testIO({});
    expect(await runCli(['--help'], io)).toEqual({ kind: 'exit', code: 0 });
    expect(out).toEqual([CLI_USAGE]);
  });

  it('hatalı argümanda 1 ile çıkar', async () => {
    const { io, err } = testIO({});
    expect(await runCli(['--nope'], io)).toEqual({ kind: 'exit', code: 1 });
    expect(err[0]).toMatch(/^Hata: /);
  });

  it('konfigürasyon hatasında başlamaz ve anlaşılır mesajla 1 ile çıkar', async () => {
    const badProvider = testIO({ KOPRU_SERVER_API_KEYS: API_KEY, KOPRU_CARGO_PROVIDER: 'yurtici' });
    expect(await runCli([], badProvider.io)).toEqual({ kind: 'exit', code: 1 });
    expect(badProvider.err[0]).toMatch(/Invalid configuration for provider "yurtici": username/);

    const noKeys = testIO({ ...mockEnv(), KOPRU_SERVER_API_KEYS: undefined });
    expect(await runCli([], noKeys.io)).toEqual({ kind: 'exit', code: 1 });
    expect(noKeys.err[0]).toMatch(/Hata: .*API key/i);

    const noProvider = testIO({ KOPRU_SERVER_API_KEYS: API_KEY });
    expect(await runCli([], noProvider.io)).toEqual({ kind: 'exit', code: 1 });
    expect(noProvider.err[0]).toContain('At least one provider');

    const missingFile = testIO({ KOPRU_SERVER_API_KEYS: API_KEY });
    expect(await runCli(['--config', 'yok.json'], missingFile.io)).toEqual({
      kind: 'exit',
      code: 1,
    });
    expect(missingFile.err[0]).toContain('Could not read config file');
  });

  it('çalışma dizinindeki kopru.config.json dosyasını okur', async () => {
    const cwd = mkdtempSync(join(tmpdir(), 'kopru-cli-file-'));
    writeFileSync(
      join(cwd, 'kopru.config.json'),
      JSON.stringify({
        server: { apiKeys: [API_KEY] },
        cargo: {
          provider: 'yurtici',
          config: {
            username: YURTICI_MOCK_USERNAME,
            password: YURTICI_MOCK_PASSWORD,
            baseUrl: `${mockUrl()}/yurtici`,
          },
        },
      }),
    );
    const { io, err } = testIO({}, cwd);
    const server = started(await runCli(['--port', '0'], io));
    expect(err[0]).toContain('kargo: yurtici');

    const response = await fetch(
      `${server.url}/v1/cargo/shipments/${YURTICI_MOCK_DELIVERED_KEY}/tracking`,
      { headers: { Authorization: `Bearer ${API_KEY}` } },
    );
    expect(response.status).toBe(200);
  });

  it('ortamdan yapılandırılan sunucu HTTP üzerinden çalışır; loglarda hassas veri yoktur', async () => {
    const { io, out, err } = testIO(mockEnv());
    const server = started(await runCli(['--port', '0'], io));
    expect(err[0]).toBe(`Köprü server çalışıyor: ${server.url} (ödeme: iyzico, kargo: yurtici)`);

    const response = await fetch(`${server.url}/v1/payments/charge?debug=${API_KEY}`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${API_KEY}`,
        'Content-Type': 'application/json',
        'Idempotency-Key': 'cli-charge-1',
      },
      body: JSON.stringify(chargeBody(IYZICO_MOCK_SUCCESS_CARD, 'ORDER-CLI-1')),
    });
    expect(response.status).toBe(200);
    await server.stop();
    running.length = 0;

    const events = out.map((line) => JSON.parse(line) as Record<string, unknown>);
    expect(events).toContainEqual(
      expect.objectContaining({
        type: 'request',
        level: 'info',
        method: 'POST',
        path: '/v1/payments/charge',
        status: 200,
      }) as unknown,
    );
    expect(events.some((event) => event.type === 'upstream')).toBe(true);

    const log = out.join('\n');
    for (const secret of [
      IYZICO_MOCK_SUCCESS_CARD,
      IYZICO_MOCK_SECRET_KEY,
      IYZICO_MOCK_API_KEY,
      API_KEY,
      // Alıcının TCKN'si (sentetik).
      '10000000146',
      '"cvc"',
    ]) {
      expect(log, `log must not contain ${secret}`).not.toContain(secret);
    }
  });
});
