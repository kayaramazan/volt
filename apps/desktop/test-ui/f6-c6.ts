// C: fresh, signed out; send item link; then sign in as C and watch it continue
import './f6-lib';
import { spawn } from 'node:child_process';
import path from 'node:path';
import fs from 'node:fs';
import { start, connect, login, st, dirOf, sleep, text, shot, evalp } from './f6-lib';
(async () => { const [url] = process.argv.slice(2); fs.rmSync(dirOf('C'), { recursive: true, force: true }); await start('C'); const { page, browser } = await connect('C'); await sleep(2000);
  const c = spawn(path.resolve(__dirname, '..', 'node_modules', '.bin', 'electron'), ['.', url], { cwd: path.resolve(__dirname, '..'), env: { ...process.env, VOLT_USER_DATA_DIR: dirOf('C'), VOLT_MCP_PORT: '0' }, stdio: 'ignore', detached: true }); c.unref(); await sleep(2000);
  console.log('SIGNED-OUT:', (await text(page)).slice(0, 200).replace(/\n/g, ' | ')); console.log(await shot(page, 'c6-C-signedout'));
  const s = st(); await login(page, s.C.email, s.pw); await sleep(1000);
  for (let i = 0; i < 8; i++) { await sleep(700); const h = await evalp<string>(page, `[...document.querySelectorAll('body > *')].map(e=>(e.innerText||'').slice(0,100).replace(/\\n/g,' ')).join(' || ')`); if (i % 3 === 0) console.log(i, h.slice(0, 250)); }
  console.log('tabs', await evalp(page, `[...document.querySelectorAll('[role=tab]')].map(t=>t.innerText.split('\\n')[0])`)); console.log(await shot(page, 'c6-C-after-login')); await browser.close(); process.exit(0); })();
