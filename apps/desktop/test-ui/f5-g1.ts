import './f5-lib';
import { execFileSync } from 'node:child_process';
import { connect, volt, shot, sleep, evalp, btns, clickIn, dialogText, st } from './f5-lib';
import { setSub } from './f8-lib';
const dlgBtns = (p: any) => evalp(p, `[...document.querySelectorAll('[role=dialog] button')].map(b=>(b.getAttribute('aria-label')||b.innerText).trim())`);
const clickD = (p: any, re: string) => evalp(p, `[...document.querySelectorAll('[role=dialog] button')].find(b=>/${re}/.test(b.getAttribute('aria-label')||b.innerText))?.click()`);
(async () => { const org = st().team.organizationId; const plan = process.argv[2];
  setSub({ org }, { plan, status: 'ACTIVE', seats: 5, paid: plan !== 'FREE' });
  const A = await connect('A'); await evalp(A.page, `document.querySelector('[role=dialog] button[aria-label=Close]')?.click()`);
  await volt(A.page, 'sync:force', {}); await sleep(3500);
  console.log(plan, 'btns', (await btns(A.page)).filter((b) => /omment|otif|viewing/.test(b)));
  await shot(A.page, `g1-${plan}-tab`);
  await clickIn(A.page, 'button', '^Comments'); await sleep(1500);
  console.log(plan, 'dialog:', (await dialogText(A.page)).replace(/\n/g, ' | ')); console.log(await dlgBtns(A.page)); await shot(A.page, `g1-${plan}-dialog`);
  if (plan === 'FREE') { await clickD(A.page, '^Delete$'); await sleep(400); await clickD(A.page, '^Delete$'); await sleep(1200); console.log('after delete try:', (await dialogText(A.page)).replace(/\n/g, ' | ')); await shot(A.page, `g1-${plan}-delete`); }
  await A.browser.close(); process.exit(0); })();
