import { connect, sleep, shot, clickText } from './f3-lib';
import { dlgText } from './f3-mlib';
(async () => { const a = await connect('A'); const p = a.page;
  await clickText(p, /New mock/, '[role=dialog] button'); await sleep(500);
  console.log(await p.evaluate(() => [...document.querySelectorAll('[role=dialog] button, [role=dialog] input, [role=dialog] textarea, [role=dialog] select')].map((e: any, i) => `${i} ${e.tagName}|${e.innerText?.trim()}|${e.getAttribute('aria-label')}|${e.placeholder ?? ''}|${e.value ?? ''}|${e.title}`)));
  await shot(p, 'm2-A-dialog-new');
  await a.browser.close(); })();
