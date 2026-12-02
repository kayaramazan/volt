// Part1: A adds routes -> B sees; B edits body + toggles off -> A sees
import { connect, st, sleep, shot, clickText, volt } from './f3-lib';
import { openMocks, dlgText } from './f3-mlib';
const colId = async (p: any) => { const s = st(); const l: any[] = (await volt(p, 'collection:list', { workspaceId: s.ws.id })).v; return l.find((c) => c.name === 'Col'); };
const mocksOf = async (p: any) => ((await colId(p)).mocks ?? []).map((m: any) => `${m.name}|${m.method} ${m.pathPattern}|en=${m.enabled}|${m.status}|${(m.body ?? '').slice(0, 30)}`);
(async () => { const a = await connect('A'), b = await connect('B'); const pa = a.page, pb = b.page;
  await pa.keyboard.press('Escape'); await sleep(300);
  await openMocks(pa);
  const inputs = pa.locator('[role=dialog] input[type=text], [role=dialog] input:not([type])');
  // mock 1 already created (New mock) on A earlier; fill name/path
  const fields = async () => (await pa.locator('[role=dialog] input:not([type=checkbox])').all());
  let f = await fields(); await f[0].fill('Hello A'); await f[2].fill('/hello'); await sleep(900);
  await clickText(pa, /New mock/, '[role=dialog] button:not([title])'); await sleep(500);
  f = await fields(); console.log('inputs', f.length);
  await f[0].fill('Second'); await f[2].fill('/second'); await sleep(900);
  console.log('A mocks', await mocksOf(pa)); await shot(pa, 'm3-A-two-mocks');
  await pa.keyboard.press('Escape'); await sleep(8000);
  console.log('B mocks (after sync)', await mocksOf(pb));
  await openMocks(pb); console.log('B dialog:', (await dlgText(pb)).replace(/\n+/g, ' / ').slice(0, 300)); await shot(pb, 'm3-B-sees-A-mocks');
  // B edits body of selected mock via CodeMirror, toggles second off
  await pb.locator('[role=dialog] .cm-content').first().click(); await pb.keyboard.press('Meta+a'); await pb.keyboard.type('{"edited":"by B"}'); await sleep(900);
  await pb.locator('[role=dialog] input[type=checkbox]').nth(1).evaluate((e: HTMLElement) => e.click()); await sleep(900);
  console.log('B mocks after edit', await mocksOf(pb)); await shot(pb, 'm3-B-edited');
  await pb.keyboard.press('Escape'); await sleep(8000);
  console.log('A mocks after B edit', await mocksOf(pa));
  await openMocks(pa); await shot(pa, 'm3-A-sees-B-edit'); console.log('A dialog:', (await dlgText(pa)).replace(/\n+/g, ' / ').slice(0, 300)); await pa.keyboard.press('Escape');
  await a.browser.close(); await b.browser.close(); })();
