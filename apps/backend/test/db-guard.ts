/** Guard for DB-backed tests. The throwaway DB is created by scripts/test-db.ts. */
export function dbTestsEnabled(): boolean {
  return process.env.VOLT_TEST_DB === '1';
}

/** Throws unless DATABASE_URL points at the throwaway container. */
export function assertThrowawayDb(): void {
  const raw = process.env.DATABASE_URL;
  const port = process.env.VOLT_TEST_DB_PORT;
  let ok = false;
  try {
    const u = new URL(raw ?? '');
    ok =
      !!port &&
      port !== '5432' &&
      u.hostname === '127.0.0.1' &&
      u.port === port &&
      u.pathname === '/volt_test';
  } catch {
    ok = false;
  }
  if (!ok) {
    throw new Error(
      'Refusing to run DB tests: DATABASE_URL is not the throwaway test container. Run `pnpm test:db`.',
    );
  }
}
