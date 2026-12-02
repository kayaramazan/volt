// F3 round 2 renderer fixes, checked in the running app (offline profile):
// focus after Escape for menu-opened dialogs, the mocks cap (New mock disabled
// at 100, rollback on a refused save), and the chain header in the error state.
import fs from 'node:fs';
import path from 'node:path';
import { launch } from './launcher';
import type { Page } from 'playwright-core';

const SCRATCH = '/private/tmp/claude-501/-Users-ramazan-kaya-Downloads-volt/a9822829-e8ac-42d9-b77d-be99299c8aa1/scratchpad/leak';
const FD = path.join(SCRATCH, 'flags');
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const results: Array<[string, boolean, string]> = [];
const check = (name: string, ok: boolean, info = '') => {
  results.push([name, ok, info]);
  console.log(ok ? 'PASS' : 'FAIL', name, info);
};

async function openMenu(p: Page) {
  await p.evaluate(() => {
    const b = document.querySelector('button[aria-label="More actions"]') as HTMLElement;
    b.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, cancelable: true, button: 0, pointerId: 1, pointerType: 'mouse', isPrimary: true }));
  });
  await sleep(300);
}
const active = (p: Page) =>
  p.evaluate(() => {
    const a = document.activeElement as HTMLElement | null;
    return a ? `${a.tagName}${a.getAttribute('aria-label') ? `[${a.getAttribute('aria-label')}]` : ''}` : 'none';
  });

(async () => {
  fs.mkdirSync(FD, { recursive: true });
  for (const f of fs.readdirSync(FD)) fs.rmSync(path.join(FD, f));
  const ud = path.join(SCRATCH, 'ud-verify');
  fs.rmSync(ud, { recursive: true, force: true });
  const app = await launch({
    userDataDir: ud,
    env: { VOLT_API_URL: 'http://127.0.0.1:9', F3_FLAG_DIR: FD, NODE_OPTIONS: `--require ${__dirname}/f3-ipc-hook.js`, F3_IPC_LOG: path.join(SCRATCH, 'ipc.log') },
  });
  const p = app.page;
  await p.evaluate(async () => {
    localStorage.setItem('volt:offline-skip', 'true');
    localStorage.setItem('volt:onboarded', 'true');
    const v = (window as unknown as { volt: Record<string, (i: unknown) => Promise<{ id: string; personal: Array<{ id: string }> }>> }).volt;
    const ws = await v['workspace:list']!({});
    const id = ws.personal[0]?.id ?? (await v['workspace:create']!({ name: 'P' })).id;
    const c = await v['collection:create']!({ workspaceId: id, parentId: null, name: 'Col' });
    const mocks = Array.from({ length: 100 }, (_, i) => ({ id: `m${i}`, name: `M${i}`, method: 'GET', pathPattern: `/m${i}`, enabled: true, status: 200, headers: [], contentType: 'application/json', body: '{}', delayMs: 0 }));
    await v['collection:update']!({ id: c.id, mocks });
    await v['chain:create']!({ workspaceId: id, name: 'First' });
    await v['chain:create']!({ workspaceId: id, name: 'Second' });
  });
  await p.reload();
  await sleep(4000);

  // 3. Focus after Escape for dialogs opened from the folder menu.
  for (const item of ['Mocks…', 'Export…', 'Auth & headers…']) {
    await openMenu(p);
    await p.locator('[role=menuitem]').filter({ hasText: item }).first().evaluate((e: HTMLElement) => e.click());
    await sleep(600);
    const open = await p.locator('[role=dialog]').count();
    await p.keyboard.press('Escape');
    await sleep(500);
    const a = await active(p);
    check(`focus after Escape (${item})`, open === 1 && a === 'BUTTON[More actions]', a);
  }

  // 1. Mocks cap: New mock disabled at 100, with the reason.
  await openMenu(p);
  await p.locator('[role=menuitem]').filter({ hasText: 'Mocks…' }).first().evaluate((e: HTMLElement) => e.click());
  await sleep(600);
  const btn = await p.evaluate(() => {
    const b = [...document.querySelectorAll('[role=dialog] button')].find((x) => (x as HTMLElement).innerText.includes('New mock')) as HTMLButtonElement | undefined;
    return b ? { disabled: b.disabled, title: b.title } : null;
  });
  check('New mock disabled at 100 mocks', !!btn?.disabled && btn.title === 'A collection can hold at most 100 mocks.', JSON.stringify(btn));
  // Refused save (injected failure of collection:update): the toggle rolls back.
  fs.writeFileSync(path.join(FD, 'fail-collection-update'), '1');
  const before = await p.evaluate(() => (document.querySelector('[role=dialog] input[type=checkbox]') as HTMLInputElement).checked);
  await p.evaluate(() => (document.querySelector('[role=dialog] input[type=checkbox]') as HTMLInputElement).click());
  await sleep(1200);
  const after = await p.evaluate(() => (document.querySelector('[role=dialog] input[type=checkbox]') as HTMLInputElement).checked);
  const toast = await p.evaluate(() => document.body.innerText.includes('Could not update collection'));
  check('refused save rolls the dialog back', before === true && after === true && toast, `before=${before} after=${after} toast=${toast}`);
  fs.rmSync(path.join(FD, 'fail-collection-update'));
  await p.keyboard.press('Escape');
  await sleep(400);

  // 2. Chain error state keeps the header (switcher + close).
  fs.writeFileSync(path.join(FD, 'fail-chain-get'), '1');
  await p.evaluate(() => (document.querySelector('button[title="Request chain board"]') as HTMLElement).click());
  await sleep(1500);
  const st = await p.evaluate(() => ({
    error: document.body.innerText.includes("Couldn't open this chain."),
    switcher: !!document.querySelector('button[title^="Switch chain"]'),
    close: !!document.querySelector('button[aria-label="Close chain board"]'),
  }));
  check('chain error state keeps switcher and close', st.error && st.switcher && st.close, JSON.stringify(st));
  fs.rmSync(path.join(FD, 'fail-chain-get'));
  // Switch to the other chain from the error state.
  await p.evaluate(() => (document.querySelector('button[title^="Switch chain"]') as HTMLElement).click());
  await sleep(300);
  const switched = await p.evaluate(() => {
    const items = [...document.querySelectorAll('[data-radix-popper-content-wrapper] button')] as HTMLElement[];
    const cur = (document.querySelector('button[title^="Switch chain"]') as HTMLElement).innerText.trim();
    const other = items.find((x) => /^(First|Second)/.test(x.innerText.trim()) && !x.innerText.trim().startsWith(cur));
    other?.click();
    return !!other;
  });
  await sleep(1500);
  const board = await p.evaluate(() => !!document.querySelector('.react-flow__pane'));
  check('switching chain from the error state opens the other board', switched && board, `switched=${switched} board=${board}`);
  await p.evaluate(() => (document.querySelector('button[aria-label="Close chain board"]') as HTMLElement).click());
  await sleep(400);
  check('close works', !(await p.evaluate(() => !!document.querySelector('.react-flow__pane'))));

  await app.close();
  console.log(results.every((r) => r[1]) ? 'ALL PASS' : 'SOME FAILED');
  process.exit(0);
})().catch((e) => {
  console.error(e);
  process.exit(1);
});
