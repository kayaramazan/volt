import './f6b-lib';
import fs from 'node:fs';
import { connect, shot, sleep, dialogText, clickIn, rowMenu, clickMenu, st, volt, evalp, setTheme, switchWs2, openMerge, review, dlgBtns, SCRATCH } from './f6b-lib';
import { setSub } from './f8-lib';
(async () => { const ids = JSON.parse(fs.readFileSync(`${SCRATCH}/f6b-ids.json`, 'utf8')); setSub({ org: st().team.organizationId }, { plan: 'BUSINESS', status: 'ACTIVE', seats: 5, paid: true });
  const { page, browser } = await connect('A'); await page.reload(); await sleep(4000); await switchWs2(page, 'Beta WS'); await sleep(2000);
  await volt(page, 'apiRequest:update', { id: ids.fr1, description: 'dark conflict fork' }); await volt(page, 'sync:force', { workspaceId: ids.wsB });
  const sr: any[] = (await volt(page, 'apiRequest:list', { workspaceId: ids.wsA })).v; await volt(page, 'apiRequest:update', { id: sr.find((r) => r.name === 'Get invoice').id, description: 'dark conflict source' }); await volt(page, 'sync:force', { workspaceId: ids.wsA }); await sleep(2500);
  await setTheme(page, 'dark'); await switchWs2(page, 'Beta WS'); await sleep(2000);
  await openMerge(page); await review(page); await clickIn(page, '[role=dialog] button', '^Get invoice'); await sleep(1500); console.log(await shot(page, 'f6b-18-dark-merge'));
  const order: string[] = []; for (let i = 0; i < 14; i++) { await page.keyboard.press('Tab'); order.push(await evalp(page, `(document.activeElement.innerText||document.activeElement.getAttribute('aria-label')||document.activeElement.type||document.activeElement.tagName).replace(/\\n/g,' ').slice(0,25)`)); }
  console.log('TAB', order.join(' > ')); console.log('inDialog', await evalp(page, `!!document.activeElement.closest('[role=dialog]')`));
  await page.keyboard.press('Space'); await sleep(300); await page.keyboard.press('Escape'); await sleep(500); console.log('closed', !(await evalp(page, `!!document.querySelector('[role=dialog]')`)));
  await page.setViewportSize({ width: 640, height: 800 }); await sleep(500); await openMerge(page); await review(page); await clickIn(page, '[role=dialog] button', '^Get invoice'); await sleep(1200); console.log(await shot(page, 'f6b-18-narrow-merge'));
  console.log('hscroll', await evalp(page, `(()=>{const d=document.querySelector('[role=dialog]'); return document.documentElement.scrollWidth>innerWidth || d.scrollWidth>d.clientWidth})()`));
  await page.keyboard.press('Escape'); await page.setViewportSize({ width: 1400, height: 900 }); await sleep(500);
  // F4 history
  await rowMenu(page, 'Payments'); await clickMenu(page, 'Change history'); await sleep(2500);
  await evalp(page, `document.querySelector('[role=dialog] li > button')?.click()`); await sleep(2000); console.log('HIST', (await dialogText(page)).slice(0, 500)); console.log(await shot(page, 'f6b-18-dark-history'));
  await setTheme(page, 'light');
  await browser.close(); process.exit(0); })();
