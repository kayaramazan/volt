import './f6b-env';
import './f6-lib';
export * from './f6-lib';
import { sleep, evalp, dialogText, clickIn, rowMenu, clickMenu } from './f6-lib';
export async function openMerge(page: any, label = 'Payments') { await page.keyboard.press('Escape'); await sleep(300); await rowMenu(page, label); await clickMenu(page, 'Merge'); await sleep(2500); }
export const review = async (page: any) => { await clickIn(page, '[role=dialog] button', 'Review changes'); await sleep(3500); };
export const dlgBtns = (page: any) => evalp<string[]>(page, `[...document.querySelectorAll('[role=dialog] button')].map(b=>b.innerText.trim().replace(/\\n/g,' ').slice(0,40)+(b.disabled?'(disabled)':''))`);
