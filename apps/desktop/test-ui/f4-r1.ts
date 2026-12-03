// restore failure modes on B: mode = drop | r409 | r409s | r402 | r403 | r422 | r500
import './f4-env';
import { connect, shot, sleep, evalp, dialogText, openPanelFromLine, closeAll, flag, clickIn, volt } from './f4-lib';
(async () => { const mode = process.argv[2]; const p = (await connect('B')).page; const T = async () => (await dialogText(p)).replace(/\n+/g, ' | ');
  await p.evaluate(() => [...document.querySelectorAll('*')].filter((x) => x.children.length === 0 && /^Fetch invoice$/.test(x.textContent!.trim())).forEach((x) => (x as HTMLElement).click())); await sleep(700);
  await openPanelFromLine(p); await sleep(600); await p.evaluate(`document.querySelectorAll('[role=dialog] li > button')[6].click()`); await sleep(1000);
  flag('B', mode, true);
  await clickIn(p, '[role=dialog] button', 'Restore this version'); await sleep(500);
  console.log('confirm:', (await T()).split('Changes in this version').pop()?.slice(-260)); console.log('focus', await evalp(p, `document.activeElement.innerText`)); await shot(p, `r1-${mode}-confirm`);
  await clickIn(p, '[role=dialog] button', '^Restore$'); await sleep(2500);
  console.log(mode, '->', (await evalp<string>(p, `document.querySelector('[role=alert]')?.innerText ?? 'NO ALERT'`)).replace(/\n+/g, ' | ')); await shot(p, `r1-${mode}-result`);
  console.log('toasts', await evalp(p, `[...document.querySelectorAll('[role=status]')].map(x=>x.innerText).join('||')`));
  flag('B', mode, false); await closeAll(p); process.exit(0); })();
