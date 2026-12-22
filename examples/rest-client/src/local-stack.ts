import { iyzico } from '@kopru/iyzico';
import {
  IYZICO_MOCK_API_KEY,
  IYZICO_MOCK_SECRET_KEY,
  YURTICI_MOCK_PASSWORD,
  YURTICI_MOCK_USERNAME,
  startMockServer,
  type RunningMockServer,
} from '@kopru/mock-server';
import { startServer, type ServerLogger } from '@kopru/server';
import { yurtici } from '@kopru/yurtici';

/** Yalnızca bu örnekte kullanılan sentetik API anahtarı. */
export const EXAMPLE_API_KEY = 'example-api-key-0123456789';

/** Çalışan yerel ortam. */
export interface LocalStack {
  /** REST sunucusunun kök adresi. */
  readonly url: string;
  readonly mock: RunningMockServer;
  readonly stop: () => Promise<void>;
}

/**
 * Mock server'ı ve ona yönlendirilmiş Köprü REST sunucusunu başlatır. Gerçek kullanımda
 * bunun yerini `kopru-server` CLI'ı veya Docker imajı alır.
 *
 * @param options.port - REST sunucusunun portu; `0` boş bir port seçer
 * @param options.logger - REST sunucusunun log olaylarını alan fonksiyon
 */
export async function startLocalStack(
  options: { port?: number; logger?: ServerLogger } = {},
): Promise<LocalStack> {
  const mock = await startMockServer();
  try {
    const server = await startServer({
      payment: iyzico({
        apiKey: IYZICO_MOCK_API_KEY,
        secretKey: IYZICO_MOCK_SECRET_KEY,
        baseUrl: `${mock.url}/iyzico`,
      }),
      cargo: yurtici({
        username: YURTICI_MOCK_USERNAME,
        password: YURTICI_MOCK_PASSWORD,
        baseUrl: `${mock.url}/yurtici`,
      }),
      apiKeys: [EXAMPLE_API_KEY],
      port: options.port ?? 0,
      ...(options.logger === undefined ? {} : { logger: options.logger }),
    });
    return {
      url: server.url,
      mock,
      stop: async () => {
        await server.stop();
        await mock.stop();
      },
    };
  } catch (error) {
    await mock.stop();
    throw error;
  }
}
