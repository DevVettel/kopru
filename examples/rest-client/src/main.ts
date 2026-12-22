import { createRestClient } from './client.ts';
import { runFlow } from './flow.ts';
import { EXAMPLE_API_KEY, startLocalStack } from './local-stack.ts';

const stack = await startLocalStack();
try {
  console.log(`Köprü REST sunucusu: ${stack.url}\n`);
  const api = createRestClient({ baseUrl: stack.url, apiKey: EXAMPLE_API_KEY });
  const result = await runFlow(api, 'KPR-2026-0001', console.log);

  if (result.ok) {
    console.log('\nAkış tamamlandı.');
  } else {
    console.error('\nAkış durdu:', result.error);
    process.exitCode = 1;
  }
} finally {
  await stack.stop();
}
