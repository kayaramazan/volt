// Re-test 8: duplicate collection with secret var + local value (A). tsx test-ui/f1-rt8.ts
import { connect, volt, state, sleep, shotDir } from './f1-lib';
(async () => {
  const st = state(); const { page, browser } = await connect('A');
  const ok = async (c: string, i: any) => { const r: any = await volt(page, c, i); if (!r.ok) throw new Error(c + ' ' + r.err); return r.v; };
  const col = await ok('collection:create', { workspaceId: st.ws.id, parentId: null, name: 'Secret Col' });
  await ok('collection:update', { id: col.id, variables: [{ key: 'tok', value: 'LOCAL-A-VALUE', secret: true, enabled: true }, { key: 'plain', value: 'p1', enabled: true }] });
  const get = async (id: string) => (await ok('collection:list', { workspaceId: st.ws.id })).find((c: any) => c.id === id);
  console.log('source vars:', JSON.stringify((await get(col.id)).variables));
  const dup = await ok('collection:duplicate', { id: col.id });
  console.log('dup id', dup.id, 'name', dup.name);
  await page.reload(); await sleep(1500);
  const d = await get(dup.id); console.log('copy vars after open:', JSON.stringify(d.variables));
  // save its variables (as the editor would: same array back)
  await ok('collection:update', { id: dup.id, variables: d.variables }); await sleep(500);
  const d2 = await get(dup.id); console.log('copy vars after save:', JSON.stringify(d2.variables));
  // UI visual: copy in sidebar
  await page.keyboard.press('Escape'); await page.screenshot({ path: shotDir('f1-rt') + '/8-dup.png' });
  console.log('src still:', JSON.stringify((await get(col.id)).variables));
  await browser.close();
})();
