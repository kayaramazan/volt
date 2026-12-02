import { connect, text, shot, type Who } from './f2-lib';
(async () => { const { page, browser } = await connect(process.argv[2] as Who); console.log((await text(page)).slice(0, 1200)); console.log(await shot(page, process.argv[3] ?? 'peek')); await browser.close(); })();
