import { start, connect, sleep, volt, text, shot, SCRATCH, logSince } from './f3-lib';
import fs from 'node:fs';
(async () => { const u = JSON.parse(fs.readFileSync(`${SCRATCH}/u.json`, 'utf8')); const pass = process.argv[2] ?? '1';
  if (process.argv[3] !== 'nostart') await start('U', { NODE_OPTIONS: `--require ${__dirname}/f3-ipc-hook.js`, F3_IPC_LOG: `${SCRATCH}/ipc-U.log` }); await sleep(5000); const { page, browser } = await connect('U');
  for (const [n, ws] of [['ws1', u.ws1], ['ws2', u.ws2], ['ghost', u.ghost]] as const) { const l = (await volt(page, 'chain:list', { workspaceId: ws })).v; console.log(n, JSON.stringify(l.map((x: any) => `${x.name}(${x.nodeCount})`))); }
  const ls = await page.evaluate(() => localStorage.getItem('volt:chain-boards')); console.log('legacy key unchanged:', ls === u.payload, 'marker', await page.evaluate(() => localStorage.getItem('volt:chain-import.v1')));
  console.log('active chain key', await page.evaluate(() => localStorage.getItem('volt:chain-active')));
  for (const ws of [u.ws1, u.ws2]) console.log('globals', ws.slice(0, 6), JSON.stringify((await volt(page, 'globals:get', { workspaceId: ws })).v));
  const dirty = (await import('node:child_process')).execFileSync('sqlite3', [`${SCRATCH}/ud-U/volt.db`, 'select count(*), sum(dirty) from chain_boards; select count(*) from workspace_globals;'], { encoding: 'utf8' }); console.log('db chain_boards count/dirty, workspace_globals rows:', dirty.trim().replace(/\n/g, ' ; '));
  console.log('ipc import calls', JSON.stringify(logSince('U', 0, /importLegacy/).map((l) => l.ch)));
  await page.evaluate('window.__name=(f)=>f'); await shot(page, `u-pass${pass}`); await browser.close(); process.exit(0); })();
