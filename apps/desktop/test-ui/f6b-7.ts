import './f6b-env';
import './f6-lib';
import { connect, shot, sleep, evalp, dialogText, clickIn, volt, SCRATCH } from './f6-lib';
import fs from 'node:fs';
(async () => { const { page, browser } = await connect('A'); const ids = JSON.parse(fs.readFileSync(`${SCRATCH}/f6b-ids.json`, 'utf8'));
  const pick = async (i: number) => { await evalp(page, `document.querySelectorAll('[role=dialog] input[type=radio]')[${i}].click()`); await sleep(400); };
  await pick(1); console.log('after pick', (await dialogText(page)).match(/Conflict \(.*?\)|Choose.*|Resolved.*/g));
  console.log('btns', await evalp(page, `[...document.querySelectorAll('[role=dialog] button')].map(b=>b.innerText.trim().slice(0,30)+(b.disabled?'(disabled)':''))`));
  console.log(await shot(page, 'f6b-7-picked'));
  await clickIn(page, '[role=dialog] button', '^Merge$'); await sleep(5000);
  console.log('RESULT', await dialogText(page)); console.log(await shot(page, 'f6b-7-merged'));
  await page.keyboard.press('Escape'); await sleep(500);
  for (const [n, id] of [['fork r1', ids.fr1]] as const) { const r: any = (await volt(page, 'apiRequest:get', { id })).v; console.log(n, r.url, r.description, JSON.stringify(r.headers)); }
  const fr: any[] = (await volt(page, 'apiRequest:list', { workspaceId: ids.wsB })).v; console.log('fork reqs', fr.map((r) => r.name));
  const sr: any[] = (await volt(page, 'apiRequest:list', { workspaceId: ids.wsA })).v; console.log('src reqs', sr.map((r) => r.name));
  await browser.close(); process.exit(0); })();
