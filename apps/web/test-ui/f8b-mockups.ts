import { pathToFileURL } from 'node:url';
import { resolve } from 'node:path';
import { launch, closeBrowser, SCRATCH } from './f8b-lib';
import fs from 'node:fs';
(async () => {
  const b = await launch(); const d = `${SCRATCH}/mock`; fs.mkdirSync(d, { recursive: true });
  for (const n of ['SignIn', 'Overview', 'Members', 'Teams', 'Billing', 'Settings']) {
    const ctx = await b.newContext({ viewport: { width: 1440, height: 900 } }); const p = await ctx.newPage();
    await p.route('**/*', (r) => (r.request().url().startsWith('file:') ? r.continue() : r.abort()));
    await p.goto(`${pathToFileURL(resolve(__dirname, '../../../design/website', `${n}.html`)).href}`); await p.waitForTimeout(800);
    await p.screenshot({ path: `${d}/${n}.png`, fullPage: true }); fs.writeFileSync(`${d}/${n}.txt`, await p.evaluate(() => document.body.innerText)); await ctx.close();
  }
  await closeBrowser(); process.exit(0);
})();
