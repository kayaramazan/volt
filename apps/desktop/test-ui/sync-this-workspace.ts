// End-to-end check of "Sync this workspace" on the real app and a real backend.
//
//   npx vite build && npx tsx test-ui/sync-this-workspace.ts
//
// A throwaway Postgres + backend (apps/backend/scripts/dev-backend.ts). Device A
// works offline (a workspace with a collection, a request and an environment),
// creates an account, then presses "Sync this workspace" in the top bar.
// Device B (a second, fresh profile) signs in to the same account and must
// receive all of it. Screenshots go to $SYNC_SHOTS (default: os tmp).

import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { Page } from 'playwright-core';
import { launch } from './launcher';
import { startBackend } from '../../backend/scripts/dev-backend';

const SHOTS = process.env.SYNC_SHOTS ?? fs.mkdtempSync(path.join(os.tmpdir(), 'sync-ws-'));
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
type Volt = Record<string, (input?: unknown) => Promise<unknown>>;
const call = <T>(page: Page, channel: string, input: unknown = {}) =>
  page.evaluate(([c, i]) => (window as unknown as { volt: Volt }).volt[c as string]!(i) as Promise<unknown>, [channel, input] as const) as Promise<T>;
const shot = async (page: Page, name: string) => {
  const p = path.join(SHOTS, `${name}.png`);
  await page.screenshot({ path: p });
  return p;
};
const text = (page: Page) => page.evaluate(() => document.body.innerText);
async function waitFor(what: string, fn: () => Promise<boolean>, ms = 20_000) {
  const end = Date.now() + ms;
  while (Date.now() < end) {
    if (await fn()) return;
    await sleep(300);
  }
  throw new Error(`Timed out waiting for: ${what}`);
}
async function pickWorkspace(page: Page, name: string) {
  // Radix Select: mouse events from CDP do not arrive, the keyboard does.
  await page.locator('button[aria-label="Workspace"]').first().focus();
  await page.keyboard.press('Enter');
  await sleep(300);
  await page.keyboard.type(name, { delay: 30 });
  await page.keyboard.press('Enter');
  await sleep(800);
}
const results: Array<[string, boolean]> = [];
const check = (name: string, ok: boolean) => {
  results.push([name, ok]);
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}`);
};

async function main() {
  const backend = await startBackend({ quiet: true });
  const env = { VOLT_API_URL: backend.apiUrl };
  const email = `sync-${Date.now()}@example.test`;
  const password = 'sync-test-1234';
  const a = await launch({ env });
  let b: Awaited<ReturnType<typeof launch>> | null = null;
  try {
    // ── Device A, offline ───────────────────────────────────────────────
    await waitFor('welcome screen', async () => /Skip and explore on my own/.test(await text(a.page)));
    await a.page.locator('button', { hasText: /Skip and explore on my own/ }).first().evaluate((e: HTMLElement) => e.click());
    await sleep(800);
    const ws = await call<{ id: string; localOnly: boolean }>(a.page, 'workspace:create', { name: 'Offline work' });
    check('a workspace made while signed out is local-only', ws.localOnly === true);
    const col = await call<{ id: string }>(a.page, 'collection:create', { workspaceId: ws.id, parentId: null, name: 'Payments' });
    await call(a.page, 'apiRequest:create', {
      workspaceId: ws.id,
      collectionId: col.id,
      name: 'List invoices',
      method: 'GET',
      url: 'https://api.example.test/invoices',
    });
    await call(a.page, 'env:create', { workspaceId: ws.id, name: 'Dev' });

    // ── Device A signs up; the workspace still does not sync by itself ─
    const reg = await call<{ success: boolean; errorMessage?: string }>(a.page, 'auth:register', { email, name: 'Sync Tester', password });
    if (!reg.success) throw new Error(`register failed: ${reg.errorMessage}`);
    await a.page.reload();
    await sleep(1500);
    // Open the offline workspace in the top bar's workspace select.
    await pickWorkspace(a.page, 'Offline work');
    await waitFor('Sync this workspace button', async () => /Sync this workspace/.test(await text(a.page)));
    const optLabel = await a.page.locator('button[aria-label="Workspace"]').first().textContent();
    check('signed in, the switcher marks it "· This computer"', /This computer/.test(optLabel ?? ''));
    console.log('shot:', await shot(a.page, '1-signed-in-local-workspace'));
    await sleep(6000); // a full push interval: nothing may be uploaded yet
    const before = await call<{ personal: Array<{ id: string; localOnly?: boolean }> }>(a.page, 'workspace:list');
    check('still local-only after sign-in until the user chooses to sync', !!before.personal.find((w) => w.id === ws.id)?.localOnly);

    // ── Press "Sync this workspace" and confirm ───────────────────────────
    await a.page.locator('button', { hasText: /^Sync this workspace$/ }).first().evaluate((e: HTMLElement) => e.click());
    await waitFor('confirm dialog', async () => /to your account\?/.test(await text(a.page)));
    console.log('shot:', await shot(a.page, '2-confirm'));
    await a.page.locator('button', { hasText: /^Sync workspace$/ }).first().evaluate((e: HTMLElement) => e.click());
    await waitFor('workspace synced', async () => {
      const l = await call<{ personal: Array<{ id: string; localOnly?: boolean }> }>(a.page, 'workspace:list');
      return l.personal.find((w) => w.id === ws.id)?.localOnly === false;
    });
    await waitFor('push finished (no pending changes)', async () => {
      const s = await call<{ state?: string; pendingChanges?: number }>(a.page, 'sync:status');
      return s.state === 'synced' && (s.pendingChanges ?? 0) === 0;
    }, 30_000);
    const after = await text(a.page);
    check('top bar button is gone and shows Synced', !/Sync this workspace/.test(after) && /Synced/.test(after));
    console.log('shot:', await shot(a.page, '3-synced'));

    // Server side: the workspace and its rows are there.
    const login = await fetch(`${backend.apiUrl}/api/auth/login`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ email, password }),
    }).then((r) => r.json() as Promise<{ sessionId?: string }>);
    const token = login.sessionId;
    const pull = await fetch(`${backend.apiUrl}/api/sync/pull?workspaceId=${ws.id}&since=0`, {
      headers: { authorization: `Bearer ${token}` },
    }).then((r) => r.json() as Promise<{ changes: Array<{ table: string; data?: { name?: string } }> }>);
    const names = pull.changes.map((c) => `${c.table}:${c.data?.name}`);
    check('server has the collection, request and environment', ['collection:Payments', 'request:List invoices', 'environment:Dev'].every((n) => names.includes(n)));

    // ── Device B: fresh profile, same account ─────────────────────────────
    b = await launch({ env });
    await waitFor('welcome screen on B', async () => /Skip and explore on my own/.test(await text(b!.page)));
    const lb = await call<{ success: boolean; errorMessage?: string }>(b.page, 'auth:login', { email, password });
    if (!lb.success) throw new Error(`login on B failed: ${lb.errorMessage}`);
    await b.page.reload();
    await waitFor('workspace arrives on B', async () => {
      const l = await call<{ personal: Array<{ id: string }> }>(b!.page, 'workspace:list');
      return l.personal.some((w) => w.id === ws.id);
    });
    await waitFor('collection arrives on B', async () => {
      const cols = await call<Array<{ name: string }>>(b!.page, 'collection:list', { workspaceId: ws.id });
      return cols.some((c) => c.name === 'Payments');
    });
    const reqs = await call<Array<{ name: string; url: string }>>(b.page, 'apiRequest:list', { workspaceId: ws.id });
    check('device B has the request with its URL', reqs.some((r) => r.name === 'List invoices' && r.url === 'https://api.example.test/invoices'));
    const envs = await call<Array<{ name: string }>>(b.page, 'env:list', { workspaceId: ws.id });
    check('device B has the environment', envs.some((e) => e.name === 'Dev'));
    await pickWorkspace(b.page, 'Offline work');
    await sleep(1500);
    console.log('shot:', await shot(b.page, '4-device-b'));
  } finally {
    await b?.close();
    await a.close();
    await backend.stop();
  }
  const failed = results.filter(([, ok]) => !ok);
  console.log(`\n${results.length - failed.length}/${results.length} checks passed. Screenshots: ${SHOTS}`);
  process.exit(failed.length ? 1 : 0);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
