// P-06 repro: type into a parked email field repeatedly; logs input events.
import { launch } from './launcher';
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
(async () => {
  const app = await launch(); const { page } = app;
  try {
    const si = page.getByText('Sign in / Create account');
    if (await si.count()) await si.first().evaluate((el: HTMLElement) => el.click());
    const email = page.locator('input[placeholder="you@example.com"]'); await email.waitFor();
    await page.evaluate(() => { (window as any).__ev = []; for (const t of ['keydown', 'beforeinput', 'input', 'focusin', 'focusout']) document.addEventListener(t, (e: any) => (window as any).__ev.push(`${t}:${e.key ?? e.data ?? ''}:${(e.target as HTMLElement).tagName}`), true); });
    for (let round = 0; round < 3; round++) {
      await email.fill(''); await sleep(32_000);
      await page.evaluate(() => ((window as any).__ev = []));
      const text = 'first.last+tag@example.com';
      await page.keyboard.type(text, { delay: 0 });
      console.log(`round ${round}: active before? value=${JSON.stringify(await email.inputValue())} equal=${(await email.inputValue()) === text}`);
      console.log((await page.evaluate(() => (window as any).__ev)).slice(0, 12).join(' '));
    }
  } finally { await app.close(); }
})();
