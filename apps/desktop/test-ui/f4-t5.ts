import './f4-env';
import { connect, shot, sleep, evalp, rows, closeAll } from './f4-lib';
const press = `(el)=>{const o={bubbles:true,cancelable:true,button:0,pointerId:1,pointerType:'mouse',isPrimary:true}; el.dispatchEvent(new PointerEvent('pointerdown',o)); el.dispatchEvent(new MouseEvent('mousedown',o)); el.dispatchEvent(new PointerEvent('pointerup',o)); el.dispatchEvent(new MouseEvent('mouseup',o)); el.dispatchEvent(new MouseEvent('click',o));}`;
(async () => { const who = (process.argv[2] ?? 'B') as 'A' | 'B' | 'C'; const tag = process.argv[3] ?? 't5'; const p = (await connect(who)).page;
  await p.evaluate(`(${press})(document.querySelectorAll('button[aria-label="More actions"]')[0])`); await sleep(500);
  await p.evaluate(`(()=>{const m=[...document.querySelectorAll('[role=menuitem]')].find(x=>/Change history/.test(x.innerText)); m&&m.click()})()`); await sleep(1500);
  const rs = await rows(p); console.log(rs.join('\n')); await shot(p, `${tag}-list`);
  for (let i = 0; i < rs.length; i++) {
    await p.evaluate((n) => (document.querySelectorAll('[role=dialog] li > button')[n] as HTMLElement).click(), i); await sleep(1100);
    const d = await evalp<string>(p, `document.querySelector('[role=dialog] li:nth-child(${i + 1}) [role=region]')?.innerText ?? ''`);
    console.log(`--- ${i}: ${rs[i]}\n` + d.replace(/\n+/g, ' | ').slice(0, 500)); await shot(p, `${tag}-row${i}`);
  }
  await closeAll(p); process.exit(0); })();
