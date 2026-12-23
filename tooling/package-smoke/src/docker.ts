/**
 * Docker imajı duman testi: `@kopru/server` imajını derler, mock server'a yönlendirilmiş
 * ortam değişkenleriyle çalıştırır ve HTTP üzerinden denetler.
 *
 * Denetlenenler:
 * - İmajın derlenmesi ve root olmayan kullanıcıyla çalışması
 * - `/health`, `/ready` ve kimlik doğrulama
 * - Ödeme (iyzico): tahsilat, `Idempotency-Key` ile tekrar, 3DS başlatma/tamamlama, iade
 * - Kargo (Yurtiçi): gönderi oluşturma, takip, iptal
 * - Loglarda API anahtarı, sağlayıcı sırları, kart numarası ve TCKN olmaması
 * - `SIGTERM` ile düzgün kapanış (çıkış kodu 0)
 *
 * Mock server bu süreçte çalışır; `@kopru/mock-server` önceden derlenmiş olmalıdır
 * (`pnpm smoke:docker` bunu yapar). Docker gerekir.
 * Kullanım: `node src/docker.ts [--no-build] [--image <ad>]`
 */
import { execFileSync, spawnSync } from 'node:child_process';
import { resolve } from 'node:path';
import { parseArgs } from 'node:util';
import {
  IYZICO_MOCK_API_KEY,
  IYZICO_MOCK_SECRET_KEY,
  IYZICO_MOCK_SUCCESS_CARD,
  YURTICI_MOCK_DELIVERED_KEY,
  YURTICI_MOCK_PASSWORD,
  YURTICI_MOCK_USERNAME,
  startMockServer,
} from '@kopru/mock-server';

const ROOT = resolve(import.meta.dirname, '../../..');

/** Testte kullanılan sentetik API anahtarı. */
const API_KEY = 'docker-smoke-key-0123456789abcdef';

/** Sentetik ve algoritmik olarak geçerli TCKN. */
const IDENTITY_NUMBER = '10000000146';

function docker(args: readonly string[], options: { inherit?: boolean } = {}): string {
  try {
    return execFileSync('docker', args, {
      cwd: ROOT,
      encoding: 'utf8',
      stdio: ['ignore', options.inherit === true ? 'inherit' : 'pipe', 'inherit'],
    });
  } catch (error) {
    throw new Error(`Command failed: docker ${args.join(' ')}`, { cause: error });
  }
}

function step(message: string): void {
  console.log(`\n▸ ${message}`);
}

function check(condition: boolean, message: string): void {
  if (!condition) throw new Error(message);
  console.log(`  ${message}: ok`);
}

/** JSON nesnesi olan bir yanıtı okur. */
async function readObject(response: Response): Promise<Record<string, unknown>> {
  const value: unknown = await response.json();
  if (typeof value !== 'object' || value === null) throw new Error('Expected a JSON object');
  return { ...value };
}

/** 3DS HTML formundaki gizli alanları okur (tarayıcının yerine geçer). */
function formFields(html: string): Record<string, string> {
  const fields: Record<string, string> = {};
  for (const match of html.matchAll(/name="([^"]+)" value="([^"]*)"/g)) {
    const [, name, value] = match;
    if (name !== undefined && value !== undefined) fields[name] = value;
  }
  return fields;
}

/** Sunucu `/health` yanıtı verene kadar bekler. */
async function waitForHealth(url: string, timeoutMs: number): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  for (;;) {
    try {
      const response = await fetch(`${url}/health`);
      if (response.ok) return;
    } catch {
      // Sunucu henüz dinlemiyor.
    }
    if (Date.now() > deadline)
      throw new Error(`Server did not become healthy within ${String(timeoutMs)} ms`);
    await new Promise((done) => setTimeout(done, 250));
  }
}

/** Docker HEALTHCHECK durumunun `healthy` olmasını bekler. */
async function waitForContainerHealth(container: string, timeoutMs: number): Promise<boolean> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    const status = docker(['inspect', '--format', '{{.State.Health.Status}}', container]).trim();
    if (status === 'healthy') return true;
    await new Promise((done) => setTimeout(done, 500));
  }
  return false;
}

