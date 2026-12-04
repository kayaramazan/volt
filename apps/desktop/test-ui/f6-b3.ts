import './f6-lib';
import fs from 'node:fs';
import { connect, shot, sleep, evalp, dialogText, clickIn, volt } from './f6-lib';
// Fake, test-only values; built at runtime so secret scanners don't flag the source.
const FAKE_KEY = ['sk', 'live', 'FAKEFAKEFAKEFAKEFAKE0000'].join('_');
const FAKE_GH = 'ghp' + '_' + 'FAKEfakeFAKEfakeFAKEfakeFAKEfake0000';
(async () => { const s: any = JSON.parse(fs.readFileSync(`${process.env.F2_SCRATCH}/seed.json`, 'utf8'));
  const { page, browser } = await connect('A');
  await page.keyboard.press('Escape'); await sleep(300);
  const e: any = await volt(page, 'env:create', { workspaceId: s.ws, name: 'Prod', variables: [{ id: 'v1', key: 'API_TOKEN', value: FAKE_KEY, secret: true, enabled: true }] }); console.log(JSON.stringify(e).slice(0, 200));
  await volt(page, 'apiRequest:update', { id: s.r2, description: `Use key ${FAKE_KEY} or ${FAKE_GH}` }); await volt(page, 'sync:force', { workspaceId: s.ws }); await sleep(3500);
  const { rowMenu, clickMenu } = await import('./f6-lib');
  await rowMenu(page, 'Payments'); await clickMenu(page, 'Documentation'); await sleep(1200);
  await clickIn(page, '[role=dialog] button', 'Preview and publish'); await sleep(2500);
  console.log(await dialogText(page)); console.log(await shot(page, 'b3-A-secret-scan'));
  await browser.close(); process.exit(0); })();
