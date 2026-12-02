import { connect, text, shot, sleep } from './f2-lib';
(async () => { const { page, browser } = await connect('A'); const th = process.argv[2] ?? 'light';
  await page.getByRole('button', { name: 'Resend', exact: true }).first().click(); await sleep(1500);
  let t = await text(page); console.log('after resend:', t.slice(t.indexOf('PENDING'), t.indexOf('PENDING') + 300)); await shot(page, `A-resend-${th}`);
  await page.getByRole('button', { name: 'Resend', exact: true }).first().click().catch(() => {}); await sleep(1500);
  t = await text(page); console.log('2nd resend:', t.slice(t.indexOf('PENDING'), t.indexOf('PENDING') + 300)); await shot(page, `A-resend2-${th}`);
  await page.getByRole('button', { name: /Cancel invite for/ }).first().click(); await sleep(800);
  t = await text(page); console.log('after cancel:', t.includes('PENDING INVITES'), t.slice(t.indexOf('Viewer\n') , t.indexOf('Viewer\n')+200)); await shot(page, `A-cancel-${th}`);
  await browser.close(); })();
