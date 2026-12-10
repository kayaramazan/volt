// Shared launcher for the CDP UI tests and the resource measurement script.
// Builds nothing: run `npx vite build` first for the dev target. Spawns the app
// with a fresh temp user-data dir (so the single-instance lock and the real DB
// are never touched), waits for the CDP endpoint and connects playwright-core.

import { spawn, execFileSync, type ChildProcess } from 'node:child_process';
import fs from 'node:fs';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { parseCpuTime } from './cpu';
import { chromium, type Browser, type Page } from 'playwright-core';

export const DESKTOP_DIR = path.resolve(__dirname, '..');
export const REPO_DIR = path.resolve(DESKTOP_DIR, '..', '..');

// Packaged builds that predate the keychain isolation share the 'Chita'
// keychain service with the user's real install, so they must never talk to a
// backend with a restored real session. Point them at a dead port.
const DEAD_API = 'http://127.0.0.1:9';

export interface LaunchOptions {
  /** 'dev' (default) or path to a packaged app binary. Env: VOLT_TEST_APP. */
  target?: string;
  /** Dev target only: app directory passed to electron (default: apps/desktop). */
  appDir?: string;
  /** Reuse this user-data dir (kept on close). Default: fresh temp dir. */
  userDataDir?: string;
  port?: number;
  env?: Record<string, string>;
}

export interface LaunchedApp {
  browser: Browser;
  page: Page;
  pid: number;
  userDataDir: string;
  target: string;
  /** ms from spawn until the first page's root content is rendered. */
  startupMs: number;
  /** Graceful quit (SIGTERM) when `graceful`, then kill the tree. Deletes the temp dir unless it was supplied. */
  close(opts?: { graceful?: boolean }): Promise<void>;
}

export function resolveTarget(t?: string): string {
  return t ?? process.env.VOLT_TEST_APP ?? 'dev';
}

export function isPackaged(target: string): boolean {
  return target !== 'dev';
}

async function freePort(): Promise<number> {
  return new Promise((resolve, reject) => {
    const srv = net.createServer();
    srv.once('error', reject);
    srv.listen(0, '127.0.0.1', () => {
      const { port } = srv.address() as net.AddressInfo;
      srv.close(() => resolve(port));
    });
  });
}

export interface ProcRow {
  pid: number;
  ppid: number;
  cpu: number;
  /** Cumulative CPU time (user + system) in seconds. */
  cpuSec: number;
  command: string;
}


export function listProcs(): ProcRow[] {
  const out = execFileSync('ps', ['-A', '-o', 'pid=,ppid=,%cpu=,time=,command='], {
    encoding: 'utf8',
    maxBuffer: 32 * 1024 * 1024,
  });
  const rows: ProcRow[] = [];
  for (const line of out.split('\n')) {
    const m = line.match(/^\s*(\d+)\s+(\d+)\s+([\d.]+)\s+(\S+)\s+(.*)$/);
    if (m) rows.push({ pid: +m[1], ppid: +m[2], cpu: +m[3], cpuSec: parseCpuTime(m[4]), command: m[5] });
  }
  return rows;
}

/** The pid plus all of its descendants. */
export function processTree(rootPid: number, rows = listProcs()): ProcRow[] {
  const byParent = new Map<number, ProcRow[]>();
  for (const r of rows) {
    const arr = byParent.get(r.ppid) ?? [];
    arr.push(r);
    byParent.set(r.ppid, arr);
  }
  const out: ProcRow[] = [];
  const root = rows.find((r) => r.pid === rootPid);
  if (!root) return out;
  const queue = [root];
  while (queue.length) {
    const cur = queue.shift()!;
    out.push(cur);
    queue.push(...(byParent.get(cur.pid) ?? []));
  }
  return out;
}

async function waitFor<T>(fn: () => Promise<T | null | false>, timeoutMs: number, what: string): Promise<T> {
  const deadline = Date.now() + timeoutMs;
  for (;;) {
    try {
      const v = await fn();
      if (v) return v;
    } catch {
      /* retry */
    }
    if (Date.now() > deadline) throw new Error(`Timed out waiting for ${what}`);
    await new Promise((r) => setTimeout(r, 100));
  }
}

