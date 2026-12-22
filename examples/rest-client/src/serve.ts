import { createJsonLineLogger } from '@kopru/server';
import { EXAMPLE_API_KEY, startLocalStack } from './local-stack.ts';

// `curl.sh` ve diğer dillerdeki istemciler için yerel ortamı açık tutar.
const stack = await startLocalStack({ port: 3000, logger: createJsonLineLogger(console.log) });
console.error(`Köprü REST sunucusu: ${stack.url}`);
console.error(`API anahtarı (yalnızca örnek): ${EXAMPLE_API_KEY}`);
console.error('Durdurmak için Ctrl+C.');

const shutdown = (): void => {
  void stack.stop();
};
process.once('SIGINT', shutdown);
process.once('SIGTERM', shutdown);
