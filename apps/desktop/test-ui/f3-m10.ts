import { connect, st, sleep, shot, volt } from './f3-lib';
import { openMocks } from './f3-mlib';
(async () => { const c = await connect('C'); const p = c.page; await openMocks(p);
  await p.locator('[role=dialog] .cm-content').first().click(); await p.keyboard.press('Meta+a'); await p.keyboard.type('HACKED'); await sleep(900);
  console.log('editor text', await p.locator('[role=dialog] .cm-content').first().innerText());
  console.log('db', (await volt(p, 'collection:list', { workspaceId: st().ws.id })).v.find((x: any) => x.name === 'Col').mocks.map((m: any) => m.body));
  await p.keyboard.press('Escape'); await c.browser.close(); })();
