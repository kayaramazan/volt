// F2 UI test backend: one throwaway postgres, two backend servers on it
// (plain = no SMTP, smtp = SMTP_URL -> local sink), plus the SMTP sink.
//   F2_SCRATCH=<dir> tsx test-ui/f2-backend.ts   (stays up; writes <dir>/f2-env.json)
import { spawn, type ChildProcess } from 'node:child_process';
import fs from 'node:fs';
import net from 'node:net';
import path from 'node:path';
import { startPg, migrate, run, freePort, backendDir } from '../../backend/scripts/pg-container';

const SCRATCH = process.env.F2_SCRATCH!;
const BUILD = path.join(backendDir, '.test-dist-f2ui');
const mails: any[] = [];
function sink(port: number) {
  net.createServer((s) => {
    let data = false, buf = '';
    s.write('220 sink ESMTP\r\n');
    let cur: any = { to: [] };
    s.on('data', (d) => {
      buf += d.toString();
      if (data) {
        if (buf.includes('\r\n.\r\n')) { cur.raw = buf.replace(/\r\n\.\r\n[\s\S]*$/, ''); mails.push(cur); fs.writeFileSync(path.join(SCRATCH, 'mails.json'), JSON.stringify(mails, null, 1)); cur = { to: [] }; data = false; buf = ''; s.write('250 ok\r\n'); }
        return;
      }
      let i; while ((i = buf.indexOf('\r\n')) >= 0) {
        const line = buf.slice(0, i); buf = buf.slice(i + 2);
        const u = line.toUpperCase();
        if (u.startsWith('EHLO') || u.startsWith('HELO')) s.write('250-sink\r\n250 8BITMIME\r\n');
        else if (u.startsWith('RCPT TO')) { cur.to.push(line.slice(8)); s.write('250 ok\r\n'); }
        else if (u.startsWith('DATA')) { data = true; s.write('354 go\r\n'); if (buf.length) { /* body already buffered */ } break; }
        else if (u.startsWith('QUIT')) { s.write('221 bye\r\n'); s.end(); }
        else s.write('250 ok\r\n');
      }
    });
    s.on('error', () => {});
  }).listen(port, '127.0.0.1');
}
(async () => {
  fs.mkdirSync(SCRATCH, { recursive: true });
  const pg = await startPg();
  await migrate(pg, 'ignore');
  const rc = await run('pnpm', ['exec', 'tsc', '-p', 'tsconfig.json', '--outDir', BUILD, '--incremental', 'false'], backendDir, process.env, 'ignore');
  if (rc !== 0) throw new Error('build failed');
  const smtpPort = await freePort(); sink(smtpPort);
  const servers: ChildProcess[] = [];
  const start = async (extra: Record<string, string>) => {
    const port = await freePort();
    const c = spawn('node', [path.join(BUILD, 'main.js')], { cwd: backendDir, stdio: 'ignore', env: { ...process.env, DATABASE_URL: pg.url, SESSION_SECRET: 'volt-ui-test-secret-not-for-production', PORT: String(port), NODE_ENV: 'development', CORS_ORIGINS: 'http://localhost:5173', ...extra } });
    servers.push(c);
    for (let i = 0; i < 150; i++) { try { if ((await fetch(`http://127.0.0.1:${port}/health`)).ok) return `http://127.0.0.1:${port}`; } catch {} await new Promise((r) => setTimeout(r, 200)); }
    throw new Error('backend timeout');
  };
  const plain = await start({});
  const smtp = await start({ SMTP_URL: `smtp://127.0.0.1:${smtpPort}`, MAIL_FROM: 'Chita <noreply@volt.test>', PUBLIC_URL: 'http://localhost:4000' });
  fs.writeFileSync(path.join(SCRATCH, 'f2-env.json'), JSON.stringify({ plain, smtp, smtpPort, pg: pg.url }));
  console.log('ready', plain, smtp);
  const stop = () => { servers.forEach((s) => s.kill('SIGKILL')); pg.stop(); fs.rmSync(BUILD, { recursive: true, force: true }); process.exit(0); };
  process.on('SIGINT', stop); process.on('SIGTERM', stop);
  await new Promise(() => {});
})().catch((e) => { console.error(e); process.exit(1); });
