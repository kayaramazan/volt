import './f8-env';
import { asUser, shot, sleep, text, closeAll, openSettings, st, setSub, setTheme } from './f8-lib';
(async () => { const s = st();
  setSub({ org: s.org }, { plan: 'BUSINESS', status: 'UNPAID', graceDays: -2, seats: 10, paid: true });
  const { page: p } = await asUser('OWN'); await sleep(3000);
  // tab order from body
  await p.evaluate(() => (document.activeElement as HTMLElement)?.blur());
  const order: string[] = []; for (let i = 0; i < 14; i++) { await p.keyboard.press('Tab'); order.push(await p.evaluate(() => { const a = document.activeElement as HTMLElement; return (a?.getAttribute('aria-label') || a?.title || a?.innerText || a?.tagName).trim().slice(0, 28); })); }
  console.log('tab order:', order.join(' > '));
  // focus ring on strip button
  await p.evaluate(() => { const b = [...document.querySelectorAll('[role=status] button')][0] as HTMLElement; b.focus(); }); await p.keyboard.press('Tab'); await p.keyboard.press('Shift+Tab'); await shot(p, 'kbd-strip-focus-light');
  console.log('focus on:', await p.evaluate(() => (document.activeElement as HTMLElement).innerText));
  // Enter on dismiss
  await p.evaluate(() => (document.querySelector('[role=status] button[aria-label="Dismiss"]') as HTMLElement).focus()); await p.keyboard.press('Enter'); await sleep(400);
  console.log('strip after Enter on Dismiss:', await p.evaluate(() => document.querySelectorAll('[role=status]').length));
  // settings: focus return
  await p.evaluate(() => (document.querySelector('button[title="Settings"]') as HTMLElement).focus()); await p.keyboard.press('Enter'); await sleep(700);
  const t1: string[] = []; for (let i = 0; i < 4; i++) { await p.keyboard.press('Tab'); t1.push(await p.evaluate(() => { const a = document.activeElement as HTMLElement; return (a?.getAttribute('aria-label') || a?.title || a?.innerText || a?.tagName).trim().slice(0, 28); })); } console.log('settings tab:', t1.join(' > '));
  await p.keyboard.press('Escape'); await sleep(500); console.log('focus after Escape:', await p.evaluate(() => (document.activeElement as HTMLElement)?.title || (document.activeElement as HTMLElement)?.tagName));
  // narrow window
  await p.reload(); await sleep(2500); await p.evaluate('window.__name=(f)=>f');
  await p.setViewportSize({ width: 560, height: 800 }); await sleep(1200);
  console.log('viewport', await p.evaluate(() => [innerWidth, innerHeight]));
  await shot(p, 'narrow-strip-light'); await openSettings(p); await shot(p, 'narrow-settings-light'); await closeAll(p);
  await p.getByText('Manage teams').count();
  await setTheme(p, 'dark'); await sleep(800); await shot(p, 'narrow-strip-dark');
  console.log('h-scroll:', await p.evaluate(() => document.documentElement.scrollWidth > innerWidth));
  process.exit(0); })();
