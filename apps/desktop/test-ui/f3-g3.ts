import { connect, st, seed, sleep, shot, text, volt, clickText, click, type Who } from './f3-lib';
const ws = st().ws.id, sd = seed();
(async () => { const who = (process.argv[2] ?? 'A') as Who; const a = await connect(who); const p = a.page;
  if (who === 'A') { await volt(p, 'apiRequest:update', { id: sd.ids[0], postResponseScript: "volt.globals.set('script_k','from-script'); volt.globals.set('off_key','localoff');" }); }
  if (who === 'B' || who === 'C') { await sleep(500); }
  const send = async (name: string) => { await p.getByText(name, { exact: true }).first().evaluate((e: any) => e.click()); await sleep(900); await clickText(p, /^Send/); await sleep(2500); return text(p); };
  if (who === 'A') { await send('Req One'); console.log('A localOnly after script', JSON.stringify((await volt(p, 'globals:get', { workspaceId: ws })).v.localOnly)); }
  const t = await send('Req Two'); console.log(who, 'resolved url:', t.match(/\/two\?[^\s"]*/g)?.slice(0, 3), t.match(/UNRESOLVED[^\n]*\n[^\n]*/g));
  await shot(p, `g3-${who}`); await a.browser.close(); })();
