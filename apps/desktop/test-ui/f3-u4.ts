import { connect, sleep, volt, SCRATCH } from './f3-lib';
import fs from 'node:fs';
(async () => { const u = JSON.parse(fs.readFileSync(`${SCRATCH}/u.json`, 'utf8')); const { page, browser } = await connect('U');
  const cur = JSON.parse((await page.evaluate(() => localStorage.getItem('volt:chain-boards')))!);
  cur.state.chains['chain-big5'] = { id: 'chain-big5', workspaceId: u.ws1, name: 'Too big legacy', createdAt: 1, updatedAt: 1800000000000, board: { nodes: Array.from({ length: 400 }, (_, i) => ({ id: `n${i}`, requestId: u.r1, x: i * 10, y: 0, extracts: [] })), edges: [], stopOnFailure: true, failOnHttpError: true } };
  await page.evaluate(([p]) => { localStorage.setItem('volt:chain-boards', p as string); localStorage.removeItem('volt:chain-import.v1'); }, [JSON.stringify(cur)]); await sleep(1500); await browser.close(); process.exit(0); })();
