import './f8-env';
import fs from 'node:fs';
import { asUser, shot, sleep, text, closeAll, click, volt, st, api, SCRATCH, setTheme, sql } from './f8-lib';
const step = process.argv[2] ?? 'all';
(async () => {
  let s = st();
  if (!s.LIM) { const email = `lim-${Date.now()}@example.com`; await api('POST', '/auth/register', undefined, { email, name: 'User LIM', password: s.pw }); const l = await api('POST', '/auth/login', undefined, { email, password: s.pw }); s.LIM = { email, id: l.body.user.id, token: l.body.sessionId }; fs.writeFileSync(`${SCRATCH}/state.json`, JSON.stringify(s, null, 1)); }
  const { page: p } = await asUser('LIM'); await sleep(2000);
  const mkws = async (n: string) => (await volt(p, 'workspace:create', { name: n })); 
  console.log('W1', JSON.stringify(await mkws('W1')).slice(0, 80)); console.log('W2', JSON.stringify(await mkws('W2')).slice(0, 80)); await sleep(1500);
  const openNew = async () => { await closeAll(p); await p.locator('button[title="New workspace"], button:has-text("New workspace")').first().evaluate((e: HTMLElement) => e.click()).catch(() => {}); await sleep(700); };
  const clickPlus = async () => { await closeAll(p); await p.evaluate(() => { const b = [...document.querySelectorAll('button')].find((x) => /new workspace/i.test(x.title || '') || /new workspace/i.test(x.getAttribute('aria-label') || '')) as HTMLElement; b?.click(); }); await sleep(700); };
  await p.reload(); await sleep(2500); await p.evaluate('window.__name=(f)=>f'); await clickPlus(); console.log('2/3 modal:', (await text(p)).replace(/\n+/g, ' / ').slice(-250)); await shot(p, 'lim-ws-2of3'); await closeAll(p); console.log('W3', JSON.stringify(await mkws('W3')).slice(0, 80)); await sleep(1500);
  await p.reload(); await sleep(2500); await p.evaluate('window.__name=(f)=>f'); await clickPlus(); console.log('3/3 modal:', (await text(p)).replace(/\n+/g, ' / ').slice(-300)); await shot(p, 'lim-ws-near-light');
  await p.locator('input[placeholder="My API project"]').fill('W4'); await p.keyboard.press('Enter'); await sleep(2000);
  console.log('after create W4:', (await text(p)).replace(/\n+/g, ' / ').slice(-350)); await shot(p, 'lim-ws-hit-light');
  await setTheme(p, 'dark'); await clickPlus(); await p.locator('input[placeholder="My API project"]').fill('W4'); await p.keyboard.press('Enter'); await sleep(2000); await shot(p, 'lim-ws-hit-dark');
  const click4 = await p.locator('[role=alert] button').first(); if (await click4.count()) { console.log('alert button:', await click4.innerText()); }
  process.exit(0);
})();
