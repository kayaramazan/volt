import { connect, sleep, shot, text, clickText, setTheme, volt, st } from './f3-lib';
(async () => { const th = (process.argv[2] ?? 'light') as any; const b = await connect('B'); const p = b.page;
  if (th === 'dark') await setTheme(p, 'dark');
  await sleep(500); const t = await text(p); console.log('lines:', t.match(/[^\n]*(overwritten|Chain '|Updated by|Conflicts|Review)[^\n]*/g));
  console.log('strip roles', await p.locator('[role=status]').allInnerTexts());
  await shot(p, `t5-B-banner-strip-${th}`);
  await b.browser.close(); })();
