import { connect, st, sleep, shot, text, volt, click } from './f3-lib';
import { dlgText, get } from './f3-mlib';
(async () => { const a = await connect('A'), b = await connect('B'); const pa = a.page;
  await pa.keyboard.press('Escape');
  await pa.evaluate(() => { const b = [...document.querySelectorAll('button')].find((x) => /^Mocks/.test(x.innerText.trim()) && !/Mocks…/.test(x.innerText)) as HTMLElement; b.click(); }); await sleep(600);
  console.log('SETTINGS A:', (await dlgText(pa)).replace(/\n+/g, ' / ')); await shot(pa, 'm6-A-settings-team');
  console.log(await pa.evaluate(() => [...document.querySelectorAll('[role=dialog] input,[role=dialog] button')].map((e: any) => `${e.tagName}|${e.innerText?.trim()}|${e.value ?? ''}`)));
  await a.browser.close(); await b.browser.close(); })();
