import './f6-lib';
import { connect, volt, sleep } from './f6-lib';
(async () => { const s = JSON.parse(require('node:fs').readFileSync(`${process.env.F2_SCRATCH}/seed.json`, 'utf8')); const { page, browser } = await connect('A');
  console.log(JSON.stringify(await volt(page, 'apiRequest:delete', { id: s.r2 })).slice(0, 80)); await volt(page, 'sync:force', { workspaceId: s.ws }); await sleep(3500); await browser.close(); process.exit(0); })();
