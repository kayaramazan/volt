// like c2 but takes screenshots at 400ms intervals regardless of text; prints toast container html
import './f6-lib';
import { spawn } from 'node:child_process';
import path from 'node:path';
import { connect, shot, sleep, evalp } from './f6-lib';
(async () => { const [who, url, tag] = process.argv.slice(2) as any; const { page, browser } = await connect(who);
  const c = spawn(path.resolve(__dirname, '..', 'node_modules', '.bin', 'electron'), ['.', url], { cwd: path.resolve(__dirname, '..'), env: { ...process.env, VOLT_USER_DATA_DIR: `${process.env.F2_SCRATCH}/ud-${who}`, VOLT_MCP_PORT: '0' }, stdio: 'ignore', detached: true }); c.unref();
  for (let i = 0; i < 6; i++) { await sleep(500); const h = await evalp<string>(page, `[...document.querySelectorAll('body > *')].map(e=>e.tagName+'.'+(e.className||'')+':'+(e.innerText||'').slice(0,80).replace(/\\n/g,' ')).join(' || ')`); console.log(i, h.slice(0, 400)); if (i === 1) console.log(await shot(page, `c4-${tag}`)); }
  await browser.close(); process.exit(0); })();
