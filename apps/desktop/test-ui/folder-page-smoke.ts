// Folder tab smoke test against the real app (dev build, throwaway profile).
// Seeds a "Payments" folder (description, auth, headers, variables incl. a
// secret, a sub-folder, requests with params/body/examples), then:
//   - clicking the folder in the sidebar opens its tab on Overview
//   - every section renders; rename from the header works
//   - Variables: an edit marks the tab dirty, survives a tab switch, saves
//   - Overview "Edit" opens the full-page Documentation editor (Write |
//     Preview), edits save, the document picker switches to a request
//   - the secret value never appears on the docs page
// and screenshots each section in dark and light.
//
//   pnpm exec vite build && pnpm exec tsx test-ui/folder-page-smoke.ts [out-dir]
import { mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { launch } from './launcher';

type VoltWindow = { volt: Record<string, (input: object) => Promise<unknown>> };
type Ws = { id: string; name: string };

const SECRET = 'sk_live_supersecret_123';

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
    await page.waitForTimeout(350);
    await page.screenshot({ path: join(out, `${name}.png`) });
  };

  try {
    const fresh = page.getByText('Get started');
    if (await fresh.count()) await fresh.first().click();
    await page.waitForTimeout(800);
    await page.keyboard.press('Escape');

    const list = await ipc<{ personal: Ws[] }>('workspace:list');
    const ws = list.personal[0]!;
    const folder = await ipc<{ id: string }>('collection:create', { workspaceId: ws.id, parentId: null, name: 'Payments' });
    await ipc('collection:update', {
      id: folder.id,
      description: '# Payments API\n\nCreate invoices and refund them. All amounts are in **cents**.\n\n| Env | Base URL |\n| --- | --- |\n| prod | https://api.example.com |',
      auth: { type: 'bearer', token: '{{apiKey}}' },
      headers: [{ id: 'h1', key: 'X-Client', value: 'volt-docs', enabled: true, description: 'Identifies the caller' }],
      variables: [
        { key: 'baseUrl', value: 'https://api.example.com' },
        { key: 'apiKey', value: '', secret: true, localValue: SECRET },
      ],
    });
    const sub = await ipc<{ id: string }>('collection:create', { workspaceId: ws.id, parentId: folder.id, name: 'Refunds' });
    const create = await ipc<{ id: string }>('apiRequest:create', {
      workspaceId: ws.id,
      collectionId: folder.id,
      name: 'Create invoice',
      method: 'POST',
      url: '{{baseUrl}}/invoices',
      headers: [{ id: 'c1', key: 'Content-Type', value: 'application/json', enabled: true }],
      queryParams: [{ id: 'q1', key: 'expand', value: 'customer', enabled: true, description: 'Inline the customer object' }],
      body: { type: 'raw', language: 'json', content: '{\n  "customer": "cus_42",\n  "amount_due": 1999\n}' },
      auth: { type: 'inherit' },
      description: 'Creates a draft invoice. Returns the new invoice with its `id`.',
      examples: [
        {
          id: 'ex1',
          name: 'Created',
          createdAt: Date.now(),
          request: { method: 'POST', url: '{{baseUrl}}/invoices' },
          response: { ok: true, statusCode: 201, headers: [{ key: 'content-type', value: 'application/json' }], contentType: 'application/json', bodyText: '{"id":"inv_1","amount_due":1999,"status":"draft"}', bodySizeBytes: 50, durationMs: 87 },
        },
      ],
      sortOrder: 0,
    });
    await ipc('apiRequest:create', {
      workspaceId: ws.id,
      collectionId: folder.id,
      name: 'Get invoice',
      method: 'GET',
      url: '{{baseUrl}}/invoices/:id',
      pathVariables: [{ id: 'p1', key: 'id', value: 'inv_1', enabled: true, description: 'Invoice id' }],
      auth: { type: 'inherit' },
      sortOrder: 1,
    });
    await ipc('apiRequest:create', {
      workspaceId: ws.id,
      collectionId: sub.id,
      name: 'Refund invoice',
      method: 'POST',
      url: '{{baseUrl}}/refunds',
      body: { type: 'raw', language: 'json', content: '{"invoice":"inv_1"}' },
      auth: { type: 'inherit' },
      sortOrder: 0,
    });
    await page.reload();
    await page.waitForTimeout(1500);

    for (const scheme of ['dark', 'light'] as const) {
      await page.emulateMedia({ colorScheme: scheme });
      // Sidebar: clicking the folder opens its tab on Overview.
      await page.getByRole('button', { name: /^Payments/ }).first().click();
      const header = page.locator('button[title="Rename"]').filter({ hasText: 'Payments' });
      await header.waitFor({ timeout: 8000 });
      check(`[${scheme}] folder click opens the folder tab`, true);
      const tabs = page.getByRole('tablist', { name: 'Folder sections' });
      await page.getByText('Payments API').first().waitFor({ timeout: 8000 }).catch(() => undefined);
      check(`[${scheme}] overview shows the folder description`, (await page.getByText('Payments API').count()) > 0);
      check(`[${scheme}] docs list the requests`, (await page.getByText('Create invoice').count()) > 1);
      const bodyText = await page.locator('body').innerText();
      check(`[${scheme}] secret value is not on the page`, !bodyText.includes(SECRET));
      await shot(`${scheme}-overview`);
      for (const s of ['Documentation', 'Authorization', 'Headers', 'Variables', 'Mocks']) {
        await tabs.getByRole('tab', { name: new RegExp(`^${s}`) }).click();
        await page.waitForTimeout(300);
        await shot(`${scheme}-${s.toLowerCase()}`);
      }
      await tabs.getByRole('tab', { name: /^Overview/ }).click();
    }

    // Rename from the header.
    await page.locator('button[title="Rename"]').filter({ hasText: 'Payments' }).click();
    const nameInput = page.getByRole('textbox', { name: 'Folder name' });
    await nameInput.fill('Payments v2');
    await nameInput.press('Enter');
    await page.waitForTimeout(600);
    const after = await ipc<Array<{ id: string; name: string }>>('collection:list', { workspaceId: ws.id });
    check('header rename saves', after.find((c) => c.id === folder.id)?.name === 'Payments v2');

    // Variables: dirty → survives switching to a request tab → saves.
    const tabs = page.getByRole('tablist', { name: 'Folder sections' });
    await tabs.getByRole('tab', { name: /^Variables/ }).click();
    const firstValue = page.locator('input[value="https://api.example.com"]').first();
    await firstValue.fill('https://staging.example.com');
    await page.waitForTimeout(200);
    check('edit marks the section dirty', (await tabs.getByLabel('Unsaved changes').count()) === 1);
    await page.getByText("GitHub's Zen").first().click(); // another tab
    await page.waitForTimeout(400);
    await page.getByRole('button', { name: /^Payments v2/ }).first().click();
    await tabs.getByRole('tab', { name: /^Variables/ }).click();
    check('draft survives a tab switch', (await page.locator('input[value="https://staging.example.com"]').count()) === 1);
    await page.getByRole('button', { name: 'Save', exact: true }).click();
    await page.waitForTimeout(600);
    const saved = await ipc<Array<{ id: string; variables: Array<{ key: string; value: string }> }>>('collection:list', { workspaceId: ws.id });
    check(
      'variables save',
      saved.find((c) => c.id === folder.id)?.variables.find((v) => v.key === 'baseUrl')?.value === 'https://staging.example.com',
    );

    // Documentation: Overview "Edit" → full-page editor on the folder → write → preview → save.
    await tabs.getByRole('tab', { name: /^Overview/ }).click();
    await page.getByRole('button', { name: /^Edit/ }).first().click();
    await page.getByRole('tab', { name: 'Write' }).waitFor({ timeout: 8000 });
    check('Edit opens the Documentation section', (await tabs.getByRole('tab', { name: /^Documentation/, selected: true }).count()) === 1);
    const editor = page.locator('.cm-content');
    await editor.click();
    await page.keyboard.press('ControlOrMeta+End');
    await page.keyboard.type('\n\n## Errors\n\nReturns `402` when the card is declined.');
    await page.waitForTimeout(200);
    check('docs edit marks the section dirty', (await tabs.getByLabel('Unsaved changes').count()) === 1);
    await page.getByRole('tab', { name: 'Preview' }).click();
    await page.getByRole('heading', { name: 'Errors' }).waitFor({ timeout: 4000 }).catch(() => undefined);
    check('preview renders the markdown', (await page.getByRole('heading', { name: 'Errors' }).count()) === 1);
    await shot('docs-preview');
    await page.getByRole('button', { name: 'Save', exact: true }).click();
    await page.waitForTimeout(600);
    const docs = await ipc<Array<{ id: string; description?: string }>>('collection:list', { workspaceId: ws.id });
    check('docs save', !!docs.find((c) => c.id === folder.id)?.description?.includes('## Errors'));
    // Picker: switch to a request; Write shows its description.
    await page.getByRole('combobox', { name: 'Document' }).selectOption(create.id);
    await page.getByRole('tab', { name: 'Write' }).click();
    await page.waitForTimeout(400);
    check('picker switches to the request', (await editor.innerText()).includes('Creates a draft invoice'));
    await shot('docs-write');

  } catch (e) {
    console.log('FAIL  unexpected error', e);
    if (out) await page.screenshot({ path: join(out, 'failed.png') });
    failed = true;
  } finally {
    await app.close();
  }
  process.exit(failed ? 1 : 0);
})();
