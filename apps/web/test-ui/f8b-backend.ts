// F8b UI test backend on a throwaway postgres, fixed port 4000, SMTP sink,
// fake Polar preload. F8B_SCRATCH=<dir> tsx test-ui/f8b-backend.ts
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import net from 'node:net';
import path from 'node:path';
import { startPg, migrate, run, backendDir } from '../../backend/scripts/pg-container';

const SCRATCH = process.env.F8B_SCRATCH!;
const BUILD = path.join(backendDir, '.test-dist-f8bui');
const mails: any[] = [];
function sink(port: number) {
  net.createServer((s) => {
    let data = false, buf = ''; s.write('220 sink ESMTP\r\n'); let cur: any = { to: [] };
    s.on('data', (d) => {
      buf += d.toString();
      if (data) { if (buf.includes('\r\n.\r\n')) { cur.raw = buf.replace(/\r\n\.\r\n[\s\S]*$/, ''); mails.push(cur); fs.writeFileSync(path.join(SCRATCH, 'mails.json'), JSON.stringify(mails, null, 1)); cur = { to: [] }; data = false; buf = ''; s.write('250 ok\r\n'); } return; }
      let i; while ((i = buf.indexOf('\r\n')) >= 0) {
        const line = buf.slice(0, i); buf = buf.slice(i + 2); const u = line.toUpperCase();
        if (u.startsWith('EHLO') || u.startsWith('HELO')) s.write('250-sink\r\n250 8BITMIME\r\n');
        else if (u.startsWith('RCPT TO')) { cur.to.push(line.slice(8)); s.write('250 ok\r\n'); }
        else if (u.startsWith('DATA')) { data = true; s.write('354 go\r\n'); break; }
        else if (u.startsWith('QUIT')) { s.write('221 bye\r\n'); s.end(); } else s.write('250 ok\r\n');
      }
    });
    s.on('error', () => {});
  }).listen(port, '127.0.0.1');
}
(async () => {
  fs.mkdirSync(SCRATCH, { recursive: true });
  const stateFile = path.join(SCRATCH, 'fake-polar.json');
  fs.writeFileSync(stateFile, JSON.stringify({ subs: {}, sessions: {}, calls: [] }));
  const pg = await startPg(); await migrate(pg, 'ignore');
  const rc = await run('pnpm', ['exec', 'tsc', '-p', 'tsconfig.json', '--outDir', BUILD, '--incremental', 'false'], backendDir, process.env, 'ignore');
  if (rc !== 0) throw new Error('build failed');
  const smtpPort = 4025; sink(smtpPort);
  const mk = (billing: boolean, port: number) => spawn('node', ['-r', path.resolve(__dirname, 'f8b-fake-polar.js'), path.join(BUILD, 'main.js')], {
    cwd: backendDir, stdio: 'ignore',
    env: { ...process.env, DATABASE_URL: pg.url, SESSION_SECRET: 'volt-ui-test-secret-not-for-production', PORT: String(port), NODE_ENV: 'development',
      CORS_ORIGINS: 'http://localhost:5173', WEB_ORIGINS: 'http://localhost:3101,http://localhost:3200', WEB_APP_URL: 'http://localhost:3200',
      SMTP_URL: `smtp://127.0.0.1:${smtpPort}`, MAIL_FROM: 'Chita <noreply@volt.test>', PUBLIC_URL: 'http://localhost:3200',
      BACKEND_BUILD: BUILD, FAKE_POLAR_STATE: stateFile,
      ...(billing ? { POLAR_ACCESS_TOKEN: 'polar_oat_fake', POLAR_PRODUCT_PRO_MONTHLY: 'prod_pm', POLAR_PRODUCT_PRO_YEARLY: 'prod_py', POLAR_PRODUCT_BUSINESS_MONTHLY: 'prod_bm', POLAR_PRODUCT_BUSINESS_YEARLY: 'prod_by' } : {}) },
  });
  const a = mk(true, 4000);
  const b = mk(false, 4001); // billing off: 503 STRIPE_NOT_CONFIGURED
  for (const port of [4000, 4001]) {
    let ok = false;
    for (let i = 0; i < 150 && !ok; i++) { try { ok = (await fetch(`http://127.0.0.1:${port}/health`)).ok; } catch {} if (!ok) await new Promise((r) => setTimeout(r, 200)); }
    if (!ok) throw new Error('backend timeout ' + port);
  }
  fs.writeFileSync(path.join(SCRATCH, 'f8b-env.json'), JSON.stringify({ api: 'http://127.0.0.1:4000/api', apiNoBilling: 'http://127.0.0.1:4001/api', pg: pg.url, stateFile }));
  console.log('ready');
  const stop = () => { a.kill('SIGKILL'); b.kill('SIGKILL'); pg.stop(); fs.rmSync(BUILD, { recursive: true, force: true }); process.exit(0); };
  process.on('SIGINT', stop); process.on('SIGTERM', stop);
  await new Promise(() => {});
})().catch((e) => { console.error(e); process.exit(1); });
