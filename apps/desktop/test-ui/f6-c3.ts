import './f6-lib';
import { connect, shot, sleep, evalp, text } from './f6-lib';
(async () => { const { page, browser } = await connect(process.argv[2] as any); await sleep(1000);
  console.log((await text(page)).slice(0, 500).replace(/\n/g, ' | ')); console.log('toast:', await evalp(page, `[...document.querySelectorAll('[role=status],[aria-live],li[data-sonner-toast]')].map(e=>e.innerText).filter(Boolean).join('|')`)); console.log(await shot(page, process.argv[3] ?? 'c3')); await browser.close(); process.exit(0); })();
