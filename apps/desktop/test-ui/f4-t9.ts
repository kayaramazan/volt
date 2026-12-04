import './f4-env';
import fs from 'node:fs';
import { connect, shot, sleep, evalp, dialogText, openPanelFromLine, closeAll, flag, clickIn, volt } from './f4-lib';
import { sql } from './f8-lib';
(async () => { const p = (await connect('B')).page; const seedP = JSON.parse(fs.readFileSync(`${process.env.F2_SCRATCH}/seed-page.json`, 'utf8'));
  const sel = async (re: string) => { await p.evaluate((r) => [...document.querySelectorAll('*')].filter((x) => x.children.length === 0 && new RegExp(r).test(x.textContent!.trim())).forEach((x) => (x as HTMLElement).click()), re); await sleep(700); };
  const T = async () => (await dialogText(p)).replace(/\n+/g, ' | ');
  await sel('^Fetch invoice$');
  // loading
  flag('B', 'slow', true); await openPanelFromLine(p).catch(() => {}); await sleep(-1000 + 1000);
  console.log('LOADING:', await T()); await shot(p, 't9-loading'); await sleep(3500); console.log(' then:', (await T()).slice(0, 80)); await closeAll(p); flag('B', 'slow', false);
  // error
  flag('B', 'h500', true); await openPanelFromLine(p); console.log('ERROR:', await T()); await shot(p, 't9-error');
  flag('B', 'h500', false); await clickIn(p, '[role=dialog] button', 'Try again'); await sleep(1500); console.log(' after Try again:', (await T()).slice(0, 80)); await closeAll(p);
  // old server
  flag('B', 'h404', true); await openPanelFromLine(p); console.log('OLD SERVER:', await T()); await shot(p, 't9-oldserver'); await closeAll(p); flag('B', 'h404', false);
  // offline
  flag('B', 'off', true); await sleep(200); await openPanelFromLine(p); console.log('OFFLINE (503 on open):', await T()); await shot(p, 't9-offline'); await closeAll(p);
  flag('B', 'off', false); await sleep(500);
  // entries loaded then offline: expand a row then go offline, check restore gate
  await openPanelFromLine(p); await sleep(800); await p.evaluate(`document.querySelectorAll('[role=dialog] li > button')[3].click()`); await sleep(1000);
  await evalp(p, `window.volt['sync:force']({})`); flag('B', 'off', true); await evalp(p, `window.volt['sync:force']({})`); await sleep(3500);
  console.log('pill', await evalp(p, `document.body.innerText.match(/Offline|Synced|Syncing|Sync error/)?.[0]`)); console.log('LOADED THEN OFFLINE row3:', (await T()).slice(-300)); await shot(p, 't9-loaded-offline');
  flag('B', 'off', false); await closeAll(p);
  // empty
  sql(`delete from change_log where row_id='${seedP.req}'`); await sel('^Paging test$'); await sleep(500);
  await openPanelFromLine(p); console.log('EMPTY:', await T()); await shot(p, 't9-empty'); await closeAll(p);
  process.exit(0); })();
