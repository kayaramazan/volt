import './f5-lib';
export * from './f5-lib';
import { evalp, sleep } from './f5-lib';
/** open the "More actions" menu of the sidebar row whose leaf text equals label; returns menu item labels */
export async function rowMenu(page: any, label: string) {
  await evalp(page, `(()=>{const el=[...document.querySelectorAll('*')].find(x=>x.children.length===0&&x.textContent.trim()===${JSON.stringify(label)}); let row=el; for(let i=0;i<6&&row;i++){ const b=row.querySelector&&row.querySelector('button[aria-label="More actions"]'); if(b){ b.dispatchEvent(new PointerEvent('pointerdown',{bubbles:true,button:0,pointerId:1,pointerType:'mouse',isPrimary:true})); b.click(); return;} row=row.parentElement;} })()`);
  await sleep(500);
  return evalp<string[]>(page, `[...document.querySelectorAll('[role=menuitem], [role=menu] button, [data-radix-popper-content-wrapper] button')].map(e=>e.innerText.trim()).filter(Boolean)`);
}
export const clickMenu = (page: any, re: string) => evalp(page, `(()=>{const b=[...document.querySelectorAll('[role=menuitem], [role=menu] button, [data-radix-popper-content-wrapper] button')].find(x=>new RegExp(${JSON.stringify(re)}).test(x.innerText)); if(!b) return false; b.click(); return true})()`);
