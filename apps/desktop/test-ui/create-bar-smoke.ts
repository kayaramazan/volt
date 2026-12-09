// Sidebar create bar: split "New request" button, its menu and Import.
//
//   pnpm exec vite build && pnpm exec tsx test-ui/create-bar-smoke.ts [out-dir]
import { mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { launch } from './launcher';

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
  const shot = async (name: string, h = 330) => {
    if (!out) return;
    await page.waitForTimeout(300);
    await page.screenshot({ path: join(out, `${name}.png`), clip: { x: 0, y: 40, width: 560, height: h } });
  };
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));

  try {
    await page.waitForTimeout(1500);
    const fresh = page.getByText('Get started');
    if (await fresh.count()) await fresh.first().click();
    await page.waitForTimeout(800);
    await page.keyboard.press('Escape');

    for (const scheme of ['dark', 'light'] as const) {
      await page.emulateMedia({ colorScheme: scheme });
      await shot(`${scheme}-bar`, 130);
    }
    await page.emulateMedia({ colorScheme: 'dark' });

    await page.getByRole('button', { name: 'More to create' }).click();
    const items = await page.getByRole('menuitem').allTextContents();
    check('menu lists request, collection, WebSocket and import', items.length === 4, items.join(' | '));
    await shot('dark-menu');
    await page.emulateMedia({ colorScheme: 'light' });
    await shot('light-menu');
    await page.emulateMedia({ colorScheme: 'dark' });
    await page.getByRole('menuitem', { name: 'Collection' }).click();
    check('Collection opens the new collection dialog', (await page.getByRole('dialog').getByText('New collection').count()) > 0);
    await page.keyboard.press('Escape');

    await page.getByRole('button', { name: /^New request/ }).click();
    check('main button opens the new request dialog', (await page.getByRole('dialog').count()) > 0);
    await page.keyboard.press('Escape');
    await page.waitForTimeout(300);

    await page.getByRole('button', { name: 'Import', exact: true }).click();
    check('Import opens the import dialog', (await page.getByRole('dialog').getByText('Import').count()) > 0);
    await page.keyboard.press('Escape');
    check('no page errors', errors.length === 0, errors.join(' | '));
  } catch (e) {
    console.log('FAIL  unexpected error', e);
    if (out) await page.screenshot({ path: join(out, 'failed.png') });
    failed = true;
  } finally {
    await app.close();
  }
  process.exit(failed ? 1 : 0);
})();
