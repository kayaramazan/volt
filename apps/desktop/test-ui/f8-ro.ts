import './f8-env';
import { asUser, shot, sleep, text, closeAll, setTheme, click, volt, opens } from './f8-lib';
const who = process.argv[2] ?? 'OWN'; const wsName = process.argv[3] ?? 'Acme WS';
(async () => {
  const { page: p } = await asUser(who); await sleep(3000);
  if (wsName !== 'Acme WS') { await click(p, 'header button:has(svg.lucide-chevron-down), button:has-text("· Team")'); await sleep(500); await p.getByText(wsName, { exact: true }).last().evaluate((e: HTMLElement) => e.click()); await sleep(1500); }
  const t = await text(p); console.log(`== ${who} ${wsName}\n` + t.slice(0, 700).replace(/\n+/g, ' / '));
  console.log('badges:', await p.evaluate(() => [...document.querySelectorAll('[role=note], [title]')].filter((e) => /Read-only|Viewer|view-only/i.test((e as HTMLElement).innerText + (e.getAttribute('title') ?? ''))).map((e) => `${(e as HTMLElement).innerText}|${e.getAttribute('title')}`)));
  console.log('strips:', await p.evaluate(() => [...document.querySelectorAll('[role=status]')].map((e) => (e as HTMLElement).innerText)));
  await shot(p, `ro-${who}-${wsName.replace(/\W/g, '')}-light`);
  await setTheme(p, 'dark'); await sleep(1000); await shot(p, `ro-${who}-${wsName.replace(/\W/g, '')}-dark`);
  // try to add request
  await p.locator('button:has-text("Request")').first().evaluate((e: HTMLElement) => e.click()).catch(() => {}); await sleep(800);
  console.log('after + Request:', (await text(p)).slice(0, 300).replace(/\n+/g, ' / ')); console.log('hint:', await p.evaluate(() => [...document.querySelectorAll('[role=status],[role=alert],[data-toast],li')].map((e) => (e as HTMLElement).innerText).filter(Boolean).slice(0, 6)));
  await shot(p, `ro-${who}-${wsName.replace(/\W/g, '')}-add`);
  const nm = p.locator('input[placeholder="Get users"]'); if (await nm.count()) { await nm.fill('Blocked one'); await p.locator('button:has-text("Create")').last().evaluate((e: HTMLElement) => e.click()); await sleep(1200); console.log('after create body:', (await text(p)).replace(/\n+/g, ' / ').slice(0, 500)); await shot(p, `ro-${who}-${wsName.replace(/\W/g, '')}-create`); }
  process.exit(0);
})();
