import './f4-env';
import { connect, shot, sleep, evalp, dialogText, clickLeaf, openPanelFromLine, closeAll, clickIn } from './f4-lib';
(async () => { const p = (await connect('B')).page;
  await clickLeaf(p, 'Paging test'); await sleep(800); await openPanelFromLine(p);
  const n = () => evalp<number>(p, `document.querySelectorAll('[role=dialog] li > button').length`);
  console.log('first page rows', await n(), 'load more present', await evalp(p, `!![...document.querySelectorAll('[role=dialog] button')].find(b=>b.innerText==='Load more')`)); await shot(p, 't6-page1');
  const req = await evalp(p, `window.performance.now()`);
  for (let i = 1; i <= 12; i++) { const ok = await clickIn(p, '[role=dialog] button', '^Load more$'); if (!ok) { console.log('no Load more at click', i); break; } await sleep(900); console.log('after click', i, 'rows', await n()); }
  const t = await dialogText(p); console.log('tail:', t.split('\n').slice(-4).join(' | ')); 
  await evalp(p, `document.querySelector('[role=dialog] .overflow-y-auto').scrollTop=1e9`); await sleep(300); await shot(p, 't6-end');
  console.log('keep longer button?', /Keep history longer/.test(t));
  await closeAll(p); process.exit(0); })();
