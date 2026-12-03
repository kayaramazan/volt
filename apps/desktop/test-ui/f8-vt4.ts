import './f8-env';
import { startApp, stopApp, shot, sleep, text, click, volt, setTheme } from './f8-lib';
(async () => {
  stopApp(); const app = await startApp({ name: 'F8-vt' }); const p = app.page; await sleep(5000);
  await click(p, 'header button:has(svg.lucide-chevron-down)'); await sleep(500); await p.getByText('P4', { exact: true }).last().evaluate((e: HTMLElement) => e.click()); await sleep(1500);
  await p.evaluate(() => { const el = [...document.querySelectorAll('span,div,p')].find((e) => (e as HTMLElement).innerText === 'ColVT' && e.children.length === 0) as HTMLElement; const g = el.closest('.group')!; const mb = g.querySelector('button[aria-label="More actions"]') as HTMLElement; const r0 = mb.getBoundingClientRect(); const o = { bubbles: true, cancelable: true, clientX: r0.x + 3, clientY: r0.y + 3, button: 0, buttons: 1, pointerId: 1, isPrimary: true, pointerType: 'mouse', view: window } as any; mb.dispatchEvent(new PointerEvent('pointerdown', o)); mb.dispatchEvent(new MouseEvent('mousedown', o)); mb.dispatchEvent(new PointerEvent('pointerup', { ...o, buttons: 0 })); mb.dispatchEvent(new MouseEvent('mouseup', { ...o, buttons: 0 })); mb.dispatchEvent(new MouseEvent('click', { ...o, buttons: 0 })); });
  await sleep(600); await p.getByText(/^Mocks…/).first().evaluate((e: HTMLElement) => e.click()); await sleep(900);
  console.log((await text(p)).replace(/\n+/g, ' / ').slice(-500)); await shot(p, 'vt-mocks-ro');
  // try clicking New mock / Add
  const add = p.locator('button:has-text("New mock"), button:has-text("Add")').first(); if (await add.count()) { await add.evaluate((e: HTMLElement) => e.click()); await sleep(1500); console.log('after add:', (await text(p)).replace(/\n+/g, ' / ').slice(-300)); await shot(p, 'vt-mocks-ro-add'); console.log(await p.evaluate(() => [...document.querySelectorAll('[role=status],[role=alert]')].map((e) => (e as HTMLElement).innerText))); }
  process.exit(0); })();
