// F1-03 invite errors. Run: tsx test-ui/f1-03.ts <theme> [part]   part=C (errors) | B (correct join)
import { connect, setTheme, shotDir, sleep, state, psql, openTeams, api } from './f1-lib';
const theme = (process.argv[2] ?? 'light') as 'light' | 'dark';
const part = process.argv[3] ?? 'C';
async function tryCode(page: any, code: string, name: string, dir: string) {
  const inp = page.locator('input[placeholder="Paste invite code"]');
  await inp.fill(code); await sleep(100);
  await page.screenshot({ path: `${dir}/${theme}-${name}-0pasted.png` });
  await inp.press('Enter'); await sleep(1500);
  const err = await page.locator('div.text-error').allInnerTexts();
  const val = await inp.inputValue();
  const focused = await inp.evaluate((e: HTMLElement) => e === document.activeElement);
  const ok = await page.locator('p.text-success').allInnerTexts();
  await page.screenshot({ path: `${dir}/${theme}-${name}.png` });
  console.log(`[${theme}] ${name}: err=${JSON.stringify(err)} ok=${JSON.stringify(ok)} inputKept=${val === code} focused=${focused}`);
  // clearing on change
  await inp.type('x'); await sleep(150);
  console.log(`   error cleared on edit: ${(await page.locator('div.text-error').count()) === 0}`);
  await inp.fill('');
}
(async () => {
  const st = state(); const dir = shotDir('f1-03');
  const { page, browser } = await connect(part === 'B' ? 'B' : 'C');
  await setTheme(page, theme);
  await openTeams(page);
  if (part === 'C') {
    await tryCode(page, st.inv.code, 'wrong-account', dir);
    await tryCode(page, 'NOPE-NOT-A-REAL-CODE-123', 'unknown', dir);
    await tryCode(page, 'short', 'malformed', dir);
    // expired invite for C
    const e = await api('POST', `/teams/${st.team.id}/invite`, st.A.token, { email: st.C.email });
    psql(`update team_invites set expires_at = now() - interval '1 day' where code='${e.body.code}'`);
    await tryCode(page, e.body.code, 'expired', dir);
    console.log('body text has B email:', (await page.evaluate(() => document.body.innerText)).includes(st.B.email.split('@')[0]));
  } else if (part === 'U') {
    let e: any = { body: { code: psql(`select code from team_invites where accepted_at is not null and email='${st.C.email}' limit 1`).trim() } };
    if (!e.body.code) e = await api('POST', `/teams/${st.team.id}/invite`, st.A.token, { email: st.C.email });
    if (!e.body.code.length) throw new Error('no code');
    if (e.status) console.log('REST accept', (await api('POST', `/teams/invite/${e.body.code}/accept`, st.C.token)).status);
    await tryCode(page, e.body.code, 'used', dir);
  } else {
    await tryCode(page, process.env.CASE === 'lower' ? st.inv.code.toLowerCase() : '  ' + st.inv.code + ' ', process.env.CASE === 'lower' ? 'lowercase' : 'whitespace-correct', dir);
  }
  await browser.close();
})();
