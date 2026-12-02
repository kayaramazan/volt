import { sleep, text, shot } from './f3-lib';
import { chromium } from 'playwright-core';
(async () => { const br = await chromium.connectOverCDP('http://127.0.0.1:9468'); const p = br.contexts().flatMap((c) => c.pages())[0];
  console.log((await text(p)).slice(0, 300).replace(/\n/g, ' | ')); await shot(p, 'p2i-state'); await br.close(); })();
