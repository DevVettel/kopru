import { parseArgs } from 'node:util';
import { startMockServer } from '@kopru/mock-server';
import { runCheckout } from './checkout.ts';
import { createClients } from './clients.ts';
import { CARGO_CHOICES, PAYMENT_CHOICES, isChoice } from './providers.ts';

const { values } = parseArgs({
  options: {
    payment: { type: 'string', default: 'iyzico' },
    cargo: { type: 'string', default: 'yurtici' },
    // Sağlayıcılara giden istekleri yazar. Kancalara gelen veri önceden maskelenmiştir.
    verbose: { type: 'boolean', default: false },
  },
});
const { payment, cargo, verbose } = values;

if (!isChoice(PAYMENT_CHOICES, payment) || !isChoice(CARGO_CHOICES, cargo)) {
  console.error(
    `Kullanım: node src/main.ts [--payment ${Object.keys(PAYMENT_CHOICES).join('|')}] ` +
      `[--cargo ${Object.keys(CARGO_CHOICES).join('|')}] [--verbose]`,
  );
  process.exit(1);
}

const server = await startMockServer();
try {
  const clients = createClients(
    server.url,
    { payment, cargo },
    {
      hooks: verbose
        ? {
            onRequest: ({ method, url, body }) => {
              console.log(`   → ${method} ${url}\n     ${body ?? ''}`);
            },
          }
        : {},
    },
  );
  console.log(`Ödeme: ${payment}, kargo: ${cargo}\n`);

  const result = await runCheckout(
    clients,
    {
      orderId: 'KPR20260001',
      declinedCard: PAYMENT_CHOICES[payment].declinedCard,
      card: PAYMENT_CHOICES[payment].card,
      shippedReferenceId: CARGO_CHOICES[cargo].shippedReferenceId,
    },
    console.log,
  );

  if (result.ok) {
    console.log('\nAkış tamamlandı.');
  } else {
    console.error('\nAkış durdu:', result.error.toJSON());
    process.exitCode = 1;
  }
} finally {
  await server.stop();
}
