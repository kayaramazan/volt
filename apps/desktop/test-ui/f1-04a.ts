// F1-04 as A: send echo (A's value only), KeyRound toggle semantics + keyboard. tsx test-ui/f1-04a.ts <theme>
import { realClick, connect, setTheme, shotDir, sleep, state } from './f1-lib';
const theme = (process.argv[2] ?? 'light') as 'light' | 'dark'; const dir = shotDir('f1-04');
(async () => {
  const { page, browser } = await connect('A'); await page.evaluate('window.__name = (f) => f');
  await setTheme(page, theme);
  const shot = async (n: string) => { const p = `${dir}/A-${theme}-${n}.png`; await page.screenshot({ path: p }); console.log('shot', p); };
  await page.getByText('Get secret echo').first().evaluate((e: HTMLElement) => e.click()); await sleep(600);
  await realClick(page, page.locator('button').filter({ hasText: /^Send/ })); await sleep(2500); await shot('send-echo');
  const body = await page.evaluate(() => document.body.innerText);
  console.log('A sees A value:', body.includes('A-SECRET-VALUE'), 'A sees B value:', body.includes('B-SECRET-VALUE'));
  await realClick(page, page.locator('button[title="Manage environments"]')); await sleep(800);
  const keys = page.locator('button[aria-pressed]');
  console.log('aria-pressed buttons:', await keys.evaluateAll((l: any[]) => l.map((b) => `${b.getAttribute('aria-label')}|${b.getAttribute('aria-pressed')}|${b.title}`)));
  console.log('eye buttons:', await page.locator('button[aria-label*="Show"], button[aria-label*="Hide"], button[aria-label*="Reveal"]').evaluateAll((l: any[]) => l.map((b) => b.getAttribute('aria-label'))));
  console.log('footer line:', await page.locator('text=Secret values are stored only on this device.').count());
  // keyboard: focus host's key toggle and press Space / Enter
  const first = keys.first(); await first.focus();
  const before = await first.getAttribute('aria-pressed'); await page.keyboard.press('Space'); await sleep(200);
  const mid = await first.getAttribute('aria-pressed'); await page.keyboard.press('Enter'); await sleep(200);
  console.log('keyboard toggle host: pressed', before, '-> Space ->', mid, '-> Enter ->', await first.getAttribute('aria-pressed'));
  await shot('env-editor-keyboard');
  // tab order: from key toggle, tab to next
  await page.keyboard.press('Tab'); console.log('tab after key toggle ->', await page.evaluate(() => { const a = document.activeElement as any; return a?.tagName + ':' + (a?.getAttribute('aria-label') || a?.placeholder || a?.type); }));
  // reveal: click eye of apiToken
  const eye = page.locator('button').filter({ has: page.locator('svg.lucide-eye') }).first();
  await eye.focus(); await page.keyboard.press('Enter'); await sleep(300); await shot('secret-revealed');
  console.log('revealed value input shows:', await page.locator('input[value="A-SECRET-VALUE"]').count());
  await page.keyboard.press('Escape');
  await browser.close();
})();
