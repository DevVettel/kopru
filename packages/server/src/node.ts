import { createServer as createHttpServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { getRequestListener } from '@hono/node-server';
import { ConfigurationError, validate } from '@kopru/core';
import { z } from 'zod';
import { createServer, type ServerOptions } from './app.js';

/** Varsayılan port. */
export const DEFAULT_SERVER_PORT = 3000;

/** Varsayılan dinleme adresi; yalnızca yerel makineden erişilir. Docker imajı `0.0.0.0` kullanır. */
export const DEFAULT_SERVER_HOSTNAME = '127.0.0.1';

/** `startServer`'ın dinleme seçenekleri. */
export const ListenOptionsSchema = z.object({
  /** Dinlenecek port; `0` boş bir port seçer. Varsayılan: 3000. */
  port: z.number().int().min(0).max(65_535).default(DEFAULT_SERVER_PORT),
  /** Dinlenecek adres. Varsayılan: `127.0.0.1`. */
  hostname: z.string().min(1).default(DEFAULT_SERVER_HOSTNAME),
  /** Kapanışta açık isteklerin tamamlanması için beklenecek en uzun süre (ms). Varsayılan: 10000. */
  shutdownTimeoutMs: z.number().int().min(0).default(10_000),
});

/** `startServer` seçenekleri: sunucu seçenekleri + dinleme ayarları. */
export type StartServerOptions = Omit<ServerOptions, 'isReady'> &
  z.input<typeof ListenOptionsSchema>;

/** Çalışan sunucu. */
export interface RunningServer {
  /** Kök adres (örn. `http://127.0.0.1:3000`); sonunda `/` yoktur. */
  readonly url: string;
  readonly port: number;
  /**
   * Sunucuyu düzgünce kapatır: `/ready` 503 dönmeye başlar, yeni bağlantı kabul
   * edilmez, açık istekler `shutdownTimeoutMs` süresince beklenir.
   */
  readonly stop: () => Promise<void>;
}

/**
 * Köprü REST sunucusunu Node.js'te başlatır.
 *
 * @example
 * const server = await startServer({ payment: iyzico({...}), apiKeys: [key], port: 3000 });
 * process.once('SIGTERM', () => void server.stop());
 *
 * @throws {ConfigurationError} Seçenekler geçersizse veya port kullanılamıyorsa
 */
export async function startServer(options: StartServerOptions): Promise<RunningServer> {
  const { port, hostname, shutdownTimeoutMs, ...serverOptions } = options;
  const listen = validate(ListenOptionsSchema, { port, hostname, shutdownTimeoutMs });
  if (!listen.ok) {
    throw new ConfigurationError({
      message: `Invalid listen options: ${listen.error.message}`,
      cause: listen.error,
    });
  }

  let draining = false;
  const app = createServer({ ...serverOptions, isReady: () => !draining });
  const listener = getRequestListener(app.fetch);
  // Hata yönetimi Hono'nun `onError` katmanında yapılır; dinleyicinin sözü beklenmez.
  const server = createHttpServer((incoming, outgoing) => {
    if (draining) {
      // Kapanış sırasında mevcut keep-alive bağlantısından gelen istek son istek olur.
      outgoing.setHeader('Connection', 'close');
    } else {
      // Kapanış başladıktan sonra biten yanıtın bağlantısı keep-alive süresini beklemeden kapanır.
      outgoing.once('finish', () => {
        if (draining) {
          setImmediate(() => {
            server.closeIdleConnections();
          });
        }
      });
    }
    void listener(incoming, outgoing);
  });
  const address = await bind(server, listen.value.port, listen.value.hostname);
  const host = address.family === 'IPv6' ? `[${address.address}]` : address.address;

  return {
    url: `http://${host}:${String(address.port)}`,
    port: address.port,
    stop: () => {
      draining = true;
      return close(server, listen.value.shutdownTimeoutMs);
    },
  };
}

function bind(server: Server, port: number, hostname: string): Promise<AddressInfo> {
  return new Promise((resolve, reject) => {
    const onError = (error: Error): void => {
      reject(
        new ConfigurationError({
          message: `Server could not listen on ${hostname}:${String(port)}: ${error.message}`,
          cause: error,
        }),
      );
    };
    server.once('error', onError);
    server.listen(port, hostname, () => {
      server.off('error', onError);
      const address = server.address();
      if (address === null || typeof address === 'string') {
        reject(new ConfigurationError({ message: 'Server did not bind to a TCP address' }));
        return;
      }
      resolve(address);
    });
  });
}

function close(server: Server, timeoutMs: number): Promise<void> {
  return new Promise((resolve, reject) => {
    if (!server.listening) {
      resolve();
      return;
    }
    const timer = setTimeout(() => {
      server.closeAllConnections();
    }, timeoutMs);
    timer.unref();
    server.close((error) => {
      clearTimeout(timer);
      if (error === undefined) resolve();
      else reject(error);
    });
    server.closeIdleConnections();
  });
}
