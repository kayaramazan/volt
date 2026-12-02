import { connect, st, seed, sleep, shot, text, volt, clickText, type Who } from './f3-lib';
const ws = st().ws.id, sd = seed();
(async () => { const who = (process.argv[2] ?? 'A') as Who; const a = await connect(who); const p = a.page;
  if (who === 'A') { await volt(p, 'apiRequest:update', { id: sd.ids[1], url: 'http://127.0.0.1:9477/two?s={{shared_k}}&l={{script_k}}&t={{tok_secret}}' }); await volt(p, 'apiRequest:update', { id: sd.ids[3], url: 'http://127.0.0.1:9477/fail?d={{off_key}}' }); }
  await sleep(1500);
  const send = async (name: string) => { await p.getByText(name, { exact: true }).first().evaluate((e: any) => e.click()); await sleep(900); await clickText(p, /^Send/); await sleep(2500); return text(p); };
  let t = await send('Req Two'); console.log(who, 'Req Two:', t.match(/"url":[^\n]*/g) ?? t.match(/UNRESOLVED[^\n]*\n[^\n]*/g), await shot(p, `g4-${who}-two`));
  t = await send('Req Fail'); console.log(who, 'Req Fail(off_key):', t.match(/"url":[^\n]*/g) ?? t.match(/UNRESOLVED[^\n]*\n[^\n]*/g));
  await a.browser.close(); })();
