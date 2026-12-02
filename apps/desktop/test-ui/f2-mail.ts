import fs from 'node:fs';
import { SCRATCH } from './f2-lib';
export function mails(): { to: string[]; raw: string }[] { try { return JSON.parse(fs.readFileSync(`${SCRATCH}/mails.json`, 'utf8')); } catch { return []; } }
export function tokenFor(kind: string, to?: string, nth = -1): string | undefined {
  const m = mails().filter((x) => !to || x.to.join().includes(to)).map((x) => x.raw.replace(/=\r?\n/g, '').replace(/=3D/g, '=')).filter((r) => new RegExp(`#${kind}/`).test(r));
  const r = nth < 0 ? m[m.length + nth] : m[nth]; return r?.match(new RegExp(`#${kind}/([A-Za-z0-9_-]{43})`))?.[1];
}
if (require.main === module) console.log(mails().map((m) => m.to.join() + ' ' + (m.raw.match(/Subject: .*/)?.[0] ?? '')));
