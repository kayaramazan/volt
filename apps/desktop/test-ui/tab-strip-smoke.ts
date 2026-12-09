// Tab strip smoke test: opens several request/folder tabs, makes one dirty,
// checks the dot ↔ × slot, the right-click menu (Close tabs to the right) and
// screenshots the strip in dark and light.
//
//   pnpm exec vite build && pnpm exec tsx test-ui/tab-strip-smoke.ts [out-dir]
import { mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { launch } from './launcher';

type VoltWindow = { volt: Record<string, (input: object) => Promise<unknown>> };

(async () => {
  const out = process.argv[2];
  if (out) mkdirSync(out, { recursive: true });
  const app = await launch();
  const { page } = app;
  let failed = false;
  const check = (name: string, ok: boolean, detail = '') => {
    console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? `  (${detail})` : ''}`);
    if (!ok) failed = true;
  };
  const ipc = <T>(ch: string, input: object = {}) =>
    page.evaluate(([c, i]) => (window as unknown as VoltWindow).volt[c as string]!(i as object), [ch, input]) as Promise<T>;
  const strip = page.getByRole('tablist', { name: 'Open tabs' });
  const pageErrors: string[] = [];
  page.on('pageerror', (e) => pageErrors.push(e.message));
  const shot = async (name: string) => {
    if (!out) return;
    await page.waitForTimeout(300);
    await page.screenshot({ path: join(out, `${name}.png`), clip: { x: 240, y: 30, width: 1400, height: 150 } });
  };

  try {
    const fresh = page.getByText('Get started');
    if (await fresh.count()) await fresh.first().click();
    await page.waitForTimeout(800);
    await page.keyboard.press('Escape');
    const ws = (await ipc<{ personal: Array<{ id: string }> }>('workspace:list')).personal[0]!;
    const folder = await ipc<{ id: string }>('collection:create', { workspaceId: ws.id, parentId: null, name: 'Billing' });
    const reqs = [
      ['GET', 'List customers'],
      ['POST', 'Create subscription'],
      ['PATCH', 'Update plan'],
      ['DELETE', 'Cancel subscription with a very long name that truncates'],
      // Enough tabs to overflow the strip, so the edge fades show.
      ...Array.from({ length: 12 }, (_, n) => ['GET', `Report endpoint ${n + 1}`]),
    ];
    for (const [i, [method, name]] of reqs.entries()) {
      await ipc('apiRequest:create', { workspaceId: ws.id, collectionId: folder.id, name, method, url: `https://api.example.com/${i}`, sortOrder: i });
    }
    await page.reload();
    await page.waitForTimeout(1500);
    await page.getByRole('button', { name: /^Billing/ }).first().click();
    await page.waitForTimeout(400);
    for (const [, name] of reqs) {
      await page.getByText(name!, { exact: true }).first().click();
      await page.waitForTimeout(250);
    }
    const count = await strip.getByRole('tab').count();
    check('tabs open', count >= 16, `${count}`);
    // Edge fades: the strip is scrolled to the last (active) tab.
    const fades = () =>
      strip.evaluate((el) =>
        [...el.parentElement!.querySelectorAll(':scope > [aria-hidden].pointer-events-none')].slice(0, 2).map((f) => getComputedStyle(f).opacity),
      );
    await page.waitForTimeout(600);
    check('overflow: left fade shown', (await fades())[0] === '1', String(await fades()));
    await strip.evaluate((el) => el.scrollTo({ left: 0 }));
    await page.waitForTimeout(600);
    check('scrolled to start: only the right fade', String(await fades()) === '0,1', String(await fades()));

    // Dirty: edit the URL of the active request.
    await page.locator('input[value^="https://api.example.com/"]').first().click();
    await page.keyboard.press('End');
    await page.keyboard.type('?expand=items');
    await page.waitForTimeout(300);
    const active = strip.getByRole('tab', { selected: true });
    check('active tab shows the unsaved dot', (await active.getByLabel('Unsaved changes').count()) === 1);

    for (const scheme of ['dark', 'light'] as const) {
      await page.emulateMedia({ colorScheme: scheme });
      await page.mouse.move(5, 5);
      await shot(`${scheme}-strip`);
      await strip.getByRole('tab').nth(2).hover();
      await shot(`${scheme}-hover`);
    }

    // Right-click → Close tabs to the right.
    await page.emulateMedia({ colorScheme: 'dark' });
    await strip.getByRole('tab').nth(1).click({ button: 'right' });
    await page.getByRole('menuitem', { name: 'Close tabs to the right' }).waitFor({ timeout: 3000 });
    await shot('dark-menu');
    // The dirty tab is among them: the in-app confirm asks first.
    let nativeDialogs = 0;
    page.on('dialog', (d) => { nativeDialogs++; void d.dismiss(); });
    await page.getByRole('menuitem', { name: 'Close tabs to the right' }).click();
    const confirm = page.getByRole('dialog', { name: 'Discard unsaved changes?' });
    await confirm.waitFor({ timeout: 3000 });
    if (out) {
      const box = (await confirm.boundingBox())!;
      for (const scheme of ['dark', 'light'] as const) {
        await page.emulateMedia({ colorScheme: scheme });
        await page.waitForTimeout(250);
        await page.screenshot({ path: join(out, `${scheme}-confirm.png`), clip: { x: box.x - 24, y: box.y - 24, width: box.width + 48, height: box.height + 48 } });
      }
      await page.emulateMedia({ colorScheme: 'dark' });
    }
    await confirm.getByRole('button', { name: 'Keep editing' }).click();
    await page.waitForTimeout(300);
    check('Keep editing closes nothing', (await strip.getByRole('tab').count()) === count && (await confirm.count()) === 0);
    await strip.getByRole('tab').nth(1).click({ button: 'right' });
    await page.getByRole('menuitem', { name: 'Close tabs to the right' }).click();
    await confirm.waitFor({ timeout: 3000 });
    check('the confirm button has focus', await page.evaluate(() => document.activeElement?.textContent === 'Discard and close'));
    await page.keyboard.press('Enter');
    await page.waitForTimeout(500);
    check('no native confirm popup', nativeDialogs === 0);
    check('close to the right leaves two tabs', (await strip.getByRole('tab').count()) === 2);
    await page.waitForTimeout(600);
    check('no overflow: no fades', String(await fades()) === '0,0', String(await fades()));
    check('no page errors', pageErrors.length === 0, pageErrors.join(' | '));
  } catch (e) {
    console.log('FAIL  unexpected error', e);
    if (out) await page.screenshot({ path: join(out, 'failed.png') });
    failed = true;
  } finally {
    await app.close();
  }
  process.exit(failed ? 1 : 0);
})();
