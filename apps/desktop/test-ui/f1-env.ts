// F1 UI verification: keep three app instances (A owner, B viewer, C stranger) alive on CDP ports 9401-9403.
//   VOLT_API_URL=... tsx test-ui/f1-env.ts <scratchDir>   (needs <scratchDir>/state.json from f1-setup.ts)
import fs from 'node:fs';
import path from 'node:path';
import { launch } from './launcher';
const scratch = process.argv[2]!;
const st = JSON.parse(fs.readFileSync(path.join(scratch, 'state.json'), 'utf8'));
(async () => {
  const apps: any[] = [];
  const who: Array<['A' | 'B' | 'C', number]> = [['A', 9401], ['B', 9402], ['C', 9403]];
  for (const [n, port] of who) {
    const dir = path.join(scratch, `ud-${n}`);
    fs.mkdirSync(dir, { recursive: true });
    const app = await launch({ userDataDir: dir, port, env: { VOLT_API_URL: st.api } });
    apps.push(app);
    await app.page.keyboard.press('Escape').catch(() => {});
    console.log(`${n} up pid=${app.pid} port=${port} startup=${Math.round(app.startupMs)}ms`);
  }
  fs.writeFileSync(path.join(scratch, 'env-ready'), String(Date.now()));
  process.on('SIGTERM', async () => { for (const a of apps) await a.close().catch(() => {}); process.exit(0); });
  await new Promise(() => undefined);
})().catch((e) => { console.error(e); process.exit(1); });
