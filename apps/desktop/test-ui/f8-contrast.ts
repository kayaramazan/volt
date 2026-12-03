import './f8-env';
import { connect, sleep, setTheme, openSettings, closeAll, openTeams } from './f8-lib';
const calc = `(sel, filter) => {
  const parse = (c) => c.match(/[\\d.]+/g).map(Number);
  const blend = (top, bot) => { const a = top[3] ?? 1; return [0,1,2].map((i) => top[i]*a + bot[i]*(1-a)).concat([1]); };
  const bg = (el) => { const chain = []; for (let e = el; e; e = e.parentElement) chain.push(parse(getComputedStyle(e).backgroundColor)); let base = [255,255,255,1]; for (let i = chain.length - 1; i >= 0; i--) { const c = chain[i]; if (c.length === 3) c.push(1); if (c[3] > 0) base = blend(c, base); } return base; };
  const lum = (c) => { const f = (v) => { v/=255; return v <= .03928 ? v/12.92 : Math.pow((v+.055)/1.055, 2.4); }; return .2126*f(c[0]) + .7152*f(c[1]) + .0722*f(c[2]); };
  const out = [];
  for (const el of document.querySelectorAll(sel)) { if (filter && !new RegExp(filter).test(el.innerText)) continue; if (!el.innerText.trim()) continue; const fg = parse(getComputedStyle(el).color); if (fg.length === 3) fg.push(1); const b = bg(el); const f2 = blend(fg, b); const L1 = lum(f2), L2 = lum(b); out.push([el.innerText.trim().slice(0, 40), ((Math.max(L1,L2)+.05)/(Math.min(L1,L2)+.05)).toFixed(2)]); }
  return out; }`;
(async () => { const { page: p } = await connect(); await p.setViewportSize({ width: 1400, height: 880 }); await p.reload(); await sleep(2500);
  for (const th of ['light', 'dark'] as const) { await setTheme(p, th); await sleep(800);
    console.log(th, 'strip', JSON.stringify(await p.evaluate(`(${calc})('[role=status] span, [role=status] button')`)));
    console.log(th, 'badge', JSON.stringify(await p.evaluate(`(${calc})('[role=note]')`)));
    await openSettings(p); console.log(th, 'settings plan', JSON.stringify(await p.evaluate(`(${calc})('[role=dialog] section:first-of-type p, [role=dialog] section:first-of-type span, [role=dialog] section:first-of-type button')`))); await closeAll(p);
    await openTeams(p); console.log(th, 'teams line', JSON.stringify(await p.evaluate(`(${calc})('[role=dialog] div.text-text-muted span, [role=dialog] div.text-text-muted button')`))); await closeAll(p); }
  process.exit(0); })();
