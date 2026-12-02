import { connect, sleep, shot, click, text } from './f3-lib';
(async () => { const { page, browser } = await connect((process.argv[2] ?? 'A') as any);
  console.log(await page.evaluate(() => { const v: any = (window as any).volt; const k = Object.keys(v).filter((x) => /chain|global/.test(x)); let w = 'n/a'; try { const o = v['chain:save']; v['chain:save'] = (...a: any[]) => o(...a); w = v['chain:save'] === o ? 'unchanged' : 'wrapped'; } catch (e: any) { w = 'err ' + e.message; } return JSON.stringify({ k, w, frozen: Object.isFrozen(v) }); }));
  await click(page, 'button:has-text("Chain")'); await sleep(800);
  console.log(await shot(page, 'probe-chain')); console.log((await text(page)).slice(0, 400));
  await browser.close(); })();
