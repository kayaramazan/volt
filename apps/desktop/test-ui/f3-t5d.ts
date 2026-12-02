import { connect, sleep, shot, text } from './f3-lib';
(async () => { const b = await connect('B'); const p = b.page; console.log((await text(p)).slice(0, 700)); console.log(await shot(p, 't5-after-restore-state')); console.log('strips', await p.locator('[role=status]').allInnerTexts()); await b.browser.close(); })();
