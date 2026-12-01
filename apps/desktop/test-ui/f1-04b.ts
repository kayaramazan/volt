// F1-04 as B (viewer): unset-secret strip on send, set own value, send, echo. tsx test-ui/f1-04b.ts <theme> <part: strip|set|send>
import { realClick, connect, setTheme, shotDir, sleep, volt, state } from './f1-lib';
const theme = (process.argv[2] ?? 'light') as 'light' | 'dark'; const part = process.argv[3] ?? 'strip';
const dir = shotDir('f1-04');
(async () => {
  const st = state();
  const { page, browser } = await connect('B'); await page.evaluate('window.__name = (f) => f');
  await setTheme(page, theme);
  await volt(page, 'env:setActive', { workspaceId: st.ws.id, environmentId: st.seed.env });
  await page.reload(); await sleep(1500); await page.keyboard.press('Escape');
  const shot = async (n: string) => { const p = `${dir}/B-${theme}-${n}.png`; await page.screenshot({ path: p }); console.log('shot', p); };
  const send = () => realClick(page, page.locator('button').filter({ hasText: /^Send/ }));
  if (await page.locator('button').filter({ hasText: /^Run chain/ }).count()) await realClick(page, page.locator('button[title="Request chain board"]'));
  await sleep(500); await realClick(page, page.locator('button').filter({ hasText: /^Collections$/ })); await sleep(300);
  await page.getByText('Get secret echo').first().evaluate((e: HTMLElement) => e.click()); await sleep(600);
  if (part === 'strip') {
    await send(); await sleep(800); await shot('send-unset-strip');
    console.log('strip text:', await page.evaluate(() => document.body.innerText.match(/This request uses a secret[^\n]*/)?.[0]), 'buttons:', await page.locator('button').filter({ hasText: /Set value|Send anyway/ }).allInnerTexts());
    console.log('focused:', await page.evaluate(() => (document.activeElement as HTMLElement)?.innerText));
    await page.keyboard.press('Enter'); await sleep(800); await shot('strip-set-value-opened');
    console.log('env editor open:', await page.locator('text=Secret values are stored only on this device.').count(), 'focused aria:', await page.evaluate(() => document.activeElement?.getAttribute('aria-label')));
    await page.keyboard.press('Escape'); await sleep(300);
    await send(); await sleep(500); // second press: should send? (strip already shown once)
    await sleep(1500); await shot('second-send');
    console.log('response after 2nd send:', await page.evaluate(() => document.body.innerText.match(/200 OK|X-Token[^\n]*|x-token[^\n]*/g)));
  }
  if (part === 'set') {
    await realClick(page, page.locator('button[title="Manage environments"]')); await sleep(800);
    const cell = page.locator('input[aria-label="Set your value for apiToken"]');
    console.log('cell count', await cell.count(), 'type', await cell.getAttribute('type'), 'placeholder', await cell.getAttribute('placeholder'));
    await cell.focus(); await page.keyboard.type(process.env.VAL ?? 'B-SECRET-VALUE'); await shot('set-typed'); await page.keyboard.press('Enter'); await sleep(800); await shot('set-saved');
    console.log('count line:', await page.locator('text=/secrets? needs? your value/').count(), 'warning icons', await page.locator('svg.lucide-triangle-alert, svg.lucide-alert-triangle').count());
    const r: any = await volt(page, 'env:list', { workspaceId: st.ws.id }); console.log('env vars (IPC):', JSON.stringify(r.v[0].variables));
  }
  if (part === 'send') {
    await send(); await sleep(2500); await shot('send-after-set');
    const body = await page.evaluate(() => document.body.innerText);
    console.log('has B value:', body.includes('B-SECRET-VALUE'), 'has A value:', body.includes('A-SECRET-VALUE'), 'strip shown:', body.includes('uses a secret'));
  }
  await browser.close();
})();
