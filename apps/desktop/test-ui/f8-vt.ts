import './f8-env';
import { asUser, startApp, stopApp, shot, sleep, text, closeAll, click, volt, setSub, st, ud, connect, openSettings } from './f8-lib';
const s = st();
(async () => {
  setSub({ user: s.IND.id }, { plan: 'PRO', status: 'ACTIVE' });
  const name = 'F8-vt'; stopApp();
  const app = await startApp({ fresh: true, name }); let p = app.page;
  const { loginAs } = await import('./f8-lib'); await loginAs(p, 'IND'); await sleep(3000);
  const wl: any = (await volt(p, 'workspace:list')).v; const p4 = wl.personal.find((w: any) => w.name === 'P4'); console.log('P4', p4?.id, p4?.planReadOnly);
  const col: any = (await volt(p, 'collection:create', { workspaceId: p4.id, name: 'ColVT', parentId: null })).v; console.log('col', col?.id);
  setSub({ user: s.IND.id }, { plan: 'PRO', status: 'UNPAID', graceDays: -2, paid: true });
  stopApp(); const app2 = await startApp({ name }); p = app2.page; await sleep(5000);
  console.log('ws list ro:', JSON.stringify(((await volt(p, 'workspace:list')).v as any).personal.map((w: any) => [w.name, w.planReadOnly])));
  // select P4
  await click(p, 'header button:has(svg.lucide-chevron-down)'); await sleep(500); await p.getByText('P4', { exact: true }).last().evaluate((e: HTMLElement) => e.click()); await sleep(1500);
  console.log('IPC write error:', JSON.stringify(await volt(p, 'collection:update', { id: col.id, patch: { mocks: [{ id: 'm1', method: 'GET', path: '/x', status: 200, body: '', headers: [], enabled: true }] } })));
  console.log('IPC create req:', JSON.stringify(await volt(p, 'apiRequest:create', { workspaceId: p4.id, collectionId: col.id, name: 'x', method: 'GET', url: 'http://x' })));
  // mocks modal via collection context menu
  await p.locator('text=ColVT').first().click({ button: 'right' }).catch(() => {}); await sleep(600); await shot(p, 'vt-ctx');
  const mk = p.getByText('Mocks…'); console.log('mocks menu items', await mk.count());
  if (await mk.count()) { await mk.first().evaluate((e: HTMLElement) => e.click()); await sleep(900); console.log((await text(p)).replace(/\n+/g, ' / ').slice(0, 700)); await shot(p, 'vt-mocks-modal-light'); }
  // MCP
  const port = (await text(p)).length; // placeholder
  process.exit(0);
})();
