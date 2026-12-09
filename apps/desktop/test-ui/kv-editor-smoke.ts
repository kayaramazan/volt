// Key/value list (params, headers, form body): add by typing in the add row,
// switch an entry off, remove one; screenshots in dark and light.
//
//   pnpm exec vite build && pnpm exec tsx test-ui/kv-editor-smoke.ts [out-dir]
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
  const shot = async (name: string) => {
    if (!out) return;
    for (const scheme of ['dark', 'light'] as const) {
      await page.emulateMedia({ colorScheme: scheme });
      await page.mouse.move(700, 600);
      await page.waitForTimeout(250);
      await page.screenshot({ path: join(out, `${name}-${scheme}.png`), clip: { x: 280, y: 150, width: 1000, height: 330 } });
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
    const ws = (await ipc<{ personal: Array<{ id: string }> }>('workspace:list')).personal[0]!;
    await ipc('apiRequest:create', {
      workspaceId: ws.id, collectionId: null, name: 'List invoices', method: 'GET',
      url: 'https://api.example.com/customers/:customerId/invoices?status=open&limit=25',
      headers: [
        { id: 'h1', key: 'Authorization', value: 'Bearer {{token}}', enabled: true },
        { id: 'h2', key: 'Accept', value: 'application/json', enabled: true },
        { id: 'h3', key: 'X-Debug', value: '1', enabled: false },
      ],
    });
    await page.reload();
    await page.waitForTimeout(1500);
    await page.getByText('List invoices', { exact: true }).first().click();
    await page.waitForTimeout(600);

    // Params
    await page.getByRole('tab', { name: /^Params/ }).click();
    const params = page.getByRole('tabpanel');
    const keys = () => params.getByLabel('Param', { exact: true });
    check('params come from the URL, plus the add row', (await keys().count()) === 3, String(await keys().count()));
    await keys().last().click();
    await page.keyboard.type('cursor');
    await page.waitForTimeout(200);
    check('typing in the add row makes an entry and a new add row', (await keys().count()) === 4);
    await params.getByLabel('Value of cursor').click();
    await page.keyboard.type('{{next}}');
    await page.waitForTimeout(300);
    const url = () => page.locator('input[value^="https://api.example.com/"]').first().inputValue();
    check('URL follows the list', (await url()).includes('cursor='), await url());
    await params.getByRole('checkbox', { name: 'Send limit' }).click();
    await page.waitForTimeout(300);
    check('switching an entry off drops it from the URL', !(await url()).includes('limit=25'), await url());
    await shot('params');
    await params.getByRole('button', { name: 'Remove status' }).click({ force: true });
    await page.waitForTimeout(300);
    check('remove deletes the entry', (await keys().count()) === 3 && !(await url()).includes('status='));

    // Headers
    await page.getByRole('tab', { name: /^Headers/ }).click();
    await page.waitForTimeout(300);
    const headers = page.getByRole('tabpanel');
    check('headers listed with the add row', (await headers.getByLabel('Header', { exact: true }).count()) === 4);
    check('a disabled header is unchecked', (await headers.getByRole('checkbox', { name: 'Send X-Debug' }).getAttribute('aria-checked')) === 'false');
    await shot('headers');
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
