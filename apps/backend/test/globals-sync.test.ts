// F3-00 / F3-01: per-workspace globals through the registry path, two
// clients against the throwaway database (docs/decisions/F3.md).
import { describe, it, expect, beforeEach, afterAll } from 'vitest';
import { prisma, TeamRole } from '@volt/db';
import { randomUUID } from 'node:crypto';

import {
  GLOBALS_MAX_VARIABLES,
  SYNC_VERSION,
  type FetchedChange,
  type SyncPushInput,
} from '@volt/shared';
import { SyncService } from '../src/sync/sync.service';
import { ChangeHistoryService } from '../src/sync/change-history.service';
import { SyncStreamService } from '../src/sync/sync-stream.service';
import { SyncController } from '../src/sync/sync.controller';
import { WorkspaceService } from '../src/workspace/workspace.service';
import { TeamService } from '../src/team/team.service';
import { MailService } from '../src/mail/mail.service';
import { AppError } from '../src/common/app.error';
import type { RequestUser } from '../src/common/decorators/current-user.decorator';
import { dbTestsEnabled } from './db-guard';
// Desktop modules that run on node:sqlite (no Electron): used as the "client"
// half of the two-client tests below.
import {
  WORKSPACE_GLOBALS_DDL,
  effectiveGlobals,
  readWorkspaceGlobals,
  saveWorkspaceGlobals,
  setLocalGlobal,
} from '../../desktop/electron/core/db/globals';
import { CHAIN_BOARDS_DDL } from '../../desktop/electron/core/db/chain-boards';
import { migrateWorkspaceRole } from '../../desktop/electron/core/db/readonly';
import { VARIABLE_LOCAL_DDL } from '../../desktop/electron/core/db/variable-local';
import { ackDoc, applyPulledDoc, listDirtyDocs } from '../../desktop/electron/core/sync/registry';

async function expectAppError(p: Promise<unknown>, code: string, status: number) {
  let caught: unknown;
  try {
    await p;
  } catch (e) {
    caught = e;
  }
  expect(caught).toBeInstanceOf(AppError);
  expect((caught as AppError).code).toBe(code);
  expect((caught as AppError).status).toBe(status);
}

