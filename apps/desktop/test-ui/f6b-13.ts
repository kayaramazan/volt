import './f6b-lib';
import fs from 'node:fs';
import { connect, sleep, dialogText, clickIn, volt, SCRATCH, dlgBtns, shot, text } from './f6b-lib';
(async () => { const ids = JSON.parse(fs.readFileSync(`${SCRATCH}/f6b-ids.json`, 'utf8'));
  const { page: p, browser } = await connect('B');
  for (const w of [ids.wsA, ids.wsB]) { console.log(w.slice(0,4), JSON.stringify((await volt(p, 'sync:force', { workspaceId: w })).v).slice(0,200)); }
  await sleep(2000);
  for (const w of [ids.wsA, ids.wsB]) { const rs: any[] = (await volt(p, 'apiRequest:list', { workspaceId: w })).v; console.log(w.slice(0,4), rs.map((r) => r.name + ':' + r.dirty)); const cs: any[] = (await volt(p, 'collection:list', { workspaceId: w })).v; console.log(cs.map((c) => c.name + ':' + c.dirty)); }
  await clickIn(p, '[role=dialog] button', '^Merge$'); await sleep(800); await clickIn(p, '[role=dialog] button', '^Merge$'); await sleep(4000);
  console.log('AFTER', (await dialogText(p)).slice(-250)); console.log(await shot(p, 'f6b-13-retry'));
  await browser.close(); process.exit(0); })();
