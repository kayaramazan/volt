/**
 * Local backend for UI tests: throwaway Postgres (see pg-container.ts), the
 * NestJS backend compiled to a temp dir (the tracked dist/ is left alone) and
 * run against it, /health awaited, everything torn down on exit.
 *
 *   tsx scripts/dev-backend.ts [-- <command> [args...]]
 *
 * With a command: runs it with VOLT_API_URL pointing at the backend and exits
 * with its code. Without: stays up until SIGINT/SIGTERM and prints the URL.
 * Also importable: `const b = await startBackend(); ... await b.stop()`.
 */
import { spawn, type ChildProcess } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { startPg, migrate, run, freePort, backendDir, type Pg } from './pg-container';

export interface DevBackend {
  apiUrl: string;
  pg: Pg;
  /** Idempotent; kills the server and removes the DB container and build. */
  stop(): Promise<void>;
}

const BUILD_DIR = path.join(backendDir, '.test-dist');

export async function startBackend(opts: { quiet?: boolean } = {}): Promise<DevBackend> {
  const stdio = opts.quiet ? 'ignore' : 'inherit';
  let pg: Pg | undefined;
  let server: ChildProcess | undefined;
  let stopped = false;
  const stop = async () => {
    if (stopped) return;
    stopped = true;
    if (server?.pid && server.exitCode === null) {
      const exited = new Promise<void>((r) => server!.once('exit', () => r()));
      server.kill('SIGTERM');
      await Promise.race([exited, new Promise((r) => setTimeout(r, 3000))]);
      if (server.exitCode === null) server.kill('SIGKILL');
    }
    pg?.stop();
    fs.rmSync(BUILD_DIR, { recursive: true, force: true });
  };
  // Last resort if the host process dies without awaiting stop().
  process.once('exit', () => {
    pg?.stop();
    fs.rmSync(BUILD_DIR, { recursive: true, force: true });
    try { server?.kill('SIGKILL'); } catch { /* gone */ }
  });
  try {
    pg = await startPg();
    if ((await migrate(pg, stdio)) !== 0) throw new Error('prisma migrate deploy failed');
    const build = await run(
      'pnpm',
      ['exec', 'tsc', '-p', 'tsconfig.json', '--outDir', BUILD_DIR, '--incremental', 'false'],
      backendDir, process.env, stdio,
    );
    if (build !== 0) throw new Error('backend build failed');

    const port = await freePort();
    server = spawn('node', [path.join(BUILD_DIR, 'main.js')], {
      cwd: backendDir,
      stdio: opts.quiet ? 'ignore' : 'inherit',
      env: {
        ...process.env,
        DATABASE_URL: pg.url,
        SESSION_SECRET: 'volt-ui-test-secret-not-for-production',
        PORT: String(port),
        NODE_ENV: 'development',
        CORS_ORIGINS: 'http://localhost:5173',
      },
    });
    let died = false;
    server.once('exit', () => (died = true));
    const apiUrl = `http://127.0.0.1:${port}`;
    const deadline = Date.now() + 30_000;
    for (;;) {
      if (died) throw new Error('backend exited before /health came up');
      try {
        if ((await fetch(`${apiUrl}/health`)).ok) break;
      } catch { /* not up yet */ }
      if (Date.now() > deadline) throw new Error('backend /health timeout');
      await new Promise((r) => setTimeout(r, 200));
    }
    return { apiUrl, pg, stop };
  } catch (e) {
    await stop();
    throw e;
  }
}

async function main(): Promise<number> {
  const sep = process.argv.indexOf('--');
  const cmd = sep >= 0 ? process.argv.slice(sep + 1) : [];
  const b = await startBackend();
  let stopping = false;
  const shutdown = async () => {
    if (stopping) return;
    stopping = true;
    await b.stop();
    process.exit(130);
  };
  for (const sig of ['SIGINT', 'SIGTERM', 'SIGHUP'] as const) process.on(sig, () => void shutdown());
  try {
    if (!cmd.length) {
      console.log(`backend ready: ${b.apiUrl} (db port ${b.pg.port}); Ctrl-C to stop`);
      await new Promise(() => undefined);
    }
    return await run(cmd[0], cmd.slice(1), process.cwd(), { ...process.env, VOLT_API_URL: b.apiUrl });
  } finally {
    await b.stop();
  }
}

if (require.main === module) {
  main().then((c) => process.exit(c), (e) => {
    console.error(String(e instanceof Error ? e.message : e));
    process.exit(1);
  });
}
