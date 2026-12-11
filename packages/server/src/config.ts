import { readFile } from 'node:fs/promises';
import {
  ConfigurationError,
  summarizeIssues,
  toValidationIssues,
  type CargoProvider,
  type PaymentProvider,
} from '@kopru/core';
import { z } from 'zod';
import { MIN_API_KEY_LENGTH } from './auth.js';
import { DEFAULT_SERVER_HOSTNAME, DEFAULT_SERVER_PORT } from './node.js';

/** Konfigürasyon dosyasının varsayılan adı (çalışma dizininde aranır). */
export const DEFAULT_CONFIG_FILE = 'kopru.config.json';

/** Sağlayıcı kimliği biçimi (kebab-case). */
const PROVIDER_ID = /^[a-z0-9]+(-[a-z0-9]+)*$/;

/** Bir alan (ödeme/kargo) için sağlayıcı seçimi. */
export const ProviderSelectionSchema = z
  .object({
    /** Sağlayıcı kimliği (örn. `iyzico`). Ortam değişkeni ön eki de buradan türetilir. */
    provider: z.string().regex(PROVIDER_ID, { error: 'provider must be a kebab-case id' }),
    /** Sağlayıcı paketi. Varsayılan: `@kopru/<provider>`. */
    package: z.string().min(1).optional(),
    /** Paketteki fabrika fonksiyonunun adı. Varsayılan: kimliğin camelCase hali (`acme-pay` → `acmePay`). */
    export: z.string().min(1).optional(),
    /** Sağlayıcı konfigürasyonu; sağlayıcının kendi Zod şemasıyla doğrulanır. */
    config: z.record(z.string(), z.unknown()).default({}),
  })
  .strict();

/** Sağlayıcı seçimi. */
export type ProviderSelection = z.output<typeof ProviderSelectionSchema>;

/** `kopru.config.json` şeması. */
export const ServerConfigFileSchema = z
  .object({
    $schema: z.string().optional(),
    server: z
      .object({
        port: z.number().int().min(0).max(65_535).optional(),
        host: z.string().min(1).optional(),
        apiKeys: z.array(z.string()).optional(),
        idempotencyTtlSeconds: z.number().int().positive().optional(),
        bodyLimitBytes: z.number().int().positive().optional(),
      })
      .strict()
      .default({}),
    payment: ProviderSelectionSchema.optional(),
    cargo: ProviderSelectionSchema.optional(),
  })
  .strict();

/** `kopru.config.json` içeriği. */
export type ServerConfigFile = z.input<typeof ServerConfigFileSchema>;

/** Ortam değişkenleri ve dosyadan çözümlenmiş sunucu konfigürasyonu. */
export const ResolvedServerConfigSchema = z.object({
  port: z.number().int().min(0).max(65_535),
  host: z.string().min(1),
  apiKeys: z.array(
    z.string().min(MIN_API_KEY_LENGTH, {
      error: `API keys must be at least ${String(MIN_API_KEY_LENGTH)} characters`,
    }),
  ),
  idempotencyTtlMs: z.number().int().positive(),
  bodyLimitBytes: z.number().int().positive(),
  payment: ProviderSelectionSchema.optional(),
  cargo: ProviderSelectionSchema.optional(),
});

/** Çözümlenmiş sunucu konfigürasyonu. */
export type ResolvedServerConfig = z.output<typeof ResolvedServerConfigSchema>;

/** Ortam değişkenleri (örn. `process.env`). */
export type Environment = Readonly<Record<string, string | undefined>>;

function configError(source: string, error: z.ZodError): ConfigurationError {
  const issues = toValidationIssues(error);
  return new ConfigurationError({
    message: `Invalid ${source}: ${summarizeIssues(issues)}`,
    details: { issues },
  });
}

/**
 * Konfigürasyon dosyasını okur ve doğrular.
 *
 * @param path - Dosya yolu
 * @param options.optional - `true` ise dosya yoksa `undefined` döner
 * @throws {ConfigurationError} Dosya okunamazsa, JSON değilse veya şemaya uymuyorsa
 */
