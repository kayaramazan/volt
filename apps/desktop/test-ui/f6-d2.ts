import './f6-lib';
import { connect, sleep, evalp } from './f6-lib';
(async () => { const { page, browser } = await connect('A'); await page.reload(); await sleep(5000); console.log(process.argv[2], 'bell:', await evalp(page, `document.querySelectorAll('header svg.lucide-bell').length`)); await browser.close(); process.exit(0); })();
