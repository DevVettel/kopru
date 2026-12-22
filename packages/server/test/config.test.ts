import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { ConfigurationError } from '@kopru/core';
import { iyzico } from '@kopru/iyzico';
import { yurtici } from '@kopru/yurtici';
import { describe, expect, it } from 'vitest';
import {
  loadProviders,
  providerConfigFromEnv,
  providerEnvPrefix,
  readConfigFile,
  resolveServerConfig,
  type ModuleImporter,
} from '../src/index.js';
import { API_KEY } from './fixtures.js';

const dir = mkdtempSync(join(tmpdir(), 'kopru-server-config-'));

function writeConfig(name: string, content: string): string {
  const path = join(dir, name);
  writeFileSync(path, content);
  return path;
}

/** Yalnızca gerçek sağlayıcı paketlerini döndüren test yükleyicisi. */
const importer: ModuleImporter = (specifier) => {
  if (specifier === '@kopru/iyzico') return Promise.resolve({ iyzico });
  if (specifier === '@kopru/yurtici') return Promise.resolve({ yurtici });
  return Promise.reject(new Error(`Cannot find module '${specifier}'`));
};

describe('ortam değişkenleri', () => {
  it('sağlayıcı ön ekini kimlikten türetir', () => {
    expect(providerEnvPrefix('iyzico')).toBe('KOPRU_IYZICO_');
    expect(providerEnvPrefix('acme-pay')).toBe('KOPRU_ACME_PAY_');
  });

  it('sağlayıcı ayarlarını camelCase alanlara çevirir; true/false boolean olur', () => {
    expect(
      providerConfigFromEnv('iyzico', {
        KOPRU_IYZICO_API_KEY: 'k',
        KOPRU_IYZICO_SECRET_KEY: 's',
        KOPRU_IYZICO_SANDBOX: 'true',
        KOPRU_IYZICO_: 'boş alan adı yok sayılır',
        KOPRU_PAYTR_MERCHANT_ID: 'başka sağlayıcı',
        KOPRU_IYZICO_UNSET: undefined,
      }),
    ).toEqual({ apiKey: 'k', secretKey: 's', sandbox: true });
  });
});

describe('resolveServerConfig', () => {
  it('varsayılanları uygular', () => {
    expect(resolveServerConfig({ KOPRU_SERVER_API_KEYS: API_KEY })).toEqual({
      port: 3000,
      host: '127.0.0.1',
      apiKeys: [API_KEY],
      idempotencyTtlMs: 86_400_000,
      bodyLimitBytes: 1_048_576,
    });
  });

  it('ortam değişkenleri dosyadaki değerleri ezer', () => {
    const config = resolveServerConfig(
      {
        KOPRU_SERVER_API_KEYS: ` ${API_KEY} , ,${API_KEY}-2 `,
        KOPRU_SERVER_PORT: '8080',
        KOPRU_SERVER_IDEMPOTENCY_TTL_SECONDS: '60',
        KOPRU_IYZICO_SECRET_KEY: 'env-secret',
      },
      {
        server: {
          port: 9000,
          host: '0.0.0.0',
          apiKeys: ['file-key-0123456789'],
          bodyLimitBytes: 10,
        },
        payment: { provider: 'iyzico', config: { apiKey: 'file-key', secretKey: 'file-secret' } },
      },
    );
    expect(config).toMatchObject({
      port: 8080,
      host: '0.0.0.0',
      apiKeys: [API_KEY, `${API_KEY}-2`],
      idempotencyTtlMs: 60_000,
      bodyLimitBytes: 10,
      payment: { provider: 'iyzico', config: { apiKey: 'file-key', secretKey: 'env-secret' } },
    });
  });

  it('ortamda başka sağlayıcı seçilirse dosyadaki sağlayıcı ayarlarını kullanmaz', () => {
    const config = resolveServerConfig(
      {
        KOPRU_SERVER_API_KEYS: API_KEY,
        KOPRU_PAYMENT_PROVIDER: 'paytr',
        KOPRU_PAYTR_MERCHANT_ID: '1',
      },
      { payment: { provider: 'iyzico', package: '@acme/iyzico', config: { apiKey: 'file-key' } } },
    );
    expect(config.payment).toEqual({ provider: 'paytr', config: { merchantId: '1' } });
  });

  it('geçersiz değerlerde alan adını içeren ConfigurationError fırlatır', () => {
    expect(() =>
      resolveServerConfig({ KOPRU_SERVER_API_KEYS: API_KEY, KOPRU_SERVER_PORT: 'abc' }),
    ).toThrow(/port/);
    expect(() => resolveServerConfig({ KOPRU_SERVER_API_KEYS: 'short' })).toThrow(
      /at least 16 characters/,
    );
    expect(() =>
      resolveServerConfig({ KOPRU_SERVER_API_KEYS: API_KEY, KOPRU_CARGO_PROVIDER: 'Yurt İçi' }),
    ).toThrow(ConfigurationError);
  });

  it('API anahtarı tanımlı değilse boş liste döner (createServer reddeder)', () => {
    expect(resolveServerConfig({}).apiKeys).toEqual([]);
  });
});

