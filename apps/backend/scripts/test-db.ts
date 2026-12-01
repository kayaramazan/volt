/**
 * One-command DB-backed test run: throwaway postgres container (tmpfs, free
 * host port), migrate, vitest, always cleanup. Exits with vitest's exit code.
 */
import { startPg, migrate, run, onSignals, backendDir, type Pg } from './pg-container';

let pg: Pg | undefined;
const cleanup = () => pg?.stop();

async function main(): Promise<number> {
  pg = await startPg();
  const env = { ...process.env, DATABASE_URL: pg.url, VOLT_TEST_DB: '1', VOLT_TEST_DB_PORT: String(pg.port) };
  const mig = await migrate(pg);
  if (mig !== 0) return mig;
  return run('pnpm', ['exec', 'vitest', 'run', ...process.argv.slice(2)], backendDir, env);
}

onSignals(cleanup);

main()
  .then((code) => {
    cleanup();
    process.exit(code);
  })
  .catch((err) => {
    console.error(String(err instanceof Error ? err.message : err));
    cleanup();
    process.exit(1);
  });
