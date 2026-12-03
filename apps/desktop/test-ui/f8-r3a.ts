import './f8-env';
import { asUser, shot, sleep, setTheme } from './f8-lib';
(async () => { const { page: p } = await asUser('OWN'); await sleep(4000);
  await p.setViewportSize({ width: 560, height: 800 }); await sleep(800); await shot(p, 'r2-narrow-badge-light'); 
  console.log('badge at 560:', await p.evaluate(() => { const b = document.querySelector('[role=note]') as HTMLElement; const r = b.getBoundingClientRect(); return { text: b.innerText, w: Math.round(r.width), h: Math.round(r.height), lines: Math.round(r.height / 16) }; }));
  await setTheme(p, 'dark'); await sleep(600); await shot(p, 'r2-narrow-badge-dark');
  await p.setViewportSize({ width: 1400, height: 880 }); await sleep(500);
  process.exit(0); })();