export async function launch(opts: LaunchOptions = {}): Promise<LaunchedApp> {
  const target = resolveTarget(opts.target);
  const ownsDir = !opts.userDataDir;
  const userDataDir = opts.userDataDir ?? fs.mkdtempSync(path.join(os.tmpdir(), 'volt-ui-'));
  const port = opts.port ?? (await freePort());
  const mcpPort = await freePort();

  const env: NodeJS.ProcessEnv = {
    ...process.env,
    VOLT_USER_DATA_DIR: userDataDir,
    VOLT_MCP_PORT: String(mcpPort), // never fight the installed app for 7465
    ...opts.env,
  };
  delete env.ELECTRON_RUN_AS_NODE;
  if (isPackaged(target) && !opts.env?.VOLT_API_URL && !process.env.VOLT_ALLOW_PACKAGED_LOGIN) {
    env.VOLT_API_URL = DEAD_API;
  }

  const args = [`--remote-debugging-port=${port}`];
  const started = performance.now();
  let child: ChildProcess;
  if (target === 'dev') {
    const bin = path.join(DESKTOP_DIR, 'node_modules', '.bin', 'electron');
    child = spawn(bin, [opts.appDir ?? '.', ...args], { cwd: DESKTOP_DIR, env, stdio: 'ignore', detached: true });
  } else {
    child = spawn(target, args, { env, stdio: 'ignore', detached: true });
  }
  const pid = child.pid!;
  let exited = false;
  child.once('exit', () => (exited = true));

  const killTree = () => {
    const pids = processTree(pid).map((p) => p.pid).reverse();
    for (const p of pids) {
      try {
        process.kill(p, 'SIGKILL');
      } catch {
        /* already gone */
      }
    }
  };

  let browser: Browser | undefined;
  try {
    await waitFor(
      async () => {
        if (exited) throw new Error('App exited before CDP came up');
        const r = await fetch(`http://127.0.0.1:${port}/json/version`);
        return r.ok;
      },
      30_000,
      'CDP endpoint',
    );
    browser = await chromium.connectOverCDP(`http://127.0.0.1:${port}`);
    const page = await waitFor(
      async () => browser!.contexts().flatMap((c) => c.pages()).find((p) => p.url().startsWith('file:') || p.url().startsWith('http')) ?? null,
      30_000,
      'first page',
    );
    await page.waitForFunction(() => (document.getElementById('root')?.childElementCount ?? 0) > 0, undefined, {
      timeout: 30_000,
    });
    const startupMs = performance.now() - started;

    return {
      browser,
      page,
      pid,
      userDataDir,
      target,
      startupMs,
      async close(o) {
        try {
          await browser?.close();
        } catch {
          /* ignore */
        }
        if (o?.graceful) {
          try {
            process.kill(pid, 'SIGTERM');
          } catch {
            /* ignore */
          }
          const t0 = Date.now();
          while (Date.now() - t0 < 8000 && processTree(pid).length) await new Promise((r) => setTimeout(r, 200));
        }
        killTree();
        if (ownsDir) fs.rmSync(userDataDir, { recursive: true, force: true });
      },
    };
  } catch (e) {
    try {
      await browser?.close();
    } catch {
      /* ignore */
    }
    killTree();
    if (ownsDir) fs.rmSync(userDataDir, { recursive: true, force: true });
    throw e;
  }
}

/** Dismiss the "MCP port in use" style dialog if present. */
export async function dismissDialogs(page: Page): Promise<void> {
  await page.keyboard.press('Escape').catch(() => {});
}

export interface Credentials {
  apiUrl: string;
  email: string;
  password: string;
  name: string;
}

export function credentialsFromEnv(): Credentials | null {
  const apiUrl = process.env.VOLT_API_URL;
  const email = process.env.VOLT_TEST_EMAIL;
  const password = process.env.VOLT_TEST_PASSWORD;
  if (!apiUrl || !email || !password) return null;
  return { apiUrl, email, password, name: process.env.VOLT_TEST_NAME ?? 'Chita UI Test' };
}

/** Register (ignoring "already exists") then log in through the app's IPC. Returns true on success. */
export async function loginViaApp(page: Page, c: Credentials): Promise<boolean> {
  await fetch(`${c.apiUrl}/api/auth/register`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ email: c.email, name: c.name, password: c.password }),
  }).catch(() => {});
  const res = await page.evaluate(
    async ({ email, password }) => {
      const v = (window as any).volt;
      try {
        await v['auth:login']({ email, password });
        const s = await v['auth:status']({});
        return !!s?.loggedIn;
      } catch {
        return false;
      }
    },
    { email: c.email, password: c.password },
  );
  return res;
}