describe('readConfigFile', () => {
  it('geçerli dosyayı okur', async () => {
    const path = writeConfig(
      'valid.json',
      JSON.stringify({ server: { port: 4000 }, cargo: { provider: 'yurtici' } }),
    );
    expect(await readConfigFile(path)).toEqual({
      server: { port: 4000 },
      cargo: { provider: 'yurtici', config: {} },
    });
  });

  it('isteğe bağlı dosya yoksa undefined döner, zorunluysa hata verir', async () => {
    const missing = join(dir, 'missing.json');
    expect(await readConfigFile(missing, { optional: true })).toBeUndefined();
    await expect(readConfigFile(missing)).rejects.toThrow(/Could not read config file/);
  });

  it('bozuk JSON ve şemaya uymayan içerikte ConfigurationError fırlatır', async () => {
    await expect(readConfigFile(writeConfig('broken.json', '{'))).rejects.toThrow(
      /is not valid JSON/,
    );
    const unknownKey = writeConfig('unknown.json', JSON.stringify({ server: { prot: 1 } }));
    await expect(readConfigFile(unknownKey)).rejects.toBeInstanceOf(ConfigurationError);
  });
});

describe('loadProviders', () => {
  it('sağlayıcı paketlerini yükler ve konfigürasyonla örnekler', async () => {
    const providers = await loadProviders(
      {
        payment: { provider: 'iyzico', config: { apiKey: 'a', secretKey: 'b', sandbox: true } },
        cargo: { provider: 'yurtici', config: { username: 'u', password: 'p' } },
      },
      importer,
    );
    expect(providers.payment?.id).toBe('iyzico');
    expect(providers.cargo?.id).toBe('yurtici');
  });

  it('özel paket ve fabrika adını kullanır', async () => {
    const custom: ModuleImporter = (specifier) =>
      specifier === '@acme/kopru-pay'
        ? Promise.resolve({ createAcme: iyzico })
        : Promise.reject(new Error('not found'));
    const providers = await loadProviders(
      {
        payment: {
          provider: 'acme-pay',
          package: '@acme/kopru-pay',
          export: 'createAcme',
          config: { apiKey: 'a', secretKey: 'b' },
        },
      },
      custom,
    );
    expect(providers.payment?.kind).toBe('payment');
  });

  it('paket, fabrika veya sağlayıcı türü hatalıysa ConfigurationError fırlatır', async () => {
    await expect(
      loadProviders({ payment: { provider: 'paytr', config: {} } }, importer),
    ).rejects.toThrow(/could not be loaded/);
    await expect(
      loadProviders({ payment: { provider: 'iyzico', export: 'missing', config: {} } }, importer),
    ).rejects.toThrow(/no factory export named "missing"/);
    await expect(
      loadProviders(
        {
          payment: {
            provider: 'yurtici',
            config: { username: 'u', password: 'p' },
          },
        },
        importer,
      ),
    ).rejects.toThrow(/did not return a payment provider/);
  });

  it('sağlayıcı konfigürasyonu geçersizse sağlayıcının ConfigurationError hatasını iletir', async () => {
    await expect(
      loadProviders({ payment: { provider: 'iyzico', config: { apiKey: 'a' } } }, importer),
    ).rejects.toBeInstanceOf(ConfigurationError);
  });
});
