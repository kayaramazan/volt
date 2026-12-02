import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    globals: false,
    environment: 'node',
    testTimeout: 15_000,
    setupFiles: ['test/setup.ts'],
    include: ['test/**/*.test.ts', 'src/**/*.test.ts'],
    // DB-backed files share one throwaway database and reset it in
    // beforeEach, so they must not run concurrently.
    fileParallelism: process.env.VOLT_TEST_DB !== '1',
  },
});
