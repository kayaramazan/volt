import { connect, sleep, shot, text, click, setTheme, openChain, switchWs } from './f3-lib';
const W = /[^\n]*(typed|shared with|teammates|credential|in plain)[^\n]*/gi;
(async () => { const who = (process.argv[2] ?? 'A') as any; const a = await connect(who); const p = a.page; await openChain(p); await sleep(500);
  const sel = async () => { if (!(await p.getByText('Remove from board').count())) { await p.locator('.react-flow__node').first().evaluate((e: any) => e.click()); await sleep(600); } await p.getByText(/^Headers/).first().evaluate((e: any) => e.click()); await sleep(400); };
  await sel(); if (await p.getByText('Reset', { exact: true }).count()) { await p.getByText('Reset', { exact: true }).first().evaluate((e: any) => e.click()); await sleep(400); }
  await p.locator('input[placeholder="Header"]').first().fill('Authorization'); await sleep(200);
  await p.locator('input[placeholder="Value"]').first().fill('Bearer abc123'); await sleep(900);
  console.log(who, 'warn typed:', (await text(p)).match(W)); await shot(p, `cred-${who}-typed-light`);
  await p.locator('input[placeholder="Value"]').first().fill('{{token}}'); await sleep(700); console.log('warn variable:', (await text(p)).match(W));
  await p.locator('input[placeholder="Value"]').first().fill('Bearer abc123'); await sleep(700);
  await setTheme(p, 'dark'); await openChain(p); await sel(); await shot(p, `cred-${who}-typed-dark`); console.log('dark warn:', (await text(p)).match(W));
  await p.getByText('Reset', { exact: true }).first().evaluate((e: any) => e.click()).catch(() => {}); await sleep(300);
  await a.browser.close(); })();
