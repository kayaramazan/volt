import { connect, text, shot, type Who } from './f3-lib';
(async () => { const w = (process.argv[2] ?? 'A') as Who; const { page, browser } = await connect(w); console.log((await text(page)).slice(0, 600)); console.log(await shot(page, `peek-${w}`)); await browser.close(); })();
