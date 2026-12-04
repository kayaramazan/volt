// retention per plan (company account of the team ws), via B
import './f4-env';
import fs from 'node:fs';
import { connect, shot, sleep, evalp, dialogText, openPanelFromLine, closeAll, SCRATCH, st } from './f4-lib';
import { setSub } from './f8-lib';
(async () => { const s = st(); const p = (await connect('B')).page; const org = s.team.organizationId;
  await p.evaluate(`[...document.querySelectorAll('*')].filter(x=>x.children.length===0&&/^(Get|Fetch) invoice$/.test(x.textContent.trim())).forEach(x=>x.click())`); await sleep(800);
  for (const [plan, status] of [['FREE', 'ACTIVE'], ['PRO', 'ACTIVE'], ['BUSINESS', 'ACTIVE']] as const) {
    setSub({ org }, { plan, status, seats: 5, paid: plan !== 'FREE' }); await sleep(500);
    await evalp(p, `window.volt['sync:force']({})`); await sleep(2500);
    await openPanelFromLine(p); const t = await dialogText(p); console.log(plan, '->', t.split('\n').filter((l) => /kept|Keep|Upgrade|Manage/.test(l)).join(' | ') || t.slice(-120).replace(/\n/g, ' | ')); await shot(p, `t7-${plan}`); await closeAll(p); await sleep(300);
  }
  process.exit(0); })();
