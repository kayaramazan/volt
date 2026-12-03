import './f8-env';
import { connect, shot, sleep, text, volt, click, setTheme } from './f8-lib';
(async () => { const { page: p } = await connect(); const w1 = '3e9bb87e-5076-4769-b411-984225c8f441';
  for (let i = 0; i < 8; i++) await volt(p, 'chain:create', { workspaceId: w1, name: 'chain' + i });
  await p.reload(); await sleep(3000); await p.evaluate('window.__name=(f)=>f');
  await click(p, 'button[title="Request chain board"]'); await sleep(1200); await shot(p, 'lim-chain-board');
  console.log(await p.evaluate(() => [...document.querySelectorAll('button')].map((b) => (b.title || b.getAttribute('aria-label') || b.innerText).trim().slice(0, 30)).filter(Boolean).join(' | ')));
  process.exit(0); })();
