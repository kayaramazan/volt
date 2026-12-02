import { connect, sleep, shot, text, setTheme, openChain, dragNode, logMark, logSince, volt, st } from './f3-lib';
import { execFileSync } from 'node:child_process';
(async () => { const s = st(); const b = await connect('B'); const p = b.page; await openChain(p); await sleep(500);
  if (await p.locator('[role=dialog]').count()) { await p.keyboard.press('Escape'); await sleep(300); }
  execFileSync('sqlite3', [`${process.env.F2_SCRATCH}/ud-B/volt.db`, 'update chain_boards set updated_at = updated_at + 5000;']);
  const m = logMark('B'); await dragNode(p, 60, 60, 300, 0); await sleep(1500);
  console.log('ipc', JSON.stringify(logSince('B', m, /^chain:/).map((l) => l.ch)));
  console.log('strips', JSON.stringify(await p.locator('[role=status]').allInnerTexts()), 'toasts?', (await text(p)).match(/[^\n]*(saved|restored)[^\n]*/g));
  console.log('open-conflicts button count', await p.locator('button').filter({ hasText: /Open Conflicts/ }).count(), 'dialogs', await p.locator('[role=dialog]').count());
  await shot(p, 't7-stale-light'); await setTheme(p, 'dark'); await openChain(p);
  await dragNode(p, 60, 60, 300, 0); await sleep(300);
  execFileSync('sqlite3', [`${process.env.F2_SCRATCH}/ud-B/volt.db`, 'update chain_boards set updated_at = updated_at + 5000;']); await dragNode(p, 40, 40, 300, 0); await sleep(1500);
  console.log('dark strips', JSON.stringify(await p.locator('[role=status]').allInnerTexts())); await shot(p, 't7-stale-dark');
  // dismiss
  await p.locator('[role=status] button[aria-label*="ismiss" i], [role=status] button:has(svg)').last().evaluate((e: any) => e.click()).catch(() => {}); await sleep(300); console.log('after dismiss', await p.locator('[role=status]').count());
  await b.browser.close(); })();