async function main(): Promise<void> {
  const { values } = parseArgs({
    options: { 'no-build': { type: 'boolean' }, image: { type: 'string' } },
  });
  const image = values.image ?? 'kopru-server:smoke';

  if (values['no-build'] !== true) {
    step(`Building ${image}`);
    docker(['build', '-f', 'packages/server/Dockerfile', '-t', image, '.'], { inherit: true });
  }

  step('Starting the mock server');
  // Konteyner mock server'a ana makine ağ geçidi üzerinden erişir.
  const mock = await startMockServer({ hostname: '0.0.0.0', port: 0 });
  const mockPort = new URL(mock.url).port;
  const mockUrl = `http://host.docker.internal:${mockPort}`;
  console.log(`  ${mock.url}`);

  let container: string | undefined;
  try {
    step('Running the container');
    container = docker([
      'run',
      '--detach',
      '--add-host=host.docker.internal:host-gateway',
      // İmajın HEALTHCHECK tanımı testte beklemeden denenir.
      '--health-interval',
      '1s',
      '--publish',
      '127.0.0.1::3000',
      '--env',
      `KOPRU_SERVER_API_KEYS=${API_KEY}`,
      '--env',
      'KOPRU_PAYMENT_PROVIDER=iyzico',
      '--env',
      `KOPRU_IYZICO_API_KEY=${IYZICO_MOCK_API_KEY}`,
      '--env',
      `KOPRU_IYZICO_SECRET_KEY=${IYZICO_MOCK_SECRET_KEY}`,
      '--env',
      `KOPRU_IYZICO_BASE_URL=${mockUrl}/iyzico`,
      '--env',
      'KOPRU_CARGO_PROVIDER=yurtici',
      '--env',
      `KOPRU_YURTICI_USERNAME=${YURTICI_MOCK_USERNAME}`,
      '--env',
      `KOPRU_YURTICI_PASSWORD=${YURTICI_MOCK_PASSWORD}`,
      '--env',
      `KOPRU_YURTICI_BASE_URL=${mockUrl}/yurtici`,
      image,
    ]).trim();
    const published = docker(['port', container, '3000/tcp']).trim().split('\n')[0] ?? '';
    const url = `http://${published}`;
    console.log(`  ${container.slice(0, 12)} → ${url}`);

    step('Checking the API');
    check(
      docker(['inspect', '--format', '{{.Config.User}}', container]).trim() === 'node',
      'runs as the "node" user',
    );
    await waitForHealth(url, 30_000);
    check(true, 'GET /health');
    check(await waitForContainerHealth(container, 20_000), 'HEALTHCHECK reports healthy');

    const ready: unknown = await (await fetch(`${url}/ready`)).json();
    check(
      JSON.stringify(ready) ===
        JSON.stringify({ status: 'ready', providers: { payment: 'iyzico', cargo: 'yurtici' } }),
      'GET /ready lists the providers',
    );

    const unauthorized = await fetch(
      `${url}/v1/cargo/shipments/${YURTICI_MOCK_DELIVERED_KEY}/tracking`,
    );
    check(unauthorized.status === 401, 'request without an API key gets 401');

    const call = (
      method: 'GET' | 'POST' | 'DELETE',
      path: string,
      body?: unknown,
      idempotencyKey?: string,
    ): Promise<Response> =>
      fetch(`${url}${path}`, {
        method,
        headers: {
          Authorization: `Bearer ${API_KEY}`,
          ...(body === undefined ? {} : { 'Content-Type': 'application/json' }),
          ...(idempotencyKey === undefined ? {} : { 'Idempotency-Key': idempotencyKey }),
        },
        ...(body === undefined ? {} : { body: JSON.stringify(body) }),
      });
    const address = { cityCode: '06', district: 'Cankaya', addressLine: 'Ornek Caddesi No: 1' };
    const paymentBody = (orderId: string): Record<string, unknown> => ({
      orderId,
      amount: { value: 1_050, currency: 'TRY' },
      card: {
        holderName: 'Ada Yilmaz',
        number: IYZICO_MOCK_SUCCESS_CARD,
        expiry: '12/30',
        cvc: '123',
      },
      buyer: {
        id: 'SMOKE-BUYER',
        firstName: 'Ada',
        lastName: 'Yilmaz',
        email: 'ada@example.com',
        identityNumber: IDENTITY_NUMBER,
        ip: '127.0.0.1',
        address,
      },
    });

    step('Payments (iyzico mock)');
    const chargeBody = paymentBody('DOCKER-SMOKE-1');
    const charge = await call('POST', '/v1/payments/charge', chargeBody, 'smoke-charge');
    check(charge.status === 200, 'POST charge');
    const charged = await readObject(charge);

    const replay = await call('POST', '/v1/payments/charge', chargeBody, 'smoke-charge');
    const replayed = await readObject(replay);
    check(
      replay.headers.get('Idempotent-Replayed') === 'true' &&
        replayed.transactionId === charged.transactionId,
      'same Idempotency-Key replays the stored response',
    );

    const init = await call('POST', '/v1/payments/3ds/init', {
      ...paymentBody('DOCKER-SMOKE-2'),
      callbackUrl: 'https://shop.example/3ds',
    });
    check(init.status === 200, 'POST 3ds/init');
    const { action } = await readObject(init);
    if (
      typeof action !== 'object' ||
      action === null ||
      !('html' in action) ||
      typeof action.html !== 'string'
    ) {
      throw new Error('3ds/init did not return an HTML action');
    }
    const complete = await call('POST', '/v1/payments/3ds/complete', {
      payload: formFields(action.html),
    });
    check(
      complete.status === 200 && (await readObject(complete)).orderId === 'DOCKER-SMOKE-2',
      'POST 3ds/complete',
    );

    const refund = await call(
      'POST',
      '/v1/payments/refunds',
      { transactionId: charged.transactionId },
      'smoke-refund',
    );
    check(refund.status === 200, 'POST refunds');

    step('Cargo (Yurtiçi mock)');
    const shipment = await call(
      'POST',
      '/v1/cargo/shipments',
      {
        referenceId: 'DOCKER-SMOKE-1',
        recipient: { name: 'Ada Yilmaz', phone: '0532 000 00 00', address },
        desi: 2,
      },
      'smoke-shipment',
    );
    check(shipment.status === 201, 'POST shipments');
    const created = await call('GET', '/v1/cargo/shipments/DOCKER-SMOKE-1/tracking');
    check(created.status === 200, 'GET tracking (new shipment)');
    const delivered = await call(
      'GET',
      `/v1/cargo/shipments/${YURTICI_MOCK_DELIVERED_KEY}/tracking`,
    );
    check(
      delivered.status === 200 && (await readObject(delivered)).status === 'delivered',
      'GET tracking (delivered shipment)',
    );
    const cancelled = await call('DELETE', '/v1/cargo/shipments/DOCKER-SMOKE-1');
    check(cancelled.status === 200, 'DELETE shipment');

    step('Stopping the container (SIGTERM)');
    docker(['stop', '--time', '15', container]);
    const exitCode = docker(['inspect', '--format', '{{.State.ExitCode}}', container]).trim();
    check(exitCode === '0', 'exits with code 0');

    // İstek logları standart çıktıya, durum mesajları standart hataya yazılır; ikisi de denetlenir.
    const output = spawnSync('docker', ['logs', container], { encoding: 'utf8' });
    const logs = `${output.stdout}\n${output.stderr}`;
    check(logs.includes('"type":"request"'), 'writes JSON request logs');
    for (const secret of [
      API_KEY,
      IYZICO_MOCK_API_KEY,
      IYZICO_MOCK_SECRET_KEY,
      YURTICI_MOCK_PASSWORD,
      IYZICO_MOCK_SUCCESS_CARD,
      IDENTITY_NUMBER,
    ]) {
      if (logs.includes(secret)) {
        throw new Error('Container logs contain a secret or personal value');
      }
    }
    check(true, 'logs contain no secrets');

    console.log('\n✔ Docker smoke test passed');
  } catch (error) {
    if (container !== undefined) {
      console.error('\nContainer logs:');
      try {
        docker(['logs', container], { inherit: true });
      } catch {
        // Loglar okunamadı; asıl hata aşağıda fırlatılır.
      }
    }
    throw error;
  } finally {
    if (container !== undefined) {
      try {
        docker(['rm', '--force', container]);
      } catch {
        // Konteyner zaten silinmiş olabilir.
      }
    }
    await mock.stop();
  }
}

await main();
