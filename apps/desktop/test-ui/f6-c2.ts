// open a volt://item link on a running instance and watch for toast/dialog/tab for ~6s. args: <who> <url> <tag>
import './f6-lib';
import { spawn } from 'node:child_process';
import path from 'node:path';
import { connect, shot, sleep, evalp, text } from './f6-lib';
(async () => { const [who, url, tag] = process.argv.slice(2) as any;
  const { page, browser } = await connect(who);
  await evalp(page, `[...document.querySelectorAll('[role=tab] button')].forEach(b=>b.click())`); await sleep(500);
  const c = spawn(path.resolve(__dirname, '..', 'node_modules', '.bin', 'electron'), ['.', url], { cwd: path.resolve(__dirname, '..'), env: { ...process.env, VOLT_USER_DATA_DIR: `${process.env.F2_SCRATCH}/ud-${who}`, VOLT_MCP_PORT: '0' }, stdio: 'ignore', detached: true }); c.unref();
  const seen = new Set<string>();
  for (let i = 0; i < 20; i++) { await sleep(300); const s = await evalp<string>(page, `[...document.querySelectorAll('[role=status],[aria-live],[data-sonner-toast],[role=dialog]')].map(e=>e.innerText).filter(Boolean).join(' / ')`); if (s && !seen.has(s)) { seen.add(s); console.log(i, 'UI:', s.slice(0, 200)); await shot(page, `c2-${tag}-${i}`); } }
  console.log('tabs:', await evalp(page, `[...document.querySelectorAll('[role=tab]')].map(t=>t.innerText)`), 'sent:', /\b200\b/.test(await evalp(page, `document.body.innerText`)));
  console.log(await shot(page, `c2-${tag}`)); await browser.close(); process.exit(0); })();
