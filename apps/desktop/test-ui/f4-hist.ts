// builds a varied alternating-author history on the seeded request + folder
import './f4-env';
import fs from 'node:fs';
import { connect, sleep, volt, SCRATCH } from './f4-lib';
(async () => { const sd = JSON.parse(fs.readFileSync(`${SCRATCH}/seed.json`, 'utf8'));
  const P = { A: (await connect('A')).page, B: (await connect('B')).page };
  const step = async (w: 'A' | 'B', patch: any, label: string) => { const r: any = await volt(P[w], 'apiRequest:update', { id: sd.req, ...patch }); console.log(label, r.ok ? 'ok' : r.err); await volt(P[w], 'sync:force', { workspaceId: sd.ws }); await sleep(2600); };
  const cur: any = (await volt(P.A, 'apiRequest:get', { id: sd.req })).v; const hdr = cur.headers;
  await step('A', { name: 'Fetch invoice', method: 'PUT' }, '1 A name+method');
  await step('B', { body: { type: 'raw', language: 'json', content: '{"amount": 10, "currency": "EUR"}' }, bodyType: 'raw' }, '2 B body json');
  await step('A', { headers: [{ ...hdr[0], enabled: false }, ...hdr.slice(1), { id: 'hx1', key: 'X-Old', value: 'old', enabled: true }], queryParams: [{ id: 'q1', key: 'expand', value: 'customer', enabled: true }] }, '3 A headers/params');
  await step('B', { auth: { type: 'bearer', token: 'tok-SECRET-123' } }, '4 B auth');
  await step('A', { body: { type: 'raw', language: 'json', content: '{"amount": 25, "currency": "USD", "note": "x"}' }, bodyType: 'raw' }, '5 A body json 2');
  await step('B', { body: { type: 'raw', language: 'json', content: JSON.stringify({ blob: 'z'.repeat(30000) }) }, bodyType: 'raw' }, '6 B big body');
  await step('A', { description: 'Fetches one invoice by id.' }, '7 A description');
  // folder: secret variables
  const col = async (w: 'A' | 'B', patch: any, label: string) => { const r: any = await volt(P[w], 'collection:update', { id: sd.col, ...patch }); console.log(label, r.ok ? 'ok' : r.err); await volt(P[w], 'sync:force', { workspaceId: sd.ws }); await sleep(2600); };
  await col('A', { variables: [{ key: 'baseUrl', value: 'https://api.example.com', enabled: true }, { key: 'apiToken', value: 'plain-old-token-AAA', enabled: true }] }, 'F1 A vars');
  await col('B', { variables: [{ key: 'baseUrl', value: 'https://api.example.com', enabled: true }, { key: 'apiToken', value: '', secret: true, localValue: 'secret-value-ZZZ', enabled: true }] }, 'F2 B flip secret');
  await col('A', { name: 'Payments v2' }, 'F3 A rename');
  process.exit(0); })();
