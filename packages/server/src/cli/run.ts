import { resolve } from 'node:path';
import { parseArgs } from 'node:util';
import { isKopruError } from '@kopru/core';
import { z } from 'zod';
import {
  DEFAULT_CONFIG_FILE,
  loadProviders,
  readConfigFile,
  resolveServerConfig,
  type Environment,
  type ModuleImporter,
} from '../config.js';
import { createJsonLineLogger } from '../logger.js';
import { startServer, type RunningServer } from '../node.js';

/** CLI yardım metni. */
export const CLI_USAGE = `Kullanım: kopru-server [seçenekler]

Köprü REST sunucusunu başlatır. Ayarlar ortam değişkenlerinden ve (varsa)
${DEFAULT_CONFIG_FILE} dosyasından okunur; ortam değişkenleri dosyayı ezer.

Seçenekler:
  -c, --config <yol>     Konfigürasyon dosyası (varsayılan: KOPRU_CONFIG veya ./${DEFAULT_CONFIG_FILE})
  -p, --port <port>      Dinlenecek port (KOPRU_SERVER_PORT; varsayılan: 3000)
  -H, --host <adres>     Dinlenecek adres (KOPRU_SERVER_HOST; varsayılan: 127.0.0.1)
      --insecure-no-auth API anahtarı istemez. YALNIZCA yerel geliştirme içindir.
  -h, --help             Bu yardımı göster

Temel ortam değişkenleri:
  KOPRU_SERVER_API_KEYS   Virgülle ayrılmış Bearer API anahtarları (zorunlu, en az 16 karakter)
  KOPRU_PAYMENT_PROVIDER  Ödeme sağlayıcısı (örn. iyzico, paytr)
  KOPRU_CARGO_PROVIDER    Kargo sağlayıcısı (örn. yurtici, aras)
  KOPRU_<SAĞLAYICI>_<ALAN> Sağlayıcı ayarı (örn. KOPRU_IYZICO_API_KEY, KOPRU_IYZICO_SANDBOX=true)
`;

/** Ayrıştırılmış CLI argümanları. */
export const CliArgsSchema = z.object({
  config: z.string().min(1).optional(),
  port: z.coerce.number().int().min(0).max(65_535).optional(),
  host: z.string().min(1).optional(),
  insecureNoAuth: z.boolean().default(false),
  help: z.boolean().default(false),
});

/** Ayrıştırılmış CLI argümanları. */
export type CliArgs = z.infer<typeof CliArgsSchema>;

/** CLI argüman ayrıştırma sonucu. */
export type ParseCliArgsResult = { ok: true; value: CliArgs } | { ok: false; message: string };

/**
 * Komut satırı argümanlarını ayrıştırır ve doğrular.
 *
 * @param argv - `process.argv.slice(2)`
 */
export function parseCliArgs(argv: readonly string[]): ParseCliArgsResult {
  let values: Record<string, unknown>;
  try {
    ({ values } = parseArgs({
      args: [...argv],
      options: {
        config: { type: 'string', short: 'c' },
        port: { type: 'string', short: 'p' },
        host: { type: 'string', short: 'H' },
        'insecure-no-auth': { type: 'boolean' },
        help: { type: 'boolean', short: 'h' },
      },
      strict: true,
      allowPositionals: false,
    }));
  } catch (error) {
    return { ok: false, message: error instanceof Error ? error.message : String(error) };
  }

  const { 'insecure-no-auth': insecureNoAuth, ...rest } = values;
  const parsed = CliArgsSchema.safeParse({ ...rest, insecureNoAuth });
  if (!parsed.success) {
    const issue = parsed.error.issues[0];
    const field = issue?.path.join('.') ?? 'argüman';
    return { ok: false, message: `Geçersiz "${field}" değeri: ${issue?.message ?? ''}`.trim() };
  }
  return { ok: true, value: parsed.data };
}

/** CLI'ın dış dünyayla bağlantıları; testlerde değiştirilebilir. */
export interface CliIO {
  readonly out: (line: string) => void;
  readonly err: (line: string) => void;
  readonly env: Environment;
  /** Göreli konfigürasyon yolunun çözümlendiği dizin. */
  readonly cwd: string;
  readonly importer?: ModuleImporter;
}

/** `runCli` sonucu. */
export type RunCliResult =
  { kind: 'started'; server: RunningServer } | { kind: 'exit'; code: number };

/**
 * CLI'ı çalıştırır: argümanları ve konfigürasyonu okur, sağlayıcıları yükler ve sunucuyu
 * başlatır. Konfigürasyon hatası başlangıçta anlaşılır bir mesajla sonlanır. Süreç
 * sinyallerini dinlemek çağıranın sorumluluğundadır (bkz. `cli.ts`).
 */
export async function runCli(argv: readonly string[], io: CliIO): Promise<RunCliResult> {
  const args = parseCliArgs(argv);
  if (!args.ok) {
    io.err(`Hata: ${args.message}\n\n${CLI_USAGE}`);
    return { kind: 'exit', code: 1 };
  }
  if (args.value.help) {
    io.out(CLI_USAGE);
    return { kind: 'exit', code: 0 };
  }

  try {
    const explicitPath = args.value.config ?? io.env.KOPRU_CONFIG;
    const file = await readConfigFile(resolve(io.cwd, explicitPath ?? DEFAULT_CONFIG_FILE), {
      optional: explicitPath === undefined,
    });
    const config = resolveServerConfig(io.env, file);
    const providers = await loadProviders(config, io.importer);
    const server = await startServer({
      ...providers,
      apiKeys: config.apiKeys,
      insecureNoAuth: args.value.insecureNoAuth,
      idempotencyTtlMs: config.idempotencyTtlMs,
      bodyLimitBytes: config.bodyLimitBytes,
      port: args.value.port ?? config.port,
      hostname: args.value.host ?? config.host,
      logger: createJsonLineLogger(io.out),
    });
    const domains = [
      providers.payment === undefined ? undefined : `ödeme: ${providers.payment.id}`,
      providers.cargo === undefined ? undefined : `kargo: ${providers.cargo.id}`,
    ].filter((part) => part !== undefined);
    io.err(`Köprü server çalışıyor: ${server.url} (${domains.join(', ')})`);
    io.err(`  OpenAPI: ${server.url}/openapi.json`);
    return { kind: 'started', server };
  } catch (error) {
    io.err(
      `Hata: ${isKopruError(error) || error instanceof Error ? error.message : String(error)}`,
    );
    return { kind: 'exit', code: 1 };
  }
}