export async function readConfigFile(
  path: string,
  options: { optional?: boolean } = {},
): Promise<ServerConfigFile | undefined> {
  let text: string;
  try {
    text = await readFile(path, 'utf8');
  } catch (error) {
    if (options.optional === true && isRecord(error) && error.code === 'ENOENT') {
      return undefined;
    }
    throw new ConfigurationError({ message: `Could not read config file "${path}"`, cause: error });
  }
  let json: unknown;
  try {
    json = JSON.parse(text);
  } catch (error) {
    throw new ConfigurationError({
      message: `Config file "${path}" is not valid JSON`,
      cause: error,
    });
  }
  const parsed = ServerConfigFileSchema.safeParse(json);
  if (!parsed.success) throw configError(`config file "${path}"`, parsed.error);
  return parsed.data;
}

/** Sağlayıcı kimliğini ortam değişkeni ön ekine çevirir: `acme-pay` → `KOPRU_ACME_PAY_`. */
export function providerEnvPrefix(providerId: string): string {
  return `KOPRU_${providerId.toUpperCase().replace(/-/g, '_')}_`;
}

/** `API_KEY` → `apiKey`, `SANDBOX` → `sandbox`. */
function envNameToField(name: string): string {
  return name.toLowerCase().replace(/_([a-z0-9])/g, (_match, char: string) => char.toUpperCase());
}

/** Ortam değişkeni değerini çevirir: `true`/`false` → boolean, diğerleri metin olarak kalır. */
function envValue(value: string): string | boolean {
  if (value === 'true') return true;
  if (value === 'false') return false;
  return value;
}

/**
 * Sağlayıcının ortam değişkenlerinden konfigürasyonunu toplar:
 * `KOPRU_IYZICO_API_KEY=…` → `{ apiKey: '…' }`, `KOPRU_IYZICO_SANDBOX=true` → `{ sandbox: true }`.
 */
export function providerConfigFromEnv(
  providerId: string,
  env: Environment,
): Record<string, string | boolean> {
  const prefix = providerEnvPrefix(providerId);
  const config: Record<string, string | boolean> = {};
  for (const [name, value] of Object.entries(env)) {
    if (value === undefined || !name.startsWith(prefix) || name.length === prefix.length) continue;
    config[envNameToField(name.slice(prefix.length))] = envValue(value);
  }
  return config;
}

function optionalInteger(env: Environment, name: string): number | string | undefined {
  const value = env[name];
  if (value === undefined || value === '') return undefined;
  // Geçersiz değer metin olarak bırakılır; şema doğrulaması anlaşılır bir hata üretir.
  return /^\d+$/.test(value) ? Number(value) : value;
}

function resolveSelection(
  domain: 'PAYMENT' | 'CARGO',
  fromFile: z.input<typeof ProviderSelectionSchema> | undefined,
  env: Environment,
): unknown {
  const providerId = env[`KOPRU_${domain}_PROVIDER`] ?? fromFile?.provider;
  if (providerId === undefined || providerId === '') return undefined;
  // Dosyadaki ayarlar yalnızca aynı sağlayıcı seçiliyse kullanılır.
  const base = fromFile?.provider === providerId ? fromFile : { provider: providerId };
  return {
    ...base,
    config: { ...base.config, ...providerConfigFromEnv(providerId, env) },
  };
}

/**
 * Sunucu konfigürasyonunu çözümler. Ortam değişkenleri dosyadaki değerleri ezer (K7):
 *
 * - `KOPRU_SERVER_API_KEYS` (virgülle ayrılmış), `KOPRU_SERVER_PORT`, `KOPRU_SERVER_HOST`,
 *   `KOPRU_SERVER_IDEMPOTENCY_TTL_SECONDS`, `KOPRU_SERVER_BODY_LIMIT_BYTES`
 * - `KOPRU_PAYMENT_PROVIDER`, `KOPRU_CARGO_PROVIDER` (sağlayıcı kimliği)
 * - `KOPRU_<SAĞLAYICI>_<ALAN>` sağlayıcı ayarları (örn. `KOPRU_IYZICO_SECRET_KEY`)
 *
 * @param env - Ortam değişkenleri
 * @param file - Konfigürasyon dosyasının içeriği (varsa)
 * @throws {ConfigurationError} Konfigürasyon geçersizse
 */
