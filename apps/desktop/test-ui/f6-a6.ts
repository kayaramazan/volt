// B bypasses the UI: IPC edit inside locked folder -> push refused -> conflict, server row applied, local work recoverable
import './f6-lib';
import { connect, shot, sleep, evalp, volt, seed, text, dialogText } from './f6-lib';
(async () => { const { page, browser } = await connect('B'); const s: any = JSON.parse(require('node:fs').readFileSync(`${process.env.F2_SCRATCH}/seed.json`,'utf8'));
  console.log(JSON.stringify(await volt(page, 'apiRequest:update', { id: s.r1, name: 'B sneaky rename' })).slice(0, 200));
  console.log(JSON.stringify(await volt(page, 'sync:force', { workspaceId: s.ws })).slice(0, 200)); await sleep(4000);
  const t = await text(page); console.log(t.slice(0, 400).replace(/\n/g, ' | '));
  console.log('name now', JSON.stringify((await volt(page, 'apiRequest:get', { id: s.r1 })).v?.name));
  console.log(await shot(page, 'a6-B-after-edit'));
  const c = await volt(page, 'sync:conflicts', { workspaceId: s.ws }); console.log('conflicts', JSON.stringify(c).slice(0, 500));
  await browser.close(); process.exit(0); })();
