// Title bar on macOS: the logo clears the window buttons in a normal window
// and moves back to the edge in full screen.
//
//   pnpm exec vite build && pnpm exec tsx test-ui/titlebar-smoke.ts [out-dir]
import { mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { launch } from './launcher';

(async () => {
  const out = process.argv[2];
  if (out) mkdirSync(out, { recursive: true });
  const app = await launch();
  const { page } = app;
  let failed = false;
  const check = (name: string, ok: boolean, detail = '') => {
    console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? `  (${detail})` : ''}`);
    if (!ok) failed = true;
  };
  const logoX = () => page.locator('header.titlebar svg').first().evaluate((el) => el.getBoundingClientRect().left);
  // HTML full screen puts the macOS window into full screen too (same events).
  const setFullScreen = (on: boolean) =>
    page.evaluate((v) => (v ? document.documentElement.requestFullscreen() : document.exitFullscreen()), on);

  try {
    await page.waitForTimeout(1500);
    const fresh = page.getByText('Get started');
    if (await fresh.count()) await fresh.first().click();
    await page.waitForSelector('header.titlebar');
    await page.waitForTimeout(500);
    const normal = await logoX();
    check('normal window: logo clears the window buttons', normal >= 78, `x=${normal}`);
    if (out) await page.screenshot({ path: join(out, 'titlebar-normal.png'), clip: { x: 0, y: 0, width: 600, height: 40 } });
    await setFullScreen(true);
    await page.waitForTimeout(1500);
    const full = await logoX();
    check('full screen: logo at the edge', full < 20, `x=${full}`);
    await setFullScreen(false);
    await page.waitForTimeout(1500);
    check('back to a window: room again', (await logoX()) >= 78);
  } finally {
    await app.close();
  }
  process.exit(failed ? 1 : 0);
})();
