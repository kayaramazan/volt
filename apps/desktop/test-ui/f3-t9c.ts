import { connect, sleep, shot, text, click, setTheme } from './f3-lib';
(async () => { const c = await connect('C'); const p = c.page;
  for (const th of ['dark', 'light'] as const) { await setTheme(p, th);
    if (await p.locator('button[title="Request chain board"]').getAttribute('class').then((x) => !/bg-/.test(x ?? '') || true)) {}
    await click(p, 'button[title="Request chain board"]'); await sleep(1000); let t = await text(p);
    if (!/Run chain|No chains/.test(t)) { await click(p, 'button[title="Request chain board"]'); await sleep(1000); t = await text(p); }
    console.log(th, 'msg:', /No chains in this workspace yet\./.test(t), 'Run?', /Run chain/.test(t), 'New chain?', /New chain/.test(t), 'Tidy?', /Tidy up/.test(t)); console.log(await shot(p, `t9-C-empty-${th}`)); }
  await c.browser.close(); })();
