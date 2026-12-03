import './f8-env';
import { startApp, stopApp, loginAs, shot, sleep, text, st, sql } from './f8-lib';
(async () => { stopApp(); const app = await startApp({ fresh: true, name: 'F8-trial3' }); const p = app.page;
  await p.evaluate(() => { (window as any).__seen = []; new MutationObserver(() => { const m = /Your 7-day trial[^\n]*/.exec(document.body.innerText); if (m && !(window as any).__seen.length) { (window as any).__seen.push([m[0], Date.now()]); } }).observe(document.body, { childList: true, subtree: true, characterData: true }); });
  await p.getByText('Sign in / Create account').first().click().catch(() => {}); await sleep(500);
  const s = st(); await p.locator('input[type="email"]').first().fill(s.OWN.email); await p.locator('input[type="password"]').first().fill(s.pw); await p.keyboard.press('Enter');
  for (let i = 0; i < 20; i++) { await sleep(500); const seen = await p.evaluate(() => (window as any).__seen); if (seen.length) { console.log('toast:', JSON.stringify(seen)); await shot(p, 'trial-toast'); await sleep(6000); console.log('still visible after 6s:', /Your 7-day trial/.test(await text(p))); break; } }
  process.exit(0); })();
