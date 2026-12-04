import './f5-lib';
import { connect, openReq, btns, shot, sleep, evalp } from './f5-lib';
(async () => { for (const w of ['A', 'B', 'C'] as const) { const { page, browser } = await connect(w); await openReq(page); console.log(w, (await btns(page)).filter((b) => /comment|notif|bell|viewing|Collab/i.test(b))); console.log(await shot(page, `a1-${w}`)); await browser.close(); } process.exit(0); })();
