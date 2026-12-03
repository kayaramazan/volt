import './f8-env';
import { asUser, shot, sleep, text, setSub, st, api, volt } from './f8-lib';
let flip = false; (async () => { const s = st(); const nudge = async () => { flip = !flip; return (await api('PATCH', `/orgs/${s.org}/members/${s.MEM.id}`, s.OWN.token, { role: flip ? 'ADMIN' : 'MEMBER' })).status; };
  setSub({ org: s.org }, { plan: 'BUSINESS', status: 'ACTIVE', seats: 10 });
  const { page: p } = await asUser('OWN'); await sleep(4000);
  const state = async (l: string) => console.log(l, JSON.stringify(await p.evaluate(() => ({ badge: [...document.querySelectorAll('[role=note]')].map((e) => (e as HTMLElement).innerText), strips: [...document.querySelectorAll('[role=status]')].map((e) => (e as HTMLElement).innerText.slice(0, 60)) }))));
  await state('start');
  const t0 = Date.now();
  setSub({ org: s.org }, { plan: 'BUSINESS', status: 'UNPAID', graceDays: -2, seats: 10, paid: true });
  console.log('rename', (await nudge()).status);
  for (let i = 0; i < 10; i++) { await sleep(1000); const n = await p.evaluate(() => document.querySelectorAll('[role=note]').length); if (n) { console.log('lock appeared after ms', Date.now() - t0); break; } }
  await state('locked'); await shot(p, 'sse-locked');
  const t1 = Date.now(); setSub({ org: s.org }, { plan: 'BUSINESS', status: 'ACTIVE', seats: 10 }); await nudge();
  for (let i = 0; i < 10; i++) { await sleep(1000); const n = await p.evaluate(() => document.querySelectorAll('[role=note]').length); if (!n) { console.log('lock lifted after ms', Date.now() - t1); break; } }
  await state('renewed'); await shot(p, 'sse-renewed');
  // grace
  setSub({ org: s.org }, { plan: 'BUSINESS', status: 'PAST_DUE', graceDays: 7, seats: 10, paid: true }); await nudge(); await sleep(3500); await state('grace'); await shot(p, 'sse-grace');
  const r = await volt(p, 'workspace:list'); const ws = ((r.v as any).team[0]); const c = await volt(p, 'collection:create', { workspaceId: ws.id, name: 'GraceEdit', parentId: null }); console.log('edit in grace ok:', c.ok);
  process.exit(0); })();
