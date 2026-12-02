import { launch } from './launcher';
import { SCRATCH, sleep } from './f3-lib';
(async () => { const r: Record<string, number[]> = { base: [], head: [] };
  for (let i = 0; i < 6; i++) for (const w of ['base', 'head']) { const a = await launch(w === 'base' ? { appDir: `${SCRATCH}/base/apps/desktop` } : {}); r[w].push(Math.round(a.startupMs)); await a.close(); await sleep(1000); }
  const med = (x: number[]) => [...x].sort((a, b) => a - b)[Math.floor(x.length / 2)];
  for (const w of ['base', 'head']) console.log(w, JSON.stringify(r[w]), 'median', med(r[w]), 'mean', Math.round(r[w].reduce((a, b) => a + b, 0) / r[w].length));
  console.log('load', require('node:os').loadavg()[0].toFixed(1)); process.exit(0); })();
