// tsx test-ui/f5-start.ts A B C [--fresh]: launch apps against the plain backend (F3_DIRECT) and sign in
import './f4-env';
process.env.F3_DIRECT = '1';
import fs from 'node:fs';
import { start, connect, login, st, dirOf, sleep, text, type Who } from './f4-lib';
(async () => { const fresh = process.argv.includes('--fresh'); const s = st();
  for (const w of process.argv.slice(2).filter((a) => !a.startsWith('--')) as Who[]) {
    if (fresh) fs.rmSync(dirOf(w), { recursive: true, force: true });
    await start(w); const { page, browser } = await connect(w); await sleep(1500);
    await login(page, s[w].email, s.pw); await sleep(3500); console.log(w, (await text(page)).slice(0, 200).replace(/\n/g, ' | ')); await browser.close(); }
  process.exit(0); })();
