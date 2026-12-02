import { connect, st, sleep, shot, text, volt, clickText, click, setTheme } from './f3-lib';
const ws = st().ws.id;
(async () => { const c = await connect('C'); const p = c.page;
  if (!/Acme WS/.test(await p.locator('header').first().innerText().catch(() => ''))) { await p.locator('button').filter({ hasText: /Empty WS/ }).first().evaluate((e: any) => e.click()); await sleep(500); await p.getByText('Acme WS', { exact: false }).last().evaluate((e: any) => e.click()); await sleep(1500); }
  if (await p.locator('.react-flow__pane').count()) await click(p, 'button[title="Request chain board"]');
  await p.getByText('Req One', { exact: true }).first().evaluate((e: any) => e.click()); await sleep(800); await clickText(p, /^Send/); await sleep(2500);
  const g = (await volt(p, 'globals:get', { workspaceId: ws })).v; console.log('C view:', JSON.stringify(g));
  const vs = g.variables; const edited = vs.map((x: any) => x.key === 'shared_k' ? { ...x, value: 'HACK' } : x);
  console.log('viewer shared edit:', JSON.stringify(await volt(p, 'globals:save', { workspaceId: ws, variables: edited })).slice(0, 200));
  console.log('after attempt shared_k:', (await volt(p, 'globals:get', { workspaceId: ws })).v.variables.find((x: any) => x.key === 'shared_k').value);
  console.log('viewer set own secret:', JSON.stringify(await volt(p, 'globals:save', { workspaceId: ws, variables: vs.map((x: any) => x.key === 'tok_secret' ? { ...x, localValue: 'C-SECRET' } : x) })).slice(0, 120), (await volt(p, 'globals:get', { workspaceId: ws })).v.variables.find((x: any) => x.key === 'tok_secret').localValue);
  await click(p, 'button[title="Globals (set by scripts)"]'); await sleep(800); const d = p.locator('[role=dialog]').first(); console.log('C modal:', (await d.innerText()).replace(/\n+/g, ' | ').slice(0, 300), '| inputs', JSON.stringify(await d.locator('input').evaluateAll((is: any[]) => is.map((i) => `${i.placeholder}|${i.readOnly ? 'RO' : ''}${i.disabled ? 'DIS' : ''}`)))); await shot(p, 'g8-C-viewer-globals-light'); await p.keyboard.press('Escape'); await sleep(300);
  await setTheme(p, 'dark'); await click(p, 'button[title="Globals (set by scripts)"]'); await sleep(800); await shot(p, 'g8-C-viewer-globals-dark'); await p.keyboard.press('Escape');
  await c.browser.close(); })();
