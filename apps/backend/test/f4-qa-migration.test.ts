// F4 functional QA: migration 20261220100000_change_log_f4 on a seeded
// PRE-F4 database. A second throwaway database is created on the test
// server and migrated with the real migrations minus the F4 one (real
// `prisma migrate deploy`), seeded, then F4 is applied (and re-applied).
// DB-backed: pnpm test:db.
import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { PrismaClient, prisma } from '@volt/db';
import { spawnSync } from 'node:child_process';
import { randomBytes, randomUUID } from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { dbTestsEnabled } from './db-guard';

const F4 = '20261220100000_change_log_f4';
const dbDir = path.resolve(__dirname, '../../../packages/db');
const F4_SQL = fs.readFileSync(path.join(dbDir, 'prisma/migrations', F4, 'migration.sql'), 'utf8');
const statements = (sql: string) =>
  sql
    .split('\n')
    .filter((l) => !l.trim().startsWith('--'))
    .join('\n')
    .split(';')
    .map((s) => s.trim())
    .filter(Boolean);

describe.skipIf(!dbTestsEnabled())('F4 QA: migration from a seeded pre-F4 database', () => {
  const dbName = `f4_mig_${randomBytes(4).toString('hex')}`;
  const url = (process.env.DATABASE_URL ?? '').replace(/\/[^/?]+(\?|$)/, `/${dbName}$1`);
  let old: PrismaClient;
  let tmp: string;
  const ids = { u1: randomUUID(), u2: randomUUID(), u3: randomUUID(), team: randomUUID(), wsT: randomUUID(), wsP: randomUUID() };

  const one = async <T>(sql: string): Promise<T> => (await old.$queryRawUnsafe<T[]>(sql))[0]!;
  const applyF4 = async () => {
    for (const s of statements(F4_SQL)) await old.$executeRawUnsafe(s);
  };
  /** Per-table digest of the pre-F4 columns (updated_by excluded), plus row counts. */
  const TABLES = ['users', 'teams', 'team_members', 'workspaces', 'collections', 'api_requests', 'environments', 'workspace_globals', 'chain_boards', 'conflict_log'];
  async function digest() {
    const out: Record<string, { n: number; md5: string }> = {};
    for (const t of TABLES) {
      out[t] = await one(`SELECT count(*)::int AS n, coalesce(md5(string_agg((to_jsonb(x) - 'updated_by')::text, '|' ORDER BY x.id)), '') AS md5 FROM "${t}" x`);
    }
    return out;
  }
  async function schemaOf(db: { $queryRawUnsafe: PrismaClient['$queryRawUnsafe'] }) {
    return db.$queryRawUnsafe<Array<{ c: string }>>(
      `SELECT table_name || '.' || column_name || ':' || data_type || ':' || is_nullable || ':' || coalesce(column_default, '') AS c
       FROM information_schema.columns WHERE table_schema = 'public' ORDER BY 1`,
    ).then((r) => r.map((x) => x.c));
  }
  const indexesOf = (db: { $queryRawUnsafe: PrismaClient['$queryRawUnsafe'] }) =>
    db.$queryRawUnsafe<Array<{ indexdef: string }>>(`SELECT indexdef FROM pg_indexes WHERE schemaname = 'public' ORDER BY indexname`).then((r) => r.map((x) => x.indexdef));

  beforeAll(async () => {
    await prisma.$executeRawUnsafe(`CREATE DATABASE "${dbName}"`);
    // real migrations, minus F4, in a scratch copy of the prisma dir
    tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'f4-mig-'));
    fs.cpSync(path.join(dbDir, 'prisma'), path.join(tmp, 'prisma'), { recursive: true, filter: (src) => !src.includes(F4) });
    const r = spawnSync('pnpm', ['exec', 'prisma', 'migrate', 'deploy', '--schema', path.join(tmp, 'prisma/schema.prisma')], {
      cwd: dbDir,
      env: { ...process.env, DATABASE_URL: url },
      encoding: 'utf8',
    });
    if (r.status !== 0) throw new Error(`pre-F4 migrate failed: ${r.stdout}\n${r.stderr}`);
    old = new PrismaClient({ datasourceUrl: url, log: ['error'] });

    // ── seed a pre-F4 database ──
    const q = (s: string) => old.$executeRawUnsafe(s);
    for (const [k, id] of [['u1', ids.u1], ['u2', ids.u2], ['u3', ids.u3]] as const) {
      await q(`INSERT INTO users (id, email, password_hash, name, updated_at) VALUES ('${id}', '${k}@volt.test', 'x', '${k}', now())`);
    }
    await q(`INSERT INTO teams (id, name, owner_id, updated_at) VALUES ('${ids.team}', 'T', '${ids.u1}', now())`);
    await q(`INSERT INTO team_members (id, team_id, user_id, role) VALUES (gen_random_uuid(), '${ids.team}', '${ids.u1}', 'OWNER'), (gen_random_uuid(), '${ids.team}', '${ids.u2}', 'EDITOR')`);
    await q(`INSERT INTO workspaces (id, name, owner_team_id, current_revision, updated_at) VALUES ('${ids.wsT}', 'WT', '${ids.team}', 400, now())`);
    await q(`INSERT INTO workspaces (id, name, owner_user_id, current_revision, updated_at) VALUES ('${ids.wsP}', 'WP', '${ids.u3}', 100, now())`);
    for (const ws of [ids.wsT, ids.wsP]) {
      await q(`INSERT INTO collections (id, workspace_id, name, revision, updated_at) SELECT gen_random_uuid(), '${ws}', 'c' || g, g, now() FROM generate_series(1, 20) g`);
      await q(`INSERT INTO api_requests (id, workspace_id, name, method, url, revision, updated_at, headers, body)
               SELECT gen_random_uuid(), '${ws}', 'r' || g, 'GET', 'https://x.test/' || g, 100 + g, now(), '[{"key":"A","value":"1"}]', '{"type":"json","content":"{}"}' FROM generate_series(1, 200) g`);
      await q(`INSERT INTO environments (id, workspace_id, name, revision, updated_at, variables) SELECT gen_random_uuid(), '${ws}', 'e' || g, 300 + g, now(), '[{"key":"k","value":"v","secret":false},{"key":"s","value":"","secret":true}]' FROM generate_series(1, 5) g`);
      await q(`INSERT INTO workspace_globals (id, workspace_id, variables, revision, updated_by, updated_at) VALUES (gen_random_uuid(), '${ws}', '[{"key":"g","value":"1","secret":false}]', 50, '${ids.u1}', now())`);
      await q(`INSERT INTO chain_boards (id, workspace_id, name, board, revision, updated_by, updated_at) VALUES (gen_random_uuid(), '${ws}', 'B', '{"nodes":[],"edges":[]}', 60, '${ids.u2}', now())`);
    }
    // 30 old conflict rows written by u2 (the RESTRICT FK in force)
    await q(`INSERT INTO conflict_log (id, workspace_id, "table", row_id, previous_state, overwritten_by)
             SELECT gen_random_uuid(), '${ids.wsT}', 'api_request', id, to_jsonb(r) , '${ids.u2}' FROM (SELECT * FROM api_requests WHERE workspace_id = '${ids.wsT}' LIMIT 30) r`);
  }, 120_000);

  afterAll(async () => {
    await old?.$disconnect();
    await prisma.$executeRawUnsafe(`DROP DATABASE IF EXISTS "${dbName}" WITH (FORCE)`);
    if (tmp) fs.rmSync(tmp, { recursive: true, force: true });
    await prisma.$disconnect();
  });

  it('seeded pre-F4 state: no change_log, no updated_by on the three tables, conflict_log FK RESTRICT + NOT NULL blocks deleting an author', async () => {
    expect((await one<{ n: number }>(`SELECT count(*)::int n FROM information_schema.tables WHERE table_name = 'change_log'`)).n).toBe(0);
    expect((await one<{ n: number }>(`SELECT count(*)::int n FROM information_schema.columns WHERE column_name = 'updated_by' AND table_name IN ('collections','api_requests','environments')`)).n).toBe(0);
    expect((await one<{ nullable: string }>(`SELECT is_nullable nullable FROM information_schema.columns WHERE table_name = 'conflict_log' AND column_name = 'overwritten_by'`)).nullable).toBe('NO');
    await expect(old.$executeRawUnsafe(`DELETE FROM users WHERE id = '${ids.u2}'`)).rejects.toThrow();
    expect((await one<{ n: number }>(`SELECT count(*)::int n FROM conflict_log`)).n).toBe(30);
  });

  let before: Awaited<ReturnType<typeof digest>>;
  it('applies cleanly; nothing is lost or changed in any existing table (counts and per-row digests over the old columns)', async () => {
    before = await digest();
    expect(before.api_requests!.n).toBe(400);
    await applyF4();
    expect(await digest()).toEqual(before);
    // new shape
    expect((await one<{ n: number }>(`SELECT count(*)::int n FROM change_log`)).n).toBe(0);
    const cols = await old.$queryRawUnsafe<Array<{ table_name: string; is_nullable: string; column_default: string | null; data_type: string }>>(
      `SELECT table_name, is_nullable, column_default, data_type FROM information_schema.columns WHERE column_name = 'updated_by' AND table_name IN ('collections','api_requests','environments')`,
    );
    expect(cols).toHaveLength(3);
    for (const c of cols) expect(c).toMatchObject({ is_nullable: 'YES', column_default: null, data_type: 'uuid' });
    expect((await one<{ n: number }>(`SELECT count(*)::int n FROM api_requests WHERE updated_by IS NOT NULL`)).n).toBe(0); // no backfill
    // registry tables keep the writer they already had
    expect((await one<{ n: number }>(`SELECT count(*)::int n FROM workspace_globals WHERE updated_by IS NOT NULL`)).n).toBe(2);
  });

  it('conflict_log: FK dropped, overwritten_by nullable, old rows intact; NULL author and a deleted author are accepted', async () => {
    expect((await one<{ n: number }>(`SELECT count(*)::int n FROM pg_constraint WHERE conname = 'conflict_log_overwritten_by_fkey'`)).n).toBe(0);
    expect((await one<{ nullable: string }>(`SELECT is_nullable nullable FROM information_schema.columns WHERE table_name = 'conflict_log' AND column_name = 'overwritten_by'`)).nullable).toBe('YES');
    expect((await one<{ n: number }>(`SELECT count(*)::int n FROM conflict_log WHERE overwritten_by = '${ids.u2}'`)).n).toBe(30);
    // old backend code (rollback) still writes conflict_log with a non-null author
    await old.$executeRawUnsafe(`INSERT INTO conflict_log (id, workspace_id, "table", row_id, previous_state, overwritten_by) VALUES (gen_random_uuid(), '${ids.wsT}', 'environment', gen_random_uuid(), '{}', '${ids.u1}')`);
    await old.$executeRawUnsafe(`DELETE FROM conflict_log WHERE "table" = 'environment'`);
    // the account that used to be undeletable can now be deleted (membership rows cascade), conflict rows stay
    await old.$executeRawUnsafe(`DELETE FROM users WHERE id = '${ids.u2}'`);
    expect((await one<{ n: number }>(`SELECT count(*)::int n FROM conflict_log WHERE overwritten_by = '${ids.u2}'`)).n).toBe(30);
    await old.$executeRawUnsafe(`UPDATE conflict_log SET overwritten_by = NULL WHERE id = (SELECT id FROM conflict_log LIMIT 1)`);
  });

  it('rerun twice more: no error, no data change, same schema and indexes', async () => {
    const snap = await digest();
    const schema1 = await schemaOf(old);
    const idx1 = await indexesOf(old);
    await applyF4();
    await applyF4();
    expect(await digest()).toEqual(snap);
    expect(await schemaOf(old)).toEqual(schema1);
    expect(await indexesOf(old)).toEqual(idx1);
    expect(idx1.filter((d) => d.includes('change_log'))).toHaveLength(3); // pkey + 2
  });

  it('an upgraded database is identical to a fresh `migrate deploy` of all migrations (columns, defaults, nullability, indexes)', async () => {
    const upgraded = await schemaOf(old);
    const fresh = await schemaOf(prisma);
    expect(upgraded).toEqual(fresh);
    const strip = (xs: string[]) => xs.map((d) => d.replace(/ON public\./, 'ON ')).sort();
    expect(strip(await indexesOf(old))).toEqual(strip(await indexesOf(prisma)));
  });

  it('the change_log workspace FK cascades (hard purge) and has no FK on actor_id', async () => {
    await old.$executeRawUnsafe(`INSERT INTO change_log (workspace_id, "table", row_id, revision, op, fields, omitted) VALUES ('${ids.wsP}', 'request', gen_random_uuid(), 1, 'create', '{}', '{}')`);
    const fks = await old.$queryRawUnsafe<Array<{ def: string }>>(`SELECT pg_get_constraintdef(oid) def FROM pg_constraint WHERE conrelid = 'change_log'::regclass AND contype = 'f'`);
    expect(fks.map((f) => f.def)).toEqual([expect.stringContaining('REFERENCES workspaces(id) ON UPDATE CASCADE ON DELETE CASCADE')]);
    await old.$executeRawUnsafe(`DELETE FROM workspaces WHERE id = '${ids.wsP}'`);
    expect((await one<{ n: number }>(`SELECT count(*)::int n FROM change_log`)).n).toBe(0);
  });
});
