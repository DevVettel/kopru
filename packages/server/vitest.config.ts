import { defineProject } from 'vitest/config';

export default defineProject({
  test: {
    name: 'server',
    include: ['test/**/*.test.ts'],
    // Uçtan uca testler tek bir mock server örneğine karşı çalışır.
    globalSetup: ['test/global-setup.ts'],
  },
});
