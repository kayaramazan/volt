import { connect, sleep, SCRATCH } from './f3-lib';
import fs from 'node:fs';
(async () => { const u = JSON.parse(fs.readFileSync(`${SCRATCH}/u.json`, 'utf8')); const { page, browser } = await connect('U');
  const cur = JSON.parse((await page.evaluate(() => localStorage.getItem('volt:chain-boards')))!); delete cur.state.chains['chain-big5'];
  cur.state.chains['chain-new6'] = { id: 'chain-new6', workspaceId: u.ws1, name: 'Newer legacy', createdAt: 1, updatedAt: 1900000000000, board: { nodes: [{ id: 'n0', requestId: u.r1, x: 0, y: 0, extracts: [] }], edges: [], stopOnFailure: true, failOnHttpError: true } };
  await page.evaluate(([p]) => { localStorage.setItem('volt:chain-boards', p as string); localStorage.removeItem('volt:chain-import.v1'); }, [JSON.stringify(cur)]); await sleep(1500); await browser.close(); process.exit(0); })();
