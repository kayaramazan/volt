import { connect, st, sleep, shot, text, volt, clickText, click, type Who } from './f3-lib';
const ws = st().ws.id;
(async () => { const who = (process.argv[2] ?? 'A') as Who; const a = await connect(who); const p = a.page;
  if (await p.getByText('Remove from board').count() || await p.locator('.react-flow__pane').count()) await click(p, 'button[title="Request chain board"]');
  await sleep(500); await p.getByText('Req Two', { exact: true }).first().evaluate((e: any) => e.click()); await sleep(900);
  await clickText(p, /^Send/); await sleep(2500); const t = await text(p);
  console.log(who, 'resolved:', t.match(/"url":\s*"[^"]*"/g), '| globals', JSON.stringify((await volt(p, 'globals:get', { workspaceId: ws })).v.localOnly));
  await shot(p, `g2-${who}-sent`); await a.browser.close(); })();
