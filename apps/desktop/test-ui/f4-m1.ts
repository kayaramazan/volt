// merge: teammate edits URL while B edits headers (B offline), then reconnect.
import './f4-env';
import fs from 'node:fs';
import { connect, shot, sleep, volt, evalp, setOffline, SCRATCH, lastEdited } from './f4-lib';
const mode = process.argv[2] ?? 'diff'; // diff | same
(async () => { const sd = JSON.parse(fs.readFileSync(`${SCRATCH}/seed.json`, 'utf8'));
  const A = (await connect('A')).page, B = (await connect('B')).page;
  const cur: any = (await volt(B, 'apiRequest:get', { id: sd.req })).v; console.log('B before: url', cur.url, 'hdrs', cur.headers.length);
  setOffline('B', true); await volt(B, 'sync:force', { workspaceId: sd.ws }); await sleep(2500);
  console.log('B state', await evalp(B, `document.body.innerText.match(/Synced|Offline|Syncing|pending|Sync error/)?.[0]`));
  const tag = Date.now() % 1000;
  const bh = [...cur.headers, { id: 'h2' + tag, key: 'X-Trace', value: 'b' + tag, enabled: true }];
  if (mode === 'diff') await volt(B, 'apiRequest:update', { id: sd.req, headers: bh });
  else await volt(B, 'apiRequest:update', { id: sd.req, url: `https://api.example.com/invoices/B${tag}` });
  await sleep(500);
  await volt(A, 'apiRequest:update', { id: sd.req, url: `https://api.example.com/invoices/A${tag}` }); await volt(A, 'sync:force', { workspaceId: sd.ws }); await sleep(2500);
  setOffline('B', false); await volt(B, 'sync:force', { workspaceId: sd.ws });
  for (let i = 0; i < 6; i++) { await sleep(700); const t = await evalp(B, `[...document.querySelectorAll('[role=status],[role=alert],li[data-toast],ol li')].map(x=>x.innerText).join(' || ')`); if (/Merged|overwritten|replaced/i.test(t) && i >= 0) { console.log('B toast/banner:', t.replace(/\n+/g, ' | ')); break; } }
  await shot(B, `m1-${mode}-B-after`);
  await sleep(4000);
  const b2: any = (await volt(B, 'apiRequest:get', { id: sd.req })).v; const a2: any = (await volt(A, 'apiRequest:get', { id: sd.req })).v;
  console.log('B after: url', b2.url, 'hdr keys', b2.headers.map((h: any) => h.key)); console.log('A after: url', a2.url, 'hdr keys', a2.headers.map((h: any) => h.key));
  console.log('B body text:', (await evalp<string>(B, 'document.body.innerText')).replace(/\n+/g, ' | ').slice(0, 400));
  await shot(B, `m1-${mode}-B-final`); await shot(A, `m1-${mode}-A-final`);
  process.exit(0); })();
