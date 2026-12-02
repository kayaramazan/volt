import { connect, openTeams, text, shot, sleep, setTheme, type Who } from './f2-lib';
(async () => { const who = process.argv[2] as Who; const th = (process.argv[3] ?? 'light') as any; const { page, browser } = await connect(who);
  await setTheme(page, th); await openTeams(page);
  console.log('--collapsed--\n' + (await text(page)).slice(0, 900)); await shot(page, `${who}-members-collapsed-${th}`);
  await page.getByText(/Members \(\d+\)/).first().click(); await sleep(1200);
  console.log('--expanded--\n' + (await text(page)).slice(0, 1800)); console.log(await shot(page, `${who}-members-expanded-${th}`));
  await browser.close(); })();
