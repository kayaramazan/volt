// U: non-member D signed in; item link -> Not available
import './f6-lib';
import fs from 'node:fs';
import { start, connect, login, st, dirOf, sleep } from './f6-lib';
(async () => { fs.rmSync(dirOf('U'), { recursive: true, force: true }); await start('U'); const { page, browser } = await connect('U'); await sleep(1500); const s = st(); await login(page, s.D.email, s.pw); await sleep(3500); await browser.close(); process.exit(0); })();