// DB-backed: only runs under `pnpm test:db` (throwaway container).
describe.skipIf(!dbTestsEnabled())('F3-01 globals sync', () => {
  const streams = new SyncStreamService();
  const sync = new SyncService(streams);
  const workspaces = new WorkspaceService(new TeamService(MailService.disabled()));
  const ctl = new SyncController(sync, streams, workspaces);

  let alice: RequestUser; // editor, client A
  let bob: RequestUser; // editor, client B
  let viewer: RequestUser;
  let wsId: string;
  let otherWsId: string;

  const mkUser = async (email: string, name: string): Promise<RequestUser> => {
    const u = await prisma.user.create({ data: { email, passwordHash: 'x', name } });
    return { id: u.id, email: u.email, name: u.name };
  };
  const push = (user: RequestUser, base: string, changes: SyncPushInput['changes'], ws = wsId) =>
    ctl.push(user, { workspaceId: ws, baseRevision: base, changes } as SyncPushInput);
  const globals = (variables: unknown, rowId = wsId) => ({
    op: 'upsert' as const,
    table: 'globals' as const,
    rowId,
    data: { id: rowId, variables },
  });
  const envChange = (name: string) => {
    const id = randomUUID();
    return { op: 'upsert' as const, table: 'environment' as const, rowId: id, data: { id, name, variables: [] } };
  };
  const tablesOf = (changes: FetchedChange[]) => [...new Set(changes.map((c) => c.table))].sort();

  beforeEach(async () => {
    await prisma.$executeRawUnsafe('TRUNCATE users, teams, workspaces CASCADE');
    alice = await mkUser('a@volt.test', 'Alice');
    bob = await mkUser('b@volt.test', 'Bob');
    viewer = await mkUser('v@volt.test', 'Viewer');
    const team = await prisma.team.create({
      data: {
        name: 'T',
        ownerId: alice.id,
        members: {
          create: [
            { userId: alice.id, role: TeamRole.OWNER },
            { userId: bob.id, role: TeamRole.EDITOR },
            { userId: viewer.id, role: TeamRole.VIEWER },
          ],
        },
      },
    });
    wsId = (await prisma.workspace.create({ data: { name: 'WS', ownerTeamId: team.id } })).id;
    otherWsId = (await prisma.workspace.create({ data: { name: 'WS2', ownerTeamId: team.id } })).id;
  });

  afterAll(async () => {
    await prisma.$executeRawUnsafe('TRUNCATE users, teams, workspaces CASCADE');
    await prisma.$disconnect();
  });

  it('client A pushes globals, client B pulls them; a removed key and a row delete reach B too', async () => {
    const r1 = await push(alice, '0', [globals([{ key: 'host', value: 'team.test' }, { key: 'region', value: 'eu' }])]);
    expect(r1.applied).toEqual([{ table: 'globals', rowId: wsId, revision: '1' }]);

    const p1 = await ctl.pull(bob, wsId, '0', 'collection,request,environment,globals');
    expect(p1.syncVersion).toBe(SYNC_VERSION);
    expect(p1.changes).toEqual([
      {
        op: 'upsert',
        table: 'globals',
        rowId: wsId,
        revision: '1',
        data: { id: wsId, variables: [{ key: 'host', value: 'team.test' }, { key: 'region', value: 'eu' }] },
        // F4: last writer rides along in the pull.
        updatedBy: { id: alice.id, name: alice.name },
        updatedAt: expect.any(String),
      },
    ]);

    // B edits on top (last write wins, A's version stays in the change log).
    await push(bob, '1', [globals([{ key: 'host', value: 'team.test' }])]);
    const p2 = await ctl.pull(alice, wsId, '1', 'globals');
    expect(p2.changes.map((c) => (c.op === 'upsert' ? c.data.variables : null))).toEqual([
      [{ key: 'host', value: 'team.test' }],
    ]);
    const entries = await prisma.changeLog.findMany({ where: { workspaceId: wsId }, orderBy: { revision: 'asc' } });
    expect(entries.map((c) => [c.table, c.rowId, c.op])).toEqual([['globals', wsId, 'create'], ['globals', wsId, 'update']]);
    expect(await prisma.conflictLog.count()).toBe(0);

    await push(alice, '2', [{ op: 'delete', table: 'globals', rowId: wsId }]);
    const p3 = await ctl.pull(bob, wsId, '2', 'globals');
    expect(p3.changes).toEqual([
      { op: 'delete', table: 'globals', rowId: wsId, revision: '3', updatedBy: { id: alice.id, name: alice.name }, updatedAt: expect.any(String) },
    ]);

    // Restore (F4 history: the version A created) works on the registry table like on any other.
    const restored = await new ChangeHistoryService(sync).restore(alice.id, wsId, 'globals', wsId, '1');
    expect(restored.applied[0]).toMatchObject({ table: 'globals', rowId: wsId });
    const row = await prisma.workspaceGlobals.findUniqueOrThrow({ where: { id: wsId } });
    expect(row.deletedAt).toBeNull();
    expect(row.variables).toEqual([{ key: 'host', value: 'team.test' }, { key: 'region', value: 'eu' }]);
  });

  it('the same name in two workspaces stays independent', async () => {
    await push(alice, '0', [globals([{ key: 'host', value: 'one' }])]);
    await push(alice, '0', [globals([{ key: 'host', value: 'two' }], otherWsId)], otherWsId);
    const a = await ctl.pull(bob, wsId, '0', 'globals');
    const b = await ctl.pull(bob, otherWsId, '0', 'globals');
    expect(a.changes.map((c) => c.rowId)).toEqual([wsId]);
    expect(b.changes.map((c) => (c.op === 'upsert' ? c.data.variables : null))).toEqual([[{ key: 'host', value: 'two' }]]);
  });

  it('viewer push of globals → 403 TEAM_VIEWER_READ_ONLY, nothing written', async () => {
    await expectAppError(push(viewer, '0', [globals([{ key: 'k', value: 'v' }])]), 'TEAM_VIEWER_READ_ONLY', 403);
    expect(await prisma.workspaceGlobals.count()).toBe(0);
    // Viewers can still pull them.
    await push(alice, '0', [globals([{ key: 'k', value: 'v' }])]);
    expect((await ctl.pull(viewer, wsId, '0', 'globals')).changes).toHaveLength(1);
  });

  it('a pull without `tables` (old desktop) returns only the legacy tables', async () => {
    await push(alice, '0', [envChange('Dev'), globals([{ key: 'k', value: 'v' }])]);
    const legacy = await ctl.pull(bob, wsId, '0');
    expect(tablesOf(legacy.changes)).toEqual(['environment']);
    expect(legacy.currentRevision).toBe('2');
    const all = await ctl.pull(bob, wsId, '0', 'collection,request,environment,globals');
    expect(tablesOf(all.changes)).toEqual(['environment', 'globals']);
    // Revision order is kept across tables.
    expect(all.changes.map((c) => c.revision)).toEqual(['1', '2']);
    // Only the asked-for tables.
    expect(tablesOf((await ctl.pull(bob, wsId, '0', 'globals')).changes)).toEqual(['globals']);
  });

  it('an unknown table in `tables` is a 400', async () => {
    await expect(ctl.pull(bob, wsId, '0', 'globals,secrets')).rejects.toMatchObject({ name: 'ZodError' });
  });

  it('invalid or oversized globals payloads → 400 VALIDATION_ERROR, nothing written', async () => {
    const tooMany = Array.from({ length: GLOBALS_MAX_VARIABLES + 1 }, (_, i) => ({ key: `k${i}`, value: 'v' }));
    const tooBig = Array.from({ length: 30 }, (_, i) => ({ key: `k${i}`, value: 'x'.repeat(9_000) }));
    for (const bad of ['nope', [{ value: 'no key' }], [{ key: 'k', value: 5 }], tooMany, tooBig]) {
      await expectAppError(push(alice, '0', [globals(bad)]), 'VALIDATION_ERROR', 400);
    }
    expect(await prisma.workspaceGlobals.count()).toBe(0);
    expect((await prisma.workspace.findUniqueOrThrow({ where: { id: wsId } })).currentRevision).toBe(0n);
  });

  it('rowId !== workspaceId is rejected (also a row id of another workspace)', async () => {
    await expectAppError(push(alice, '0', [globals([], randomUUID())]), 'VALIDATION_ERROR', 400);
    await expectAppError(push(alice, '0', [globals([], otherWsId)]), 'VALIDATION_ERROR', 400);
    expect(await prisma.workspaceGlobals.count()).toBe(0);
  });

  it('a secret value sent by a client is stored blank and never pulled', async () => {
    await push(alice, '0', [
      globals([
        { key: 'token', value: 'PLAINTEXT', secret: true, localValue: 'LOCAL' },
        { key: 'host', value: 'h', localValue: 'LOCAL2' },
      ]),
    ]);
    const row = await prisma.workspaceGlobals.findUniqueOrThrow({ where: { id: wsId } });
    expect(row.variables).toEqual([{ key: 'token', value: '', secret: true }, { key: 'host', value: 'h' }]);
    const pulled = JSON.stringify(await ctl.pull(bob, wsId, '0', 'globals'));
    expect(pulled).not.toMatch(/PLAINTEXT|LOCAL|localValue/);
  });

  it('an upsert without `variables` keeps the stored list', async () => {
    await push(alice, '0', [globals([{ key: 'k', value: 'v' }])]);
    await push(alice, '1', [{ op: 'upsert', table: 'globals', rowId: wsId, data: { id: wsId } }]);
    const row = await prisma.workspaceGlobals.findUniqueOrThrow({ where: { id: wsId } });
    expect(row.variables).toEqual([{ key: 'k', value: 'v' }]);
    expect(row.revision).toBe(2n);
  });
});