export function resolveServerConfig(
  env: Environment,
  file: ServerConfigFile = {},
): ResolvedServerConfig {
  const fileServer = file.server ?? {};
  const envKeys = env.KOPRU_SERVER_API_KEYS;
  const ttlSeconds =
    optionalInteger(env, 'KOPRU_SERVER_IDEMPOTENCY_TTL_SECONDS') ??
    fileServer.idempotencyTtlSeconds;
  const candidate = {
    port: optionalInteger(env, 'KOPRU_SERVER_PORT') ?? fileServer.port ?? DEFAULT_SERVER_PORT,
    host: env.KOPRU_SERVER_HOST ?? fileServer.host ?? DEFAULT_SERVER_HOSTNAME,
    apiKeys:
      envKeys === undefined
        ? (fileServer.apiKeys ?? [])
        : envKeys
            .split(',')
            .map((key) => key.trim())
            .filter((key) => key !== ''),
    idempotencyTtlMs:
      ttlSeconds === undefined
        ? 24 * 60 * 60 * 1000
        : typeof ttlSeconds === 'number'
          ? ttlSeconds * 1000
          : ttlSeconds,
    bodyLimitBytes:
      optionalInteger(env, 'KOPRU_SERVER_BODY_LIMIT_BYTES') ??
      fileServer.bodyLimitBytes ??
      1024 * 1024,
    payment: resolveSelection('PAYMENT', file.payment, env),
    cargo: resolveSelection('CARGO', file.cargo, env),
  };
  const parsed = ResolvedServerConfigSchema.safeParse(candidate);
  if (!parsed.success) throw configError('server configuration', parsed.error);
  return parsed.data;
}

/** Modül yükleyici; testlerde değiştirilebilir. */
export type ModuleImporter = (specifier: string) => Promise<unknown>;

const defaultImporter: ModuleImporter = (specifier) => import(specifier);

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null;
}

function isFactory(value: unknown): value is (config: unknown) => unknown {
  return typeof value === 'function';
}

function isProvider<K extends 'payment' | 'cargo'>(
  value: unknown,
  kind: K,
): value is K extends 'payment' ? PaymentProvider : CargoProvider {
  return (
    isRecord(value) &&
    value.kind === kind &&
    typeof value.id === 'string' &&
    value.capabilities instanceof Set
  );
}

function camelCase(id: string): string {
  return id.replace(/-([a-z0-9])/g, (_match, char: string) => char.toUpperCase());
}

async function loadProvider<K extends 'payment' | 'cargo'>(
  selection: ProviderSelection,
  kind: K,
  importer: ModuleImporter,
): Promise<K extends 'payment' ? PaymentProvider : CargoProvider> {
  const packageName = selection.package ?? `@kopru/${selection.provider}`;
  const exportName = selection.export ?? camelCase(selection.provider);

  let module: unknown;
  try {
    module = await importer(packageName);
  } catch (error) {
    throw new ConfigurationError({
      message: `Provider package "${packageName}" could not be loaded; install it next to @kopru/server`,
      provider: selection.provider,
      cause: error,
    });
  }
  const factory = isRecord(module) ? module[exportName] : undefined;
  if (!isFactory(factory)) {
    throw new ConfigurationError({
      message: `Provider package "${packageName}" has no factory export named "${exportName}"`,
      provider: selection.provider,
    });
  }
  // Sağlayıcı konfigürasyonu fabrikada Zod ile doğrulanır; hatalıysa ConfigurationError fırlatılır.
  const provider = factory(selection.config);
  if (!isProvider(provider, kind)) {
    throw new ConfigurationError({
      message: `"${packageName}" export "${exportName}" did not return a ${kind} provider`,
      provider: selection.provider,
    });
  }
  return provider;
}

/** Yüklenmiş sağlayıcılar. */
export interface LoadedProviders {
  payment?: PaymentProvider;
  cargo?: CargoProvider;
}

/**
 * Konfigürasyondaki sağlayıcı paketlerini dinamik olarak yükler ve örnekler. Paketler
 * `@kopru/server` ile birlikte kurulmalıdır (peer dependency).
 *
 * @param config - Çözümlenmiş konfigürasyon
 * @param importer - Modül yükleyici (varsayılan: dinamik `import()`)
 * @throws {ConfigurationError} Paket bulunamazsa, fabrika yoksa veya sağlayıcı konfigürasyonu geçersizse
 */
export async function loadProviders(
  config: Pick<ResolvedServerConfig, 'payment' | 'cargo'>,
  importer: ModuleImporter = defaultImporter,
): Promise<LoadedProviders> {
  const providers: LoadedProviders = {};
  if (config.payment !== undefined) {
    providers.payment = await loadProvider(config.payment, 'payment', importer);
  }
  if (config.cargo !== undefined) {
    providers.cargo = await loadProvider(config.cargo, 'cargo', importer);
  }
  return providers;
}
