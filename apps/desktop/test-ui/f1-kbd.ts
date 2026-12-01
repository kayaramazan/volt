import { connect, sleep, setTheme } from './f1-lib';
(async () => { const { page, browser } = await connect('B'); await setTheme(page, 'light'); await page.evaluate('window.__name = (f) => f');
  await page.evaluate(() => (document.activeElement as HTMLElement)?.blur()); const seen: string[] = [];
  for (let i = 0; i < 40; i++) { await page.keyboard.press('Tab'); seen.push(await page.evaluate(() => { const a = document.activeElement as any; return (a?.getAttribute('aria-label') || a?.title || a?.innerText || a?.placeholder || a?.tagName || '').toString().trim().split('\n')[0].slice(0, 30); })); }
  console.log(seen.join(' > '));
  const badge = await page.evaluate(() => { const e = [...document.querySelectorAll('*')].find((x: any) => x.children.length < 3 && /^Viewer$/.test((x.innerText || '').trim())) as any; return e ? { tag: e.tagName, tabindex: e.tabIndex, title: e.title || e.parentElement?.title, aria: e.getAttribute('aria-label') || e.parentElement?.getAttribute('aria-label') } : null; });
  console.log('viewer badge:', JSON.stringify(badge));
  await browser.close(); })();
