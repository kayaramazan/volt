import './f5-lib';
import { connect, shot, sleep, evalp, text } from './f5-lib';
(async () => { for (const w of ['A','B'] as const) { const { page, browser } = await connect(w); await sleep(1500);
  console.log(w, (await text(page)).slice(0,300).replace(/\n/g,' | ')); console.log(await shot(page, `a1-${w}`)); await browser.close(); } process.exit(0); })();
