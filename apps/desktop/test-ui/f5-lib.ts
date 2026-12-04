import './f4-env';
process.env.F3_DIRECT = '1';
export * from './f4-lib';
import { evalp, sleep, connect, shot, clickIn } from './f4-lib';
export const openReq = async (p: any) => { await evalp(p, `[...document.querySelectorAll('*')].filter(x=>x.children.length===0&&/^Get invoice$/.test(x.textContent.trim())).forEach(x=>x.click())`); await sleep(900); };
export const btns = (p: any) => evalp<string[]>(p, `[...document.querySelectorAll('button')].map(b=>(b.getAttribute('aria-label')||b.title||b.innerText).replace(/\\n/g,' ').trim()).filter(x=>x)`);
