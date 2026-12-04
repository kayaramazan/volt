// edits on both sides of the fork, then sync both workspaces
import './f6b-env';
import './f6-lib';
import fs from 'node:fs';
import { connect, volt, sleep, SCRATCH, st } from './f6-lib';
(async () => { const { page, browser } = await connect('A'); const s = st();
  const src = JSON.parse(fs.readFileSync(`${SCRATCH}/seed.json`, 'utf8')); const wsA = src.ws, wsB = s.ws2.id;
  const reqs = async (w: string) => (await volt(page, 'apiRequest:list', { workspaceId: w })).v as any[];
  const cols = async (w: string) => (await volt(page, 'collection:list', { workspaceId: w })).v as any[];
  const fr = await reqs(wsB), fc = await cols(wsB); const fpay = fc.find((c) => c.name === 'Payments'); const frefund = fc.find((c) => c.name === 'Refunds');
  const sr1 = src.r1, fr1 = fr.find((r) => r.name === 'Get invoice').id, fr2 = fr.find((r) => r.name === 'Refund one').id;
  // different fields of r1: source url, fork headers; same field: description
  console.log(await volt(page, 'apiRequest:update', { id: sr1, url: 'https://api.example.com/v2/invoices/1', description: 'SOURCE desc' }));
  console.log(await volt(page, 'apiRequest:update', { id: fr1, headers: [{ id: 'h2', key: 'Accept', value: 'text/plain', enabled: true }], description: 'FORK desc' }));
  await volt(page, 'apiRequest:create', { workspaceId: wsA, collectionId: src.col, name: 'Src added', method: 'GET', url: 'https://api.example.com/sa' });
  await volt(page, 'apiRequest:create', { workspaceId: wsB, collectionId: fpay.id, name: 'Fork added', method: 'GET', url: 'https://api.example.com/fa' });
  await volt(page, 'apiRequest:delete', { id: fr2 });
  await volt(page, 'sync:force', { workspaceId: wsA }); await volt(page, 'sync:force', { workspaceId: wsB }); await sleep(3000);
  fs.writeFileSync(`${SCRATCH}/f6b-ids.json`, JSON.stringify({ wsA, wsB, sr1, fr1, fr2, fpay: fpay.id, srcCol: src.col }));
  console.log('done'); await browser.close(); process.exit(0); })();
