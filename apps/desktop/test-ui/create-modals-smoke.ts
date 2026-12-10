// New request, New collection and Import dialogs: layout screenshots and the
// main paths (name derived from the URL, type switch, paste detection, import).
//
//   pnpm exec vite build && pnpm exec tsx test-ui/create-modals-smoke.ts [out-dir]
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
  const dialog = page.getByRole('dialog');
  const shot = async (name: string) => {
    if (!out) return;
    for (const scheme of ['dark', 'light'] as const) {
      await page.emulateMedia({ colorScheme: scheme });
      await page.waitForTimeout(250);
      const box = await dialog.boundingBox();
      if (box) await page.screenshot({ path: join(out, `${name}-${scheme}.png`), clip: { x: box.x - 24, y: box.y - 24, width: box.width + 48, height: box.height + 48 } });
    }
    await page.emulateMedia({ colorScheme: 'dark' });
  };
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));

  try {
    await page.waitForTimeout(1500);
    const fresh = page.getByText('Get started');
    if (await fresh.count()) await fresh.first().click();
    await page.waitForTimeout(800);
    await page.keyboard.press('Escape');

    // New request
    await page.getByRole('button', { name: /^New request/ }).click();
    await dialog.waitFor();
    check('URL field has focus', await page.evaluate(() => document.activeElement?.id === 'new-request-url'));
    await shot('request-empty');
    check('Create is disabled with no name and no URL', await dialog.getByRole('button', { name: 'Create request' }).isDisabled());
    await page.keyboard.type('https://api.example.com/v1/invoices?limit=10');
    check('name is offered from the URL', (await dialog.getByText('named "invoices"').count()) === 1);
    await shot('request-http');
    await dialog.getByRole('radio', { name: 'GraphQL' }).click();
    check('GraphQL hides the method', (await dialog.getByText('Method', { exact: true }).count()) === 0);
    await dialog.getByRole('radio', { name: 'GraphQL' }).press('ArrowRight');
    check('arrow keys move the type', (await dialog.getByRole('radio', { name: 'WebSocket' }).getAttribute('aria-checked')) === 'true');
    await shot('request-websocket');
    await dialog.getByRole('radio', { name: 'HTTP' }).click();
    await page.locator('#new-request-url').press('Enter');
    await page.waitForTimeout(800);
    check('Enter creates the request and opens its tab', (await dialog.count()) === 0 && (await page.getByRole('tab', { name: /invoices/ }).count()) === 1);

    // New collection
    await page.getByRole('button', { name: 'More to create' }).click();
    await page.getByRole('menuitem', { name: 'Collection' }).click();
    await dialog.waitFor();
    await page.keyboard.type('Billing API');
    await shot('collection');
    await dialog.getByRole('button', { name: 'Create collection' }).click();
    await page.waitForTimeout(600);
    check('collection is created', (await page.getByText('Billing API').count()) > 0 && (await dialog.count()) === 0);

    // Import
    await page.getByRole('button', { name: 'Import', exact: true }).click();
    await dialog.waitFor();
    await shot('import-empty');
    check('Import is disabled with nothing chosen', await dialog.getByRole('button', { name: 'Import', exact: true }).isDisabled());
    await dialog.locator('#import-paste').fill('not a known format');
    check('unknown paste is flagged', (await dialog.getByText('Not recognized yet').count()) === 1);
    await dialog.locator('#import-paste').fill("curl -X POST https://api.example.com/v1/refunds -H 'Authorization: Bearer abc' -d '{\"amount\": 5}'");
    await page.waitForTimeout(300);
    check('cURL is detected', (await dialog.getByText(/cURL/).count()) >= 2);
    await shot('import-paste');
    await dialog.getByRole('button', { name: 'Import', exact: true }).click();
    await dialog.getByText('Import complete').waitFor({ timeout: 5000 });
    await shot('import-done');
    check('result shows counts', (await dialog.getByText('Request', { exact: true }).count()) === 1);
    await dialog.getByRole('button', { name: 'Done' }).click();
    await page.waitForTimeout(400);
    check('Done closes the dialog', (await dialog.count()) === 0);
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
