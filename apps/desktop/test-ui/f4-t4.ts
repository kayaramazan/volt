import './f4-env';
import { connect, shot, sleep, evalp, dialogText, rows, openPanelFromLine, closeAll, clickIn } from './f4-lib';
(async () => { const who = (process.argv[2] ?? 'B') as 'A' | 'B' | 'C'; const tag = process.argv[3] ?? 't4'; const p = (await connect(who)).page;
  await openPanelFromLine(p); const rs = await rows(p); console.log(rs.join('\n')); await shot(p, `${tag}-list`);
  for (let i = 0; i < rs.length; i++) {
    await p.evaluate((n) => (document.querySelectorAll('[role=dialog] li > button')[n] as HTMLElement).click(), i); await sleep(1100);
    const d = await evalp<string>(p, `document.querySelector('[role=dialog] li:nth-child(${i + 1}) [role=region]')?.innerText ?? ''`);
    console.log(`--- ${i}: ${rs[i]}\n` + d.replace(/\n+/g, ' | ').slice(0, 700)); await shot(p, `${tag}-row${i}`);
  }
  await closeAll(p); process.exit(0); })();
