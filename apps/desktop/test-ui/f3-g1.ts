import { connect, st, seed, sleep, shot, text, volt, click, clickText, type Who } from './f3-lib';
const ws = st().ws.id; const sd = seed();
const sendReq = async (p: any, name: string) => { await p.locator('aside, div').getByText(name, { exact: true }).first().evaluate((e: any) => e.click()); await sleep(600); await clickText(p, /^Send/); await sleep(2000); return text(p); };
(async () => { const who = (process.argv[2] ?? 'A') as Who; const a = await connect(who); const p = a.page;
  if (who === 'A') {
    console.log('save', JSON.stringify(await volt(p, 'globals:save', { workspaceId: ws, variables: [{ key: 'shared_k', value: 'v1', enabled: true }, { key: 'tok_secret', value: 'S3CRET', secret: true, enabled: true }, { key: 'off_key', value: 'sharedoff', enabled: false }] })));
    console.log('upd', JSON.stringify(await volt(p, 'apiRequest:update', { id: sd.ids[1], url: 'http://127.0.0.1:9477/two?s={{shared_k}}&l={{script_k}}&d={{off_key}}&t={{tok_secret}}', postResponseScript: "volt.globals.set('script_k','from-script'); volt.globals.set('off_key','localoff');" })).slice(0, 80));
  }
  console.log(who, 'globals:get', JSON.stringify((await volt(p, 'globals:get', { workspaceId: ws })).v));
  await a.browser.close(); })();
