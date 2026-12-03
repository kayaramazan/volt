import './f8-env';
import { connect, shot, sleep, text, click } from './f8-lib';
(async () => { const { page: p } = await connect();
  await click(p, 'button[title^="Switch chain"]'); await sleep(600); await shot(p, 'lim-chain-menu');
  console.log(await p.evaluate(() => [...document.querySelectorAll('[role=menu] *, [role=listbox] *')].map((b) => (b as HTMLElement).innerText).filter(Boolean).slice(0, 20)));
  const nc = p.getByText(/New chain/); console.log('newchain', await nc.count());
  if (await nc.count()) { await nc.first().evaluate((e: HTMLElement) => e.click()); await sleep(900); await shot(p, 'lim-chain-toast-light'); console.log('toasts:', await p.evaluate(() => [...document.querySelectorAll('[role=status],[role=alert],[class*=toast]')].map((e) => (e as HTMLElement).innerText))); }
  process.exit(0); })();
