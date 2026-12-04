import './f4-env';
import { connect, shot, sleep, closeAll, evalp, dialogText } from './f4-lib';
const press = `(el)=>{const o={bubbles:true,cancelable:true,button:0,pointerId:1,pointerType:'mouse',isPrimary:true}; el.dispatchEvent(new PointerEvent('pointerdown',o)); el.dispatchEvent(new MouseEvent('mousedown',o)); el.dispatchEvent(new PointerEvent('pointerup',o)); el.dispatchEvent(new MouseEvent('mouseup',o)); el.dispatchEvent(new MouseEvent('click',o));}`;
(async () => {
  for (const who of ['B', 'A'] as const) { const p = (await connect(who)).page;
    for (const item of ['Auth & headers', 'Documentation']) {
      await p.evaluate(`(${press})(document.querySelectorAll('button[aria-label="More actions"]')[0])`); await sleep(500);
      await p.evaluate(`(()=>{const m=[...document.querySelectorAll('[role=menuitem]')].find(x=>x.innerText.startsWith(${JSON.stringify(item)})); m&&m.click()})()`); await sleep(900);
      console.log(who, item, '->', (await dialogText(p)).replace(/\n+/g, ' | ').slice(0, 160)); await shot(p, `t3-${who}-folder-${item.slice(0, 4)}`);
      const hb = await evalp(p, `(()=>{const b=[...document.querySelectorAll('[role=dialog] button')].find(x=>/Last edited by/.test(x.innerText)); if(b) b.click(); return !!b})()`); await sleep(1000);
      if (hb) { console.log('  line->panel:', (await dialogText(p)).replace(/\n+/g, ' | ').slice(0, 100)); }
      await closeAll(p); await sleep(300); }
  }
  process.exit(0); })();
