/**
 * Shared helper for throwaway Postgres containers used by DB-backed tests and
 * UI tests. tmpfs data dir, free 127.0.0.1 port (never 5432), migrate deploy,
 * removal on exit/error/signals.
 */
import { spawn, spawnSync } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { createServer } from 'node:net';
import path from 'node:path';

const PREFIX = 'volt-test-pg-';
const IMAGE = 'postgres:16-alpine';

export const backendDir = path.resolve(__dirname, '..');
export const dbDir = path.resolve(backendDir, '../../packages/db');

export interface Pg {
  name: string;
  port: number;
  url: string;
  /** Idempotent. Removes the container and its volume. */
  stop(): void;
}

function docker(args: string[]) {
  return spawnSync('docker', args, { encoding: 'utf8' });
}

export function freePort(): Promise<number> {
  return new Promise((resolve, reject) => {
    const srv = createServer();
    srv.once('error', reject);
    srv.listen(0, '127.0.0.1', () => {
      const { port } = srv.address() as { port: number };
      srv.close(() => resolve(port));
    });
  });
}

/** Run a command, inheriting stdio unless overridden; resolves with its exit code. */
export function run(
  cmd: string,
  args: string[],
  cwd: string,
  env: NodeJS.ProcessEnv,
  stdio: 'inherit' | 'ignore' = 'inherit',
): Promise<number> {
  return new Promise((resolve) => {
    const child = spawn(cmd, args, { cwd, env, stdio });
    child.on('error', () => resolve(1));
    child.on('close', (code, signal) => resolve(code ?? (signal ? 1 : 0)));
  });
}

async function waitReady(name: string): Promise<void> {
  // Official image restarts postgres after init, so require two consecutive OKs.
  let ok = 0;
  for (let i = 0; i < 60; i++) {
    const r = docker(['exec', name, 'pg_isready', '-U', 'volt', '-d', 'volt_test']);
    ok = r.status === 0 ? ok + 1 : 0;
    if (ok >= 2) return;
    await new Promise((r2) => setTimeout(r2, 500));
  }
  throw new Error('postgres container did not become ready in 30s');
}

export async function startPg(): Promise<Pg> {
  const name = `${PREFIX}${randomBytes(4).toString('hex')}`;
  const port = await freePort();
  if (port === 5432) throw new Error('refusing port 5432');
  const r = docker([
    'run', '-d', '--name', name,
    '-e', 'POSTGRES_USER=volt', '-e', 'POSTGRES_PASSWORD=volt_test', '-e', 'POSTGRES_DB=volt_test',
    '--tmpfs', '/var/lib/postgresql/data',
    '-p', `127.0.0.1:${port}:5432`,
    IMAGE,
  ]);
  if (r.status !== 0) throw new Error(`docker run failed: ${r.stderr}`);
  let stopped = false;
  const pg: Pg = {
    name,
    port,
    url: `postgresql://volt:volt_test@127.0.0.1:${port}/volt_test`,
    stop() {
      if (stopped) return;
      stopped = true;
      docker(['rm', '-f', '-v', name]);
    },
  };
  try {
    await waitReady(name);
  } catch (e) {
    pg.stop();
    throw e;
  }
  return pg;
}

export function migrate(pg: Pg, stdio: 'inherit' | 'ignore' = 'inherit'): Promise<number> {
  return run('pnpm', ['exec', 'prisma', 'migrate', 'deploy'], dbDir, { ...process.env, DATABASE_URL: pg.url }, stdio);
}

/** Run `fn` on every exit path: call from main().finally and on signals. */
export function onSignals(cleanup: () => void): void {
  for (const sig of ['SIGINT', 'SIGTERM', 'SIGHUP'] as const) {
    process.on(sig, () => {
      cleanup();
      process.exit(130);
    });
  }
}
