import './f6-lib';
import { connect, evalp } from './f6-lib';
(async () => { const { page, browser } = await connect('A'); console.log((await evalp<string[]>(page, `Object.keys(window.volt)`)).filter((k) => /env|local|secret|var/i.test(k)).join(' ')); await browser.close(); process.exit(0); })();
