import './guide-env';
import fs from 'node:fs';
import { gconnect, snap, sleep, press, closeAll, mask, volt, SCRATCH, openChain, dark } from './guide-lib';
(async () => { const { page, browser } = await gconnect(); await closeAll(page); const sd = JSON.parse(fs.readFileSync(`${SCRATCH}/seed.json`, 'utf8'));
  const r = await volt(page, 'chain:create', { workspaceId: sd.ws, name: 'Invoice to refund', board: { nodes: [
    { id: 'n1', requestId: sd.r[2], x: 40, y: 120, extracts: [{ id: 'x1', source: 'body', path: 'id', variable: 'invoiceId' }] },
    { id: 'n2', requestId: sd.r[1], x: 420, y: 120, extracts: [] },
    { id: 'n3', requestId: sd.r[3], x: 800, y: 120, extracts: [] }],
    edges: [{ id: 'e1', source: 'n1', target: 'n2' }, { id: 'e2', source: 'n2', target: 'n3' }], stopOnFailure: true, failOnHttpError: true } });
  console.log(JSON.stringify(r).slice(0, 200)); await sleep(1500); await page.reload(); await sleep(2000); await page.evaluate('window.__name=(f)=>f');
  await openChain(page); await sleep(1000);
  console.log(await page.locator('.react-flow__node').count());
  await page.locator('.react-flow__node').first().click(); await sleep(800);
  await mask(page); await snap(page, 'chains-1-dark');
  await browser.close(); process.exit(0); })();
