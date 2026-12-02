import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    globals: false,
    environment: 'node',
    testTimeout: 15_000,
    setupFiles: ['test/setup.ts'],
    include: ['test/**/*.test.ts', 'src/**/*.test.ts'],
  },
});
