// Teams modal on A (sender line) and B (role text). tsx test-ui/f1-teams.ts <A|B> <theme>
import { connect, setTheme, shotDir, sleep, openTeams, state } from './f1-lib';
(async () => {
  const who = process.argv[2] as 'A' | 'B'; const theme = process.argv[3] as any; const st = state();
  const { page, browser } = await connect(who); await setTheme(page, theme); await openTeams(page);
  if (who === 'A') { const inp = page.locator('input[placeholder="Invite by email"]').first(); await inp.fill(`new-${Date.now()}@example.com`); await page.locator('button').filter({ hasText: /^Invite$/ }).first().evaluate((e: HTMLElement) => e.click()); await sleep(1500); }
  const t = await page.evaluate(() => document.body.innerText); console.log(t.slice(t.indexOf('Teams'), t.indexOf('Teams') + 900));
  await page.screenshot({ path: shotDir('f1-02') + `/${who}-${theme}-teams-modal.png` });
  await browser.close();
})();
