import './f8-env';
import fs from 'node:fs';
import { execSync } from 'node:child_process';
import { startApp, stopApp, loginAs, shot, sleep, text, setSub, st, volt, openSettings, closeAll, setOffline, OPENLOG, opens, setTheme, SCRATCH, asUser } from './f8-lib';
(async () => { const s = st(); const toasts = (p: any) => p.evaluate(() => [...document.querySelectorAll('[role=status],[role=alert],[class*=toast],[data-sonner-toast]')].map((e: any) => e.innerText));
  setSub({ org: s.org }, { plan: 'BUSINESS', status: 'TRIALING', trialDays: 6, seats: 10 });
  stopApp(); const name = 'F8-trial';
  let app = await startApp({ fresh: true, name }); let p = app.page; await loginAs(p, 'OWN');
  for (let i = 0; i < 6; i++) { await sleep(1000); const t = await toasts(p); if (t.some((x: string) => /trial/i.test(x))) { console.log('toast 1st run:', JSON.stringify(t)); await shot(p, 'trial-toast'); break; } }
  stopApp(); app = await startApp({ name }); p = app.page; await sleep(6000); console.log('toast 2nd run (expect none):', JSON.stringify(await toasts(p)));
  // handoff fallback (proxy answers 503) 
  fs.rmSync(OPENLOG, { force: true }); setOffline(true);
  await openSettings(p); const b = p.locator('[role=dialog] button:has(svg.lucide-external-link)').first(); await b.evaluate((e: HTMLElement) => e.click()); await sleep(1500); console.log('503 on handoff -> opened:', opens(), 'toasts', JSON.stringify(await toasts(p)));
  // network error: kill proxy
  execSync("pkill -f 'f3-proxy.js 9583' || true"); await sleep(500); fs.rmSync(OPENLOG, { force: true });
  await b.evaluate((e: HTMLElement) => e.click()); await sleep(200); console.log('during click label:', await b.innerText().catch(() => '?')); await sleep(1800); console.log('no-network -> opened:', opens(), 'toasts', JSON.stringify(await toasts(p))); await shot(p, 'handoff-fail-toast');
  // offline state
  await volt(p, 'sync:force', {}); for (let i = 0; i < 8; i++) { await sleep(3000); const st2: any = (await volt(p, 'sync:status')).v; if (st2.state === 'offline') { console.log('state offline after', (i + 1) * 3, 's'); break; } }
  await closeAll(p); await openSettings(p); const b2 = p.locator('[role=dialog] button:has(svg.lucide-external-link)').first(); console.log('offline button disabled:', await b2.isDisabled(), 'title:', await b2.getAttribute('title')); await shot(p, 'offline-settings-light');
  await closeAll(p); await setTheme(p, 'dark'); await openSettings(p); await shot(p, 'offline-settings-dark');
  process.exit(0); })();
