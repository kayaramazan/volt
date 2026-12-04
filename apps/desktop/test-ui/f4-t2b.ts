import './f4-env';
import { connect, shot, sleep, closeAll, evalp, dialogText } from './f4-lib';
const press = `(el)=>{const o={bubbles:true,cancelable:true,button:0,pointerId:1,pointerType:'mouse',isPrimary:true}; el.dispatchEvent(new PointerEvent('pointerdown',o)); el.dispatchEvent(new MouseEvent('mousedown',o)); el.dispatchEvent(new PointerEvent('pointerup',o)); el.dispatchEvent(new MouseEvent('mouseup',o)); el.dispatchEvent(new MouseEvent('click',o));}`;
(async () => {
  const p = (await connect('B')).page;
  for (const idx of [0, 1]) {
    await p.evaluate(`(${press})(document.querySelectorAll('button[aria-label="More actions"]')[${idx}])`); await sleep(500);
    console.log(idx, 'menu:', await evalp(p, `[...document.querySelectorAll('[role=menuitem]')].map(x=>x.innerText)`)); await shot(p, `t2-menu-${idx}`);
    await p.evaluate(`(()=>{const m=[...document.querySelectorAll('[role=menuitem]')].find(x=>/Change history/.test(x.innerText)); m&&m.click()})()`); await sleep(1200);
    console.log(idx, 'panel:', (await dialogText(p)).replace(/\n+/g, ' | ').slice(0, 200)); await shot(p, `t2-menu-${idx}-panel`); await closeAll(p); await sleep(300);
  }
  process.exit(0); })();