// ─────────────────────────────────────────────────────────
// Functional tester (F3-01): two real desktop SQLite clients (the app's own
// globals/registry code on node:sqlite) against the real backend + Postgres.
// ─────────────────────────────────────────────────────────
type Builtin = <T>(id: string) => T;
const builtin = (process as unknown as { getBuiltinModule: Builtin }).getBuiltinModule;
interface SqliteDb {
  exec(sql: string): unknown;
  prepare(sql: string): { all(...p: unknown[]): unknown[]; run(...p: unknown[]): unknown };
}
const { DatabaseSync } = builtin<{ DatabaseSync: new (f: string) => SqliteDb }>('node:sqlite');

describe.skipIf(!dbTestsEnabled())('F3-01 two clients end to end (functional tester)', () => {
  const streams = new SyncStreamService();
  const sync = new SyncService(streams);
  const workspaces = new WorkspaceService(new TeamService(MailService.disabled()));
  const ctl = new SyncController(sync, streams, workspaces);
  const TABLES = 'collection,request,environment,globals';
  const push = (user: RequestUser, base: string, changes: SyncPushInput['changes'], ws = wsId) =>
    ctl.push(user, { workspaceId: ws, baseRevision: base, changes } as SyncPushInput);
  const globals = (variables: unknown, rowId = wsId) => ({
    op: 'upsert' as const,
    table: 'globals' as const,
    rowId,
    data: { id: rowId, variables },
  });
  const envChange = (name: string) => {
    const id = randomUUID();
    return { op: 'upsert' as const, table: 'environment' as const, rowId: id, data: { id, name, variables: [] } };
  };

  let alice: RequestUser;
  let bob: RequestUser;
  let viewer: RequestUser;
  let wsId: string;
  let otherWsId: string;

  const mkUser = async (email: string, name: string): Promise<RequestUser> => {
    const u = await prisma.user.create({ data: { email, passwordHash: 'x', name } });
    return { id: u.id, email: u.email, name: u.name };
  };

  /** One desktop: its own SQLite file + the sync steps the engine performs. */
  class Device {
    db: SqliteDb;
    rev = '0';
    clock = 1000;
    bodies: string[] = [];
    conflicts: Array<{ previousState: { variables?: unknown } }> = [];
    constructor(
      public user: RequestUser,
      public ws: string,
      role: 'OWNER' | 'EDITOR' | 'VIEWER' = 'EDITOR',
    ) {
      this.db = new DatabaseSync(':memory:');
      this.db.exec(`
        CREATE TABLE app_state (key TEXT PRIMARY KEY, value TEXT NOT NULL);
        CREATE TABLE workspaces (id TEXT PRIMARY KEY, name TEXT NOT NULL, remote_revision TEXT NOT NULL DEFAULT '0',
          dirty INTEGER NOT NULL DEFAULT 0);
        CREATE TABLE collections (id TEXT PRIMARY KEY, workspace_id TEXT NOT NULL, dirty INTEGER NOT NULL DEFAULT 0,
          remote_revision TEXT NOT NULL DEFAULT '0');
        CREATE TABLE api_requests (id TEXT PRIMARY KEY, workspace_id TEXT NOT NULL, dirty INTEGER NOT NULL DEFAULT 0,
          remote_revision TEXT NOT NULL DEFAULT '0');
        CREATE TABLE environments (id TEXT PRIMARY KEY, workspace_id TEXT NOT NULL, dirty INTEGER NOT NULL DEFAULT 0,
          remote_revision TEXT NOT NULL DEFAULT '0');
      `);
      this.db.exec(WORKSPACE_GLOBALS_DDL);
      this.db.exec(CHAIN_BOARDS_DDL); // F3-02: registry table
      migrateWorkspaceRole(this.db as never);
      this.db.exec(VARIABLE_LOCAL_DDL);
      this.db.prepare(`INSERT INTO workspaces (id, name) VALUES (?, 'WS')`).run(ws);
      this.db.prepare(`UPDATE workspaces SET role = ? WHERE id = ?`).run(role, ws);
    }
    /** GlobalsModal save. */
    save(vars: unknown[]) {
      return saveWorkspaceGlobals(this.db, this.ws, vars, ++this.clock);
    }
    /** Push step of engine.ts: dirty rows -> wire -> ack. Returns the raw body. */
    async push(): Promise<'none' | 'ok'> {
      const docs = listDirtyDocs(this.db, this.ws);
      if (docs.length === 0) return 'none';
      const changes = docs.map(({ desc, row }) =>
        row.deleted_at
          ? { op: 'delete' as const, table: desc.table, rowId: row.id }
          : { op: 'upsert' as const, table: desc.table, rowId: row.id, data: desc.toWire(row) },
      );
      const body = { workspaceId: this.ws, baseRevision: this.rev, changes };
      this.bodies.push(JSON.stringify(body));
      const out = await ctl.push(this.user, body as SyncPushInput);
      for (const a of out.applied) {
        const row = docs.find((d) => d.row.id === a.rowId)!.row;
        ackDoc(this.db, { table: a.table, rowId: a.rowId, revision: a.revision, updatedAt: row.updated_at });
      }
      this.rev = out.newRevision;
      return 'ok';
    }
    /** Pull step: apply every change in one transaction; conflicts recorded. */
    async pull(tables: string | null = TABLES, since = this.rev, moveRevision = true) {
      const out = await ctl.pull(this.user, this.ws, since, tables ?? undefined);
      this.db.exec('BEGIN');
      for (const c of out.changes) {
        if (c.table === 'history') continue;
        const r = applyPulledDoc(this.db, this.ws, c, ++this.clock);
        if (r.conflict) this.conflicts.push(r.conflict as never);
      }
      this.db.exec('COMMIT');
      if (moveRevision) this.rev = out.currentRevision;
      return out;
    }
    /** Push, and on 409 pull then retry once (engine's flow). */
    async syncUp() {
      try {
        return await this.push();
      } catch (e) {
        if (!(e instanceof AppError) || e.status !== 409) throw e;
        await this.pull();
        return this.push();
      }
    }
    globals() {
      return effectiveGlobals(readWorkspaceGlobals(this.db, this.ws));
    }
    shared() {
      return readWorkspaceGlobals(this.db, this.ws).shared;
    }
    row() {
      return this.db.prepare(`SELECT * FROM workspace_globals WHERE id = ?`).all(this.ws)[0] as
        | { dirty: number; deleted_at: number | null; remote_revision: string }
        | undefined;
    }
  }

  beforeEach(async () => {
    await prisma.$executeRawUnsafe('TRUNCATE users, teams, workspaces CASCADE');
    alice = await mkUser('a@volt.test', 'Alice');
    bob = await mkUser('b@volt.test', 'Bob');
    viewer = await mkUser('v@volt.test', 'Viewer');
    const team = await prisma.team.create({
      data: {
        name: 'T',
        ownerId: alice.id,
        members: {
          create: [
            { userId: alice.id, role: TeamRole.OWNER },
            { userId: bob.id, role: TeamRole.EDITOR },
            { userId: viewer.id, role: TeamRole.VIEWER },
          ],
        },
      },
    });
    wsId = (await prisma.workspace.create({ data: { name: 'WS', ownerTeamId: team.id } })).id;
    otherWsId = (await prisma.workspace.create({ data: { name: 'WS2', ownerTeamId: team.id } })).id;
  });

  afterAll(async () => {
    await prisma.$executeRawUnsafe('TRUNCATE users, teams, workspaces CASCADE');
    await prisma.$disconnect();
  });

  it('A edits, B receives; B edits, A receives; a removed key and a deleted row propagate', async () => {
    const A = new Device(alice, wsId);
    const B = new Device(bob, wsId);
    expect(A.save([{ key: 'host', value: 'a.test' }, { key: 'region', value: 'eu' }])).toBe('shared');
    expect(await A.push()).toBe('ok');
    expect(A.row()).toMatchObject({ dirty: 0, remote_revision: '1' });
    await B.pull();
    expect(B.globals()).toEqual({ host: 'a.test', region: 'eu' });
    expect(B.row()).toMatchObject({ dirty: 0 });

    B.save([{ key: 'host', value: 'b.test' }, { key: 'region', value: 'eu' }, { key: 'extra', value: 'x' }]);
    await B.push();
    await A.pull();
    expect(A.globals()).toEqual({ host: 'b.test', region: 'eu', extra: 'x' });

    // delete of one key
    A.save([{ key: 'host', value: 'b.test' }, { key: 'extra', value: 'x' }]);
    await A.push();
    await B.pull();
    expect(B.globals()).toEqual({ host: 'b.test', extra: 'x' });

    // delete of the whole row (server side wire delete)
    await ctl.push(alice, { workspaceId: wsId, baseRevision: A.rev, changes: [{ op: 'delete', table: 'globals', rowId: wsId }] });
    await B.pull();
    expect(B.row()).toMatchObject({ dirty: 0 });
    expect(B.row()!.deleted_at).not.toBeNull();
    expect(B.globals()).toEqual({});
    // recreated afterwards: comes back as a live row, no duplicate
    await A.pull();
    A.save([{ key: 'again', value: '1' }]);
    await A.push();
    await B.pull();
    expect(B.globals()).toEqual({ again: '1' });
    expect(await prisma.workspaceGlobals.count()).toBe(1);
  });

  it('secrets: value in no push body, no Postgres column, no conflict_log; pull never wipes the local value', async () => {
    const A = new Device(alice, wsId);
    const B = new Device(bob, wsId);
    const SECRET = 'S3CR3T-ALICE-VALUE';
    const BSECRET = 'S3CR3T-BOB-VALUE';
    A.save([
      { key: 'token', value: SECRET, secret: true },
      { key: 'host', value: 'h.test' },
    ]);
    expect(A.globals()).toEqual({ token: SECRET, host: 'h.test' }); // owner keeps it locally
    await A.push();
    expect(A.bodies.join('')).not.toContain(SECRET);

    // Postgres: nothing anywhere in the row, nor in the conflict log
    const raw = await prisma.$queryRawUnsafe<Array<{ t: string }>>(`SELECT t::text AS t FROM workspace_globals t`);
    expect(raw).toHaveLength(1);
    expect(raw[0]!.t).not.toContain(SECRET);
    expect(raw[0]!.t).toMatch(/secret.{1,4}: true/);

    // B gets the key blank, sets its own value, then A edits something else
    await B.pull();
    expect(B.shared().find((v) => v.key === 'token')).toMatchObject({ value: '', secret: true });
    expect(B.globals().token).toBe(''); // no value on B yet
    B.save([
      { key: 'token', value: '', secret: true, localValue: BSECRET },
      { key: 'host', value: 'h.test' },
    ]);
    expect(B.row()!.dirty).toBe(0); // only a local value changed: nothing to push
    expect(await B.push()).toBe('none');
    A.save([
      { key: 'token', value: '', secret: true },
      { key: 'host', value: 'changed.test' },
    ]);
    await A.push(); // overwrites row -> conflict_log gets the previous state
    await B.pull();
    expect(B.globals()).toEqual({ token: BSECRET, host: 'changed.test' }); // B's secret survived the pull
    expect(A.globals().token).toBe(SECRET); // A's value untouched by everything

    const log = await prisma.$queryRawUnsafe<Array<{ n: bigint }>>(
      `SELECT (SELECT count(*) FROM conflict_log WHERE previous_state::text LIKE '%S3CR3T%')
            + (SELECT count(*) FROM change_log WHERE coalesce(before::text, '') LIKE '%S3CR3T%') AS n`,
    );
    expect(Number(log[0]!.n)).toBe(0);
    expect(await prisma.changeLog.count({ where: { workspaceId: wsId } })).toBeGreaterThan(0);
    for (const d of [A, B]) expect(d.bodies.join('')).not.toMatch(/S3CR3T/);
  });

  it('flipping a key to secret on A does not wipe B (plain shared value, or B own local value)', async () => {
    const A = new Device(alice, wsId);
    const B = new Device(bob, wsId);
    A.save([{ key: 'api', value: 'plain-shared' }, { key: 'own', value: 'plain2' }]);
    await A.push();
    await B.pull();
    // B has a device value for `own`, none for `api`
    B.save([{ key: 'api', value: 'plain-shared' }, { key: 'own', value: 'plain2', localValue: 'B-OWN' }]);
    expect(B.globals()).toEqual({ api: 'plain-shared', own: 'B-OWN' });

    A.save([{ key: 'api', value: 'plain-shared', secret: true }, { key: 'own', value: 'plain2', secret: true }]);
    await A.push();
    const pg = await prisma.workspaceGlobals.findUniqueOrThrow({ where: { id: wsId } });
    expect(JSON.stringify(pg.variables)).not.toContain('plain-shared');
    await B.pull();
    expect(B.shared()).toEqual([
      { key: 'api', value: '', secret: true },
      { key: 'own', value: '', secret: true },
    ]);
    expect(B.globals()).toEqual({ api: 'plain-shared', own: 'B-OWN' }); // nothing lost on B
    expect(A.globals()).toEqual({ api: 'plain-shared', own: 'plain2' });
  });

  it('viewer: server 403 on push of globals (upsert and delete); locally nothing dirty; device-only globals still resolve', async () => {
    const A = new Device(alice, wsId);
    A.save([{ key: 'host', value: 'team.test' }]);
    await A.push();

    const V = new Device(viewer, wsId, 'VIEWER');
    await V.pull();
    expect(V.globals()).toEqual({ host: 'team.test' });
    // cannot add / change / delete the shared list
    expect(() => V.save([{ key: 'host', value: 'team.test' }, { key: 'new', value: '1' }])).toThrow(/WORKSPACE_READ_ONLY/);
    expect(() => V.save([])).toThrow(/WORKSPACE_READ_ONLY/);
    expect(V.row()).toMatchObject({ dirty: 0 });
    expect(listDirtyDocs(V.db, wsId)).toHaveLength(0);
    expect(V.shared()).toEqual([{ key: 'host', value: 'team.test' }]);
    // raw write bypassing the app code is stopped by the trigger as well
    expect(() => V.db.prepare(`UPDATE workspace_globals SET variables = '[]', dirty = 1`).run()).toThrow(/WORKSPACE_READ_ONLY/);
    expect(() => V.db.prepare(`DELETE FROM workspace_globals`).run()).not.toThrow(); // delete is not a push path
    // ... and what a rogue client would push is refused by the server
    await expectAppError(
      ctl.push(viewer, { workspaceId: wsId, baseRevision: V.rev, changes: [{ op: 'upsert', table: 'globals', rowId: wsId, data: { id: wsId, variables: [] } }] } as SyncPushInput),
      'TEAM_VIEWER_READ_ONLY',
      403,
    );
    await expectAppError(
      ctl.push(viewer, { workspaceId: wsId, baseRevision: V.rev, changes: [{ op: 'delete', table: 'globals', rowId: wsId }] } as SyncPushInput),
      'TEAM_VIEWER_READ_ONLY',
      403,
    );
    const row = await prisma.workspaceGlobals.findUniqueOrThrow({ where: { id: wsId } });
    expect(row.deletedAt).toBeNull();
    expect(row.variables).toEqual([{ key: 'host', value: 'team.test' }]);

    // a viewer still has device-local globals (script / chain writes)
    const V2 = new Device(viewer, wsId, 'VIEWER');
    setLocalGlobal(V2.db, wsId, 'token', 'from-script');
    expect(V2.globals()).toEqual({ token: 'from-script' });
    expect(V2.row()).toBeUndefined();
  });

  it('simultaneous first creation on two devices: one row, 409 -> pull -> conflict (restorable) -> retry', async () => {
    const A = new Device(alice, wsId);
    const B = new Device(bob, wsId);
    A.save([{ key: 'a', value: '1' }]);
    B.save([{ key: 'b', value: '2' }]);
    await A.push();
    await expect(B.push()).rejects.toMatchObject({ status: 409, code: 'REVISION_CONFLICT' });
    expect(await prisma.workspaceGlobals.count()).toBe(1);

    // engine flow: pull -> the pulled row replaces B's dirty row, conflict recorded
    await B.pull();
    expect(B.conflicts).toHaveLength(1);
    expect(B.conflicts[0]!.previousState).toEqual({ id: wsId, variables: [{ key: 'b', value: '2' }] });
    expect(B.globals()).toEqual({ a: '1' });
    expect(B.row()).toMatchObject({ dirty: 0 });

    // Restore (handlers.ts conflict:restore -> saveGlobals(prev.variables)): dirty again, pushes, A receives
    B.save(B.conflicts[0]!.previousState.variables as unknown[]);
    expect(B.row()).toMatchObject({ dirty: 1 });
    await B.syncUp();
    await A.pull();
    expect(A.globals()).toEqual({ b: '2' });
    expect(await prisma.workspaceGlobals.count()).toBe(1);
  });

  it('truly concurrent first pushes of the same globals row from two clients: both resolve cleanly, one row', async () => {
    const mk = (variables: unknown[]) => [{ op: 'upsert' as const, table: 'globals' as const, rowId: wsId, data: { id: wsId, variables } }];
    const results = await Promise.allSettled([
      ctl.push(alice, { workspaceId: wsId, baseRevision: '0', changes: mk([{ key: 'a', value: '1' }]) } as SyncPushInput),
      ctl.push(bob, { workspaceId: wsId, baseRevision: '0', changes: mk([{ key: 'b', value: '2' }]) } as SyncPushInput),
    ]);
    const ok = results.filter((r) => r.status === 'fulfilled');
    const bad = results.filter((r) => r.status === 'rejected') as PromiseRejectedResult[];
    expect(ok).toHaveLength(1);
    expect(bad).toHaveLength(1);
    expect((bad[0]!.reason as AppError).code).toBe('REVISION_CONFLICT'); // not a unique-violation 500
    expect(await prisma.workspaceGlobals.count()).toBe(1);
  });

  it('409 -> pull -> retry works with globals in a mixed batch; a rejected batch is atomic', async () => {
    const A = new Device(alice, wsId);
    const B = new Device(bob, wsId);
    // B moves the revision on (an environment), A has a stale base and a mixed batch
    await push(bob, '0', [envChange('Dev')]);
    A.save([{ key: 'k', value: 'v' }]);
    const env = envChange('Mine');
    const mixed = (rev: string) => ({
      workspaceId: wsId,
      baseRevision: rev,
      changes: [env, { op: 'upsert' as const, table: 'globals' as const, rowId: wsId, data: { id: wsId, variables: [{ key: 'k', value: 'v' }] } }],
    });
    await expectAppError(ctl.push(alice, mixed('0') as SyncPushInput), 'REVISION_CONFLICT', 409);
    expect(await prisma.environment.count()).toBe(1); // nothing of the rejected batch
    expect(await prisma.workspaceGlobals.count()).toBe(0);
    await A.pull();
    const out = await ctl.push(alice, mixed(A.rev) as SyncPushInput);
    expect(out.applied.map((a) => a.table)).toEqual(['environment', 'globals']);
    await B.pull();
    expect(B.globals()).toEqual({ k: 'v' });

    // atomic: valid env + invalid globals -> 400, the env is not written either
    const before = (await prisma.workspace.findUniqueOrThrow({ where: { id: wsId } })).currentRevision;
    await expectAppError(
      push(alice, before.toString(), [envChange('Ghost'), globals([{ key: '', value: 'x' }])]),
      'VALIDATION_ERROR',
      400,
    );
    expect(await prisma.environment.count({ where: { name: 'Ghost' } })).toBe(0);
    expect((await prisma.workspace.findUniqueOrThrow({ where: { id: wsId } })).currentRevision).toBe(before);
    // ... and the next valid batch still goes through
    await push(alice, before.toString(), [envChange('Fine')]);
    expect(await prisma.environment.count({ where: { name: 'Fine' } })).toBe(1);
  });

  it('validation boundaries: exactly 500 variables ok, 501 not; secret as string rejected; value > 10000 rejected; delete of a missing row is a no-op', async () => {
    const mk = (n: number) => Array.from({ length: n }, (_, i) => ({ key: `k${i}`, value: 'v' }));
    await push(alice, '0', [globals(mk(GLOBALS_MAX_VARIABLES))]);
    expect((await prisma.workspaceGlobals.findUniqueOrThrow({ where: { id: wsId } })).variables).toHaveLength(500);
    await expectAppError(push(alice, '1', [globals(mk(501))]), 'VALIDATION_ERROR', 400);
    await expectAppError(push(alice, '1', [globals([{ key: 'k', value: 'v', secret: 'true' }])]), 'VALIDATION_ERROR', 400);
    await expectAppError(push(alice, '1', [globals([{ key: 'k', value: 'x'.repeat(10_001) }])]), 'VALIDATION_ERROR', 400);
    await expectAppError(
      push(alice, '1', [{ op: 'upsert', table: 'globals', rowId: wsId, data: null as never }]),
      'VALIDATION_ERROR',
      400,
    );
    // delete of a row id that does not exist / is another workspace's
    const r = await push(alice, '1', [
      { op: 'delete', table: 'globals', rowId: randomUUID() },
      { op: 'delete', table: 'globals', rowId: otherWsId },
    ]);
    expect(r.newRevision).toBe('3');
    expect((await prisma.workspaceGlobals.findUniqueOrThrow({ where: { id: wsId } })).deletedAt).toBeNull();
  });

  it('old desktop: pull without tables moves the revision past globals rows; the upgraded desktop only gets them via the backfill', async () => {
    const A = new Device(alice, wsId);
    A.save([{ key: 'host', value: 'team.test' }]);
    await push(bob, '0', [envChange('Dev')]);
    await A.pull(); // A sees rev 1, has no globals yet
    await A.push();
    // an old desktop (no `tables`) pulls everything: no globals rows, but currentRevision covers them
    const old = new Device(bob, wsId);
    const legacy = await old.pull(null);
    expect(legacy.changes.map((c) => c.table)).toEqual(['environment']);
    expect(legacy.currentRevision).toBe('2');
    expect(old.row()).toBeUndefined();
    // after it upgrades, the regular pull from its revision never sees the row ...
    const regular = await old.pull();
    expect(regular.changes).toHaveLength(0);
    expect(old.globals()).toEqual({});
    // ... the one-off backfill (since=0&tables=globals, revision not moved) does
    const rev = old.rev;
    await old.pull('globals', '0', false);
    expect(old.globals()).toEqual({ host: 'team.test' });
    expect(old.rev).toBe(rev);
    // old desktop pushing its legacy tables is unaffected by the globals row
    const out = await push(bob, old.rev, [envChange('Prod')]);
    expect(out.newRevision).toBe('3');
  });

  it('same key in two workspaces is independent end to end (values and device values)', async () => {
    const A1 = new Device(alice, wsId);
    const A2 = new Device(alice, otherWsId);
    A1.save([{ key: 'host', value: 'one' }]);
    A2.save([{ key: 'host', value: 'two' }]);
    await A1.push();
    await A2.push();
    const B1 = new Device(bob, wsId);
    const B2 = new Device(bob, otherWsId);
    await B1.pull();
    await B2.pull();
    expect(B1.globals()).toEqual({ host: 'one' });
    expect(B2.globals()).toEqual({ host: 'two' });
    setLocalGlobal(B1.db, wsId, 'host', 'mine');
    expect(B2.globals()).toEqual({ host: 'two' });
    // a row id of the other workspace pushed into this one is refused, nothing leaks across
    await expectAppError(push(alice, A1.rev, [globals([{ key: 'x', value: 'y' }], otherWsId)]), 'VALIDATION_ERROR', 400);
  });
});
