// F3-02: chain boards through the registry path, two clients against the
// throwaway database (docs/decisions/F3.md, "F3-02"). Clients are the real
// desktop modules on node:sqlite (chain-boards.ts + sync/registry.ts).
import { describe, it, expect, beforeEach, afterAll } from 'vitest';
import { prisma, TeamRole } from '@volt/db';
import { randomUUID } from 'node:crypto';

import { CHAIN_BOARD_MAX_NODES, SyncPullInput as SyncPullSchema, SyncPushInput as SyncPushSchema, type SyncPushInput } from '@volt/shared';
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
import {
  CHAIN_BOARDS_DDL,
  createChainBoard,
  deleteChainBoard,
  getChainBoard,
  listChainBoards,
  restoreChainBoard,
  saveChainBoard,
  setChainViewport,
  setChainBoardFolder,
} from '../../desktop/electron/core/db/chain-boards';
import { WORKSPACE_GLOBALS_DDL } from '../../desktop/electron/core/db/globals';
import { migrateWorkspaceRole } from '../../desktop/electron/core/db/readonly';
import { ackDoc, applyPulledDoc, listDirtyDocs, parkDoc } from '../../desktop/electron/core/sync/registry';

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

type Builtin = <T>(id: string) => T;
const builtin = (process as unknown as { getBuiltinModule: Builtin }).getBuiltinModule;
interface Db {
  exec(sql: string): unknown;
  prepare(sql: string): { all(...p: unknown[]): unknown[]; run(...p: unknown[]): unknown };
}
const { DatabaseSync } = builtin<{ DatabaseSync: new (file: string) => Db }>('node:sqlite');

const TABLES = 'collection,request,environment,globals,chain_board';
const node = (id: string, x = 0) => ({ id, requestId: `req-${id}`, x, y: 0, extracts: [] });
const board = (ids: string[]) => ({
  nodes: ids.map((id, i) => node(id, i * 350)),
  edges: ids.slice(1).map((id, i) => ({ id: `e-${id}`, source: ids[i]!, target: id })),
  stopOnFailure: true,
  failOnHttpError: true,
});

describe.skipIf(!dbTestsEnabled())('F3-02 chain board sync', () => {
  const streams = new SyncStreamService();
  const sync = new SyncService(streams);
  const history = new ChangeHistoryService(sync);
  const workspaces = new WorkspaceService(new TeamService(MailService.disabled()));
  const ctl = new SyncController(sync, streams, workspaces);

  let alice: RequestUser;
  let bob: RequestUser;
  let viewer: RequestUser;
  let wsId: string;

  const mkUser = async (email: string, name: string): Promise<RequestUser> => {
    const u = await prisma.user.create({ data: { email, passwordHash: 'x', name } });
    return { id: u.id, email: u.email, name: u.name };
  };
  const push = (user: RequestUser, base: string, changes: SyncPushInput['changes']) =>
    ctl.push(user, { workspaceId: wsId, baseRevision: base, changes } as SyncPushInput);
  const upsert = (rowId: string, data: Record<string, unknown>) => ({
    op: 'upsert' as const,
    table: 'chain_board' as const,
    rowId,
    data: { id: rowId, ...data },
  });

  /** A desktop: local SQLite + the engine's push/pull steps for registry tables. */
  class Device {
    db: Db;
    rev = '0';
    clock = 1_000;
    conflicts: Array<{ previousState: object }> = [];
    parked: string[] = [];
    constructor(
      public user: RequestUser,
      public ws: string,
      role: 'EDITOR' | 'VIEWER' = 'EDITOR',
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
      this.db.exec(CHAIN_BOARDS_DDL);
      migrateWorkspaceRole(this.db as never);
      this.db.prepare(`INSERT INTO workspaces (id, name) VALUES (?, 'WS')`).run(ws);
      this.db.prepare(`UPDATE workspaces SET role = ? WHERE id = ?`).run(role, ws);
    }
    create(name: string, ids: string[]) {
      return createChainBoard(this.db, { workspaceId: this.ws, name, board: board(ids) }, ++this.clock).id;
    }
    edit(id: string, patch: { name?: string; board?: unknown }) {
      const base = getChainBoard(this.db, id)!.updatedAt;
      return saveChainBoard(this.db, { id, ...patch, baseUpdatedAt: base }, ++this.clock);
    }
    get(id: string) {
      return getChainBoard(this.db, id);
    }
    dirty() {
      return listDirtyDocs(this.db, this.ws);
    }
    async push() {
      const docs = this.dirty();
      if (docs.length === 0) return null;
      const changes = docs.map(({ desc, row }) =>
        row.deleted_at
          ? { op: 'delete' as const, table: desc.table, rowId: row.id }
          : { op: 'upsert' as const, table: desc.table, rowId: row.id, data: desc.toWire(row) },
      );
      const body = JSON.stringify({ workspaceId: this.ws, baseRevision: this.rev, changes });
      let out;
      try {
        out = await ctl.push(this.user, JSON.parse(body) as SyncPushInput);
      } catch (e) {
        // The engine's rule: a row refused for a cap stays on this device, the rest is resent.
        const extra = (e as AppError).extra as { table?: string; rowId?: string } | undefined;
        if ((e as AppError).code === 'SYNC_ROW_LIMIT' && extra?.table && extra.rowId && parkDoc(this.db, this.ws, extra.table, extra.rowId)) {
          this.parked.push(extra.rowId);
          return this.push();
        }
        throw e;
      }
      for (const a of out.applied) {
        const row = docs.find((d) => d.row.id === a.rowId)!.row;
        ackDoc(this.db, { table: a.table, rowId: a.rowId, revision: a.revision, updatedAt: row.updated_at });
      }
      this.rev = out.newRevision;
      return body;
    }
    async pull(tables: string | undefined = TABLES) {
      const out = await ctl.pull(this.user, this.ws, this.rev, tables);
      this.db.exec('BEGIN');
      for (const c of out.changes) {
        const r = applyPulledDoc(this.db, this.ws, c, ++this.clock);
        if (r.conflict) this.conflicts.push(r.conflict);
      }
      this.db.exec('COMMIT');
      this.rev = out.currentRevision;
      return out;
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
  });

  afterAll(async () => {
    await prisma.$executeRawUnsafe('TRUNCATE users, teams, workspaces CASCADE');
    await prisma.$disconnect();
  });

  it('A creates and edits a board, B pulls it; B edits, A pulls; a delete propagates', async () => {
    const A = new Device(alice, wsId);
    const B = new Device(bob, wsId);
    const id = A.create('Login flow', ['n1', 'n2']);
    setChainViewport(A.db as never, id, { x: 10, y: 10, zoom: 2 });
    A.edit(id, { board: board(['n1', 'n2', 'n3']) });
    const body = (await A.push())!;
    expect(body).not.toMatch(/viewport|zoom|legacy/); // pan/zoom never leaves the device
    expect(A.dirty()).toHaveLength(0);

    await B.pull();
    expect(listChainBoards(B.db as never, wsId)).toEqual([
      expect.objectContaining({ id, name: 'Login flow', nodeCount: 3, edgeCount: 2 }),
    ]);
    expect(B.get(id)!.board).toEqual(board(['n1', 'n2', 'n3']));
    expect(B.get(id)!.viewport).toBeNull();

    // Only the changed row travels.
    B.create('Other', ['x']);
    await B.push();
    B.edit(id, { name: 'Login flow v2', board: board(['n1']) });
    const b2 = JSON.parse((await B.push())!) as { changes: Array<{ rowId: string }> };
    expect(b2.changes.map((c) => c.rowId)).toEqual([id]);

    await A.pull();
    expect(A.get(id)).toMatchObject({ name: 'Login flow v2', board: board(['n1']), viewport: { x: 10, y: 10, zoom: 2 } });
    expect(listChainBoards(A.db as never, wsId)).toHaveLength(2);

    deleteChainBoard(A.db as never, id, ++A.clock);
    await A.push();
    await B.pull();
    expect(B.get(id)).toBeNull();
    expect(listChainBoards(B.db as never, wsId).map((s) => s.name)).toEqual(['Other']);
  });

  it('an overwritten board lands in the change log (server) and conflict list (client) and restore brings it back', async () => {
    const A = new Device(alice, wsId);
    const B = new Device(bob, wsId);
    const id = A.create('Shared', ['a1']);
    await A.push();
    await B.pull();

    // Both edit; B pushes first; A's push is based on a stale revision (409), pulls, loses.
    B.edit(id, { board: board(['b1', 'b2']) });
    await B.push();
    A.edit(id, { name: 'Mine', board: board(['a1', 'a2']) });
    await expectAppError(A.push(), 'REVISION_CONFLICT', 409);
    await A.pull();
    expect(A.conflicts).toEqual([{ previousState: { id, name: 'Mine', board: board(['a1', 'a2']), folder: null } }]);
    expect(A.get(id)).toMatchObject({ name: 'Shared', board: board(['b1', 'b2']) });
    // Both clients see the same result.
    expect(B.get(id)!.board).toEqual(A.get(id)!.board);

    // Server side (F4): B's push overwrote A's pushed version; the change log keeps it.
    const logged = await prisma.changeLog.findMany({ where: { workspaceId: wsId, table: 'chain_board' }, orderBy: { revision: 'asc' } });
    expect(logged.map((l) => [l.op, l.actorId])).toEqual([['create', alice.id], ['update', bob.id]]);
    expect((logged[1]!.before as { board: unknown }).board).toEqual(board(['a1']));
    expect(await prisma.conflictLog.count()).toBe(0);

    // Desktop "Restore mine": the captured board comes back as a dirty edit and wins on push.
    restoreChainBoard(A.db as never, wsId, id, A.conflicts[0]!.previousState as { name: string; board: unknown }, ++A.clock);
    await A.push();
    await B.pull();
    expect(B.get(id)).toMatchObject({ name: 'Mine', board: board(['a1', 'a2']) });

    // Server restore from history works on the registry table too.
    const restored = await history.restore(alice.id, wsId, 'chain_board', id, logged[0]!.revision.toString());
    expect(restored.applied[0]).toMatchObject({ table: 'chain_board', rowId: id });
    const row = await prisma.chainBoard.findUniqueOrThrow({ where: { id } });
    expect(row.board).toEqual(board(['a1']));
  });

  it('viewer push of chain_board → 403, and locally a viewer cannot make a board dirty', async () => {
    const id = randomUUID();
    await expectAppError(push(viewer, '0', [upsert(id, { name: 'x', board: board([]) })]), 'TEAM_VIEWER_READ_ONLY', 403);
    await expectAppError(push(viewer, '0', [{ op: 'delete', table: 'chain_board', rowId: id }]), 'TEAM_VIEWER_READ_ONLY', 403);
    expect(await prisma.chainBoard.count()).toBe(0);

    const V = new Device(viewer, wsId, 'VIEWER');
    expect(() => V.create('nope', [])).toThrow(/WORKSPACE_READ_ONLY/);
    await push(alice, '0', [upsert(id, { name: 'Team', board: board(['n']) })]);
    await V.pull();
    expect(() => V.edit(id, { name: 'mine' })).toThrow(/WORKSPACE_READ_ONLY/);
    setChainViewport(V.db as never, id, { x: 1, y: 1, zoom: 1 }); // local, allowed
    expect(V.dirty()).toHaveLength(0);
  });

  it('oversize or invalid boards → 400 VALIDATION_ERROR, nothing written', async () => {
    const id = randomUUID();
    const many = Array.from({ length: CHAIN_BOARD_MAX_NODES + 1 }, (_, i) => `n${i}`);
    await expectAppError(push(alice, '0', [upsert(id, { name: 'big', board: board(many) })]), 'VALIDATION_ERROR', 400);
    const fat = { ...board(['n']), nodes: [{ ...node('n'), overrides: { body: { type: 'raw', content: 'x'.repeat(600 * 1024) } } }] };
    await expectAppError(push(alice, '0', [upsert(id, { name: 'fat', board: fat })]), 'VALIDATION_ERROR', 400);
    await expectAppError(push(alice, '0', [upsert(id, { name: 'bad', board: { nodes: 'no' } })]), 'VALIDATION_ERROR', 400);
    await expectAppError(push(alice, '0', [upsert(id, { name: '', board: board([]) })]), 'VALIDATION_ERROR', 400);
    expect(await prisma.chainBoard.count()).toBe(0);
  });

  it('UI-NAV-01 folder: push with it, push without keeps it, push null clears it, pull returns it', async () => {
    const id = randomUUID();
    const folderOf = async () => (await prisma.chainBoard.findUnique({ where: { id } }))!.folder;
    await push(alice, '0', [upsert(id, { name: 'C', board: board(['n']), folder: 'Auth' })]);
    expect(await folderOf()).toBe('Auth');
    const rev = (await ctl.pull(alice, wsId, '0', 'chain_board')).currentRevision;
    // An older desktop never sends `folder`: a rename must not clear it.
    await push(alice, rev, [upsert(id, { name: 'Renamed' })]);
    expect(await folderOf()).toBe('Auth');
    const pulled = await ctl.pull(bob, wsId, '0', 'chain_board');
    expect(pulled.changes[0]!.data).toMatchObject({ name: 'Renamed', folder: 'Auth' });
    const rev2 = pulled.currentRevision;
    await push(alice, rev2, [upsert(id, { folder: null })]);
    expect(await folderOf()).toBeNull();
    const last = await ctl.pull(bob, wsId, '0', 'chain_board');
    expect(last.changes[0]!.data).toMatchObject({ folder: null });
    await expectAppError(push(alice, last.currentRevision, [upsert(randomUUID(), { folder: ' ' })]), 'VALIDATION_ERROR', 400);
  });

  it('UI-NAV-01 folder: a device moves a chain, the other pulls the group', async () => {
    const A = new Device(alice, wsId);
    const B = new Device(bob, wsId);
    const id = A.create('Flow', ['n1']);
    await A.push();
    await B.pull();
    setChainBoardFolder(A.db as never, id, 'Auth', 5_000);
    await A.push();
    await B.pull();
    expect(listChainBoards(B.db as never, wsId)[0]!.folder).toBe('Auth');
  });

  it('a pull without `tables` (old desktop) returns no chain_board rows', async () => {
    await push(alice, '0', [upsert(randomUUID(), { name: 'C', board: board(['n']) })]);
    expect((await ctl.pull(bob, wsId, '0')).changes).toEqual([]);
    expect((await ctl.pull(bob, wsId, '0', 'chain_board')).changes.map((c) => c.table)).toEqual(['chain_board']);
    expect((await ctl.pull(bob, wsId, '0', 'globals')).changes).toEqual([]);
  });

  // ───────────────────────────────────────────────────────
  // Functional tester additions (F3-02)
  // ───────────────────────────────────────────────────────

  it('two truly concurrent pushes on the same base: exactly one wins, the other is a clean 409 (no constraint error), and a retry after a pull lands', async () => {
    for (let round = 0; round < 5; round++) {
      await prisma.chainBoard.deleteMany({});
      await prisma.workspace.update({ where: { id: wsId }, data: { currentRevision: 0n } });
      const same = randomUUID(); // both create the SAME board id: the nastiest case for unique constraints
      const [a, b] = await Promise.allSettled([
        push(alice, '0', [upsert(same, { name: 'A', board: board(['a']) }), upsert(randomUUID(), { name: 'A2', board: board(['x']) })]),
        push(bob, '0', [upsert(same, { name: 'B', board: board(['b']) }), upsert(randomUUID(), { name: 'B2', board: board(['y']) })]),
      ]);
      const ok = [a, b].filter((r) => r.status === 'fulfilled');
      const bad = [a, b].filter((r): r is PromiseRejectedResult => r.status === 'rejected');
      expect(ok).toHaveLength(1);
      expect(bad).toHaveLength(1);
      expect(bad[0]!.reason).toBeInstanceOf(AppError);
      expect((bad[0]!.reason as AppError).code).toBe('REVISION_CONFLICT');
      expect((bad[0]!.reason as AppError).status).toBe(409);
      expect(await prisma.chainBoard.count()).toBe(2); // only the winner's rows
    }
  });

  it('409 -> pull -> retry with a chain board in a mixed batch (collection + request + board): nothing lost, both versions in the log', async () => {
    const collId = randomUUID();
    const reqId = randomUUID();
    const boardId = randomUUID();
    const mixed = (name: string) => [
      { op: 'upsert' as const, table: 'collection' as const, rowId: collId, data: { id: collId, name: `C-${name}` } },
      { op: 'upsert' as const, table: 'request' as const, rowId: reqId, data: { id: reqId, collectionId: collId, name: `R-${name}`, method: 'GET', url: 'https://x' } },
      upsert(boardId, { name: `B-${name}`, board: board([name]) }),
    ];
    const A = new Device(alice, wsId);
    const B = new Device(bob, wsId);
    await push(alice, '0', mixed('alice'));
    A.rev = '3';
    // Bob is behind: his mixed push is rejected whole (409), then he pulls and retries.
    await expectAppError(push(bob, '0', mixed('bob')), 'REVISION_CONFLICT', 409);
    expect(await prisma.chainBoard.findUniqueOrThrow({ where: { id: boardId } })).toMatchObject({ name: 'B-alice' });
    await B.pull();
    expect(B.get(boardId)).toMatchObject({ name: 'B-alice' });
    const out = await push(bob, B.rev, mixed('bob'));
    expect(out.applied.map((a) => a.table)).toEqual(['collection', 'request', 'chain_board']);
    const row = await prisma.chainBoard.findUniqueOrThrow({ where: { id: boardId } });
    expect(row).toMatchObject({ name: 'B-bob' });
    expect(row.board).toEqual(board(['bob']));
    const log = await prisma.changeLog.findMany({ where: { workspaceId: wsId, table: 'chain_board' }, orderBy: { revision: 'asc' } });
    expect(log.map((l) => [l.op, l.actorId])).toEqual([['create', alice.id], ['update', bob.id]]);
    expect((log[1]!.before as { name: string }).name).toBe('B-alice');
  });

  it('server caps at the exact boundary: 300 nodes, 512 KB and a 200-char name are accepted, one more is a 400', async () => {
    const mk = (n: number) => board(Array.from({ length: n }, (_, i) => `n${i}`));
    const id300 = randomUUID();
    await push(alice, '0', [upsert(id300, { name: 'x'.repeat(200), board: mk(300) })]);
    expect((await prisma.chainBoard.findUniqueOrThrow({ where: { id: id300 } })).name).toHaveLength(200);
    await expectAppError(push(alice, '1', [upsert(randomUUID(), { name: 'x'.repeat(201), board: mk(1) })]), 'VALIDATION_ERROR', 400);
    await expectAppError(push(alice, '1', [upsert(randomUUID(), { name: 'ok', board: mk(301) })]), 'VALIDATION_ERROR', 400);

    const padded = (target: number) => {
      const mkb = (content: string) => ({
        nodes: [{ id: 'n1', requestId: 'r', x: 0, y: 0, extracts: [], overrides: { body: { type: 'raw', content } } }],
        edges: [],
        stopOnFailure: true,
        failOnHttpError: true,
      });
      const base = Buffer.byteLength(JSON.stringify(mkb('')));
      return mkb('x'.repeat(target - base));
    };
    const idMax = randomUUID();
    await push(alice, '1', [upsert(idMax, { name: 'max', board: padded(512 * 1024) })]);
    expect(await prisma.chainBoard.count({ where: { id: idMax } })).toBe(1);
    await expectAppError(push(alice, '2', [upsert(randomUUID(), { name: 'over', board: padded(512 * 1024 + 1) })]), 'VALIDATION_ERROR', 400);
    // A rejected change in a batch rejects the whole batch (nothing half applied).
    const good = randomUUID();
    await expectAppError(
      push(alice, '2', [upsert(good, { name: 'good', board: mk(1) }), upsert(randomUUID(), { name: 'bad', board: mk(301) })]),
      'VALIDATION_ERROR',
      400,
    );
    expect(await prisma.chainBoard.count({ where: { id: good } })).toBe(0);
    expect((await prisma.workspace.findUniqueOrThrow({ where: { id: wsId } })).currentRevision).toBe(2n);
  });

  it('F4 (replaces R3): the same user\'s saves coalesce into one entry; another user\'s overwrite or delete starts a new one, without the writer column; no conflict_log', async () => {
    const id = randomUUID();
    const cur = async () => (await prisma.workspace.findUniqueOrThrow({ where: { id: wsId } })).currentRevision.toString();
    const entries = () => prisma.changeLog.findMany({ where: { workspaceId: wsId, rowId: id }, orderBy: { revision: 'asc' } });
    await push(alice, '0', [upsert(id, { name: 'v1', board: board(['a']) })]);
    for (let i = 2; i <= 5; i++) await push(alice, await cur(), [upsert(id, { name: `v${i}`, board: board(['a', `${i}`]) })]);
    let e = await entries();
    expect(e.map((x) => x.op)).toEqual(['create', 'update']);
    expect(e[1]!.before).toMatchObject({ name: 'v1' }); // the older value wins
    expect([...e[1]!.fields].sort()).toEqual(['board', 'name']);
    expect((await prisma.chainBoard.findUniqueOrThrow({ where: { id } })).updatedBy).toBe(alice.id);

    await push(bob, await cur(), [upsert(id, { name: 'bob', board: board(['b']) })]);
    e = await entries();
    expect(e).toHaveLength(3);
    expect(e[2]).toMatchObject({ op: 'update', actorId: bob.id });
    expect(e[2]!.before).toMatchObject({ name: 'v5' });
    expect(e[2]!.before).not.toHaveProperty('updatedBy');

    await push(bob, await cur(), [{ op: 'delete', table: 'chain_board', rowId: id }]);
    e = await entries();
    expect(e.map((x) => x.op)).toEqual(['create', 'update', 'update', 'delete']);
    expect(await prisma.conflictLog.count()).toBe(0);
  });

  it('two devices whose union exceeds 200: the refused boards stay on the second device, the rest syncs; a freed slot lets one sync later', async () => {
    const a = new Device(alice, wsId);
    const b = new Device(bob, wsId);
    for (let i = 0; i < 120; i++) a.create(`A${i}`, []);
    const bIds: string[] = [];
    for (let i = 0; i < 100; i++) bIds.push(b.create(`B${i}`, [])); // offline: both stay under 200 locally
    await a.push();
    await b.pull();
    await b.push(); // must not throw: 80 land, 20 are parked one by one
    expect(b.parked).toHaveLength(20);
    expect(b.dirty()).toHaveLength(0);
    expect(await prisma.chainBoard.count({ where: { workspaceId: wsId, deletedAt: null } })).toBe(200);
    const kept = b.parked[0]!;
    expect(b.db.prepare(`SELECT dirty, remote_revision FROM chain_boards WHERE id = ?`).get(kept)).toEqual({ dirty: 0, remote_revision: '0' });
    // Still full: an edit of a parked board stays local (no push, no 400).
    b.edit(kept, { name: 'edited while full' });
    expect(b.dirty()).toHaveLength(0);
    // A teammate deletes a board; after the pull the next save syncs it.
    const victim = (await prisma.chainBoard.findFirstOrThrow({ where: { workspaceId: wsId, name: 'A0' } })).id;
    await a.pull();
    a.db.prepare(`UPDATE chain_boards SET deleted_at = 1, dirty = 1, updated_at = updated_at + 1 WHERE id = ?`).run(victim);
    await a.push();
    await b.pull();
    b.edit(kept, { name: 'now synced' });
    expect(b.dirty()).toHaveLength(1);
    await b.push();
    expect((await prisma.chainBoard.findUniqueOrThrow({ where: { id: kept } })).name).toBe('now synced');
    expect(await prisma.chainBoard.count({ where: { workspaceId: wsId, deletedAt: null } })).toBe(200);
  });

  it('the server caps live boards at 200 per workspace: the push that adds the 201st is a 400 and nothing of it lands; a delete frees a slot', async () => {
    const ids = Array.from({ length: 201 }, () => randomUUID());
    const changes = ids.map((id, i) => upsert(id, { name: `C${i}`, board: board([]) }));
    await push(alice, '0', changes.slice(0, 150));
    await push(alice, '150', changes.slice(150, 200));
    expect(await prisma.chainBoard.count({ where: { workspaceId: wsId } })).toBe(200);
    await expectAppError(push(alice, '200', [changes[200]!]), 'SYNC_ROW_LIMIT', 400);
    expect(await prisma.chainBoard.count({ where: { workspaceId: wsId } })).toBe(200);
    // Updating an existing board is not an addition.
    await push(alice, '200', [upsert(ids[0]!, { name: 'renamed', board: board([]) })]);
    // A delete frees a slot; re-creating (un-deleting) a deleted id counts again.
    await push(alice, '201', [{ op: 'delete', table: 'chain_board', rowId: ids[1]! }]);
    await push(alice, '202', [changes[200]!]);
    expect(await prisma.chainBoard.count({ where: { workspaceId: wsId, deletedAt: null } })).toBe(200);
    await expectAppError(push(alice, '203', [upsert(ids[1]!, { name: 'back', board: board([]) })]), 'SYNC_ROW_LIMIT', 400);
  });

  it('cap under concurrency: 199 live boards, two pushes on the same base each add one; exactly one lands (409 for the other), the retry after a pull is the 400, and the count is exactly 200', async () => {
    const ids = Array.from({ length: 199 }, () => randomUUID());
    const cur = async () => (await prisma.workspace.findUniqueOrThrow({ where: { id: wsId } })).currentRevision.toString();
    await push(alice, '0', ids.slice(0, 100).map((id, i) => upsert(id, { name: `C${i}`, board: board([]) })));
    await push(alice, await cur(), ids.slice(100).map((id, i) => upsert(id, { name: `D${i}`, board: board([]) })));
    const base = await cur();
    const [a, b] = await Promise.allSettled([
      push(alice, base, [upsert(randomUUID(), { name: 'A', board: board([]) })]),
      push(bob, base, [upsert(randomUUID(), { name: 'B', board: board([]) })]),
    ]);
    expect([a, b].filter((r) => r.status === 'fulfilled')).toHaveLength(1);
    const lost = [a, b].find((r): r is PromiseRejectedResult => r.status === 'rejected')!;
    expect((lost.reason as AppError).code).toBe('REVISION_CONFLICT');
    expect(await prisma.chainBoard.count({ where: { workspaceId: wsId, deletedAt: null } })).toBe(200);
    // The loser pulls and retries: now the cap answers, and nothing extra landed.
    const next = await cur();
    const retryUser = a.status === 'rejected' ? alice : bob;
    await expectAppError(push(retryUser, next, [upsert(randomUUID(), { name: 'late', board: board([]) })]), 'SYNC_ROW_LIMIT', 400);
    expect(await prisma.chainBoard.count({ where: { workspaceId: wsId, deletedAt: null } })).toBe(200);
  });

  it('cap inside one batch: 200 boards plus an update and a 201st new board in the same push reject the batch atomically (the update does not land either)', async () => {
    const ids = Array.from({ length: 200 }, () => randomUUID());
    const cur = async () => (await prisma.workspace.findUniqueOrThrow({ where: { id: wsId } })).currentRevision.toString();
    await push(alice, '0', ids.slice(0, 100).map((id, i) => upsert(id, { name: `C${i}`, board: board([]) })));
    await push(alice, await cur(), ids.slice(100).map((id, i) => upsert(id, { name: `D${i}`, board: board([]) })));
    await expectAppError(
      push(alice, await cur(), [upsert(ids[0]!, { name: 'renamed', board: board([]) }), upsert(randomUUID(), { name: 'x', board: board([]) })]),
      'SYNC_ROW_LIMIT',
      400,
    );
    expect((await prisma.chainBoard.findUniqueOrThrow({ where: { id: ids[0]! } })).name).toBe('C0');
    // A delete plus a new board in one batch fits: the delete frees the slot first.
    await push(alice, await cur(), [{ op: 'delete', table: 'chain_board', rowId: ids[1]! } as never, upsert(randomUUID(), { name: 'swap', board: board([]) })]);
    expect(await prisma.chainBoard.count({ where: { workspaceId: wsId, deletedAt: null } })).toBe(200);
  });

  it('real jsonb round trip: a device that pulls its own clean board back (since=0, keys reordered by Postgres at every level) keeps updated_at; a changed byte moves it', async () => {
    const a = new Device(alice, wsId);
    const rich = {
      nodes: [
        { id: 'n1', requestId: 'r1', x: 12.5, y: -3, extracts: [{ id: 'e1', path: 'data.token', variable: 'tok' }], zz: undefined },
        { id: 'n2', requestId: 'r2', x: 350, y: 0.1, extracts: [] },
      ],
      edges: [{ id: 'ed', source: 'n1', target: 'n2' }],
      stopOnFailure: false,
      failOnHttpError: true,
    };
    const id = a.create('Rich', ['seed']);
    a.edit(id, { board: JSON.parse(JSON.stringify(rich)) });
    await a.push();
    expect(a.dirty()).toHaveLength(0);
    const before = a.get(id)!;
    a.rev = '0'; // a backfill / full pull returns the row as Postgres stores it
    const out = await a.pull();
    expect(out.changes.some((c) => c.rowId === id)).toBe(true);
    const after = a.get(id)!;
    expect(after.updatedAt).toBe(before.updatedAt); // not moved: the open editor's base stays valid
    expect(JSON.stringify(after.board)).toBe(JSON.stringify(before.board)); // and the local key order is kept
    // The same pull on a second device installs the board once; pulling it again is a no-op for updated_at.
    const b = new Device(bob, wsId);
    await b.pull();
    const t = b.get(id)!.updatedAt;
    b.rev = '0';
    await b.pull();
    expect(b.get(id)!.updatedAt).toBe(t);
    // A real change (one coordinate) does move it.
    a.edit(id, { board: { ...rich, nodes: [{ ...rich.nodes[0]!, x: 13 }, rich.nodes[1]!] } });
    await a.push();
    b.rev = (await prisma.workspace.findUniqueOrThrow({ where: { id: wsId } })).currentRevision.toString();
    b.rev = '0';
    await b.pull();
    expect(b.get(id)!.updatedAt).toBeGreaterThan(t);
  });

  it('IDOR: a board id that lives in another workspace cannot be overwritten or deleted through this one', async () => {
    const team2 = await prisma.team.create({
      data: { name: 'T2', ownerId: bob.id, members: { create: [{ userId: bob.id, role: TeamRole.OWNER }, { userId: alice.id, role: TeamRole.EDITOR }] } },
    });
    const ws2 = (await prisma.workspace.create({ data: { name: 'WS2', ownerTeamId: team2.id } })).id;
    const victim = randomUUID();
    await ctl.push(bob, { workspaceId: ws2, baseRevision: '0', changes: [upsert(victim, { name: 'secret', board: board(['s']) })] } as SyncPushInput);
    await expectAppError(push(alice, '0', [upsert(victim, { name: 'pwned', board: board([]) })]), 'WORKSPACE_NOT_FOUND', 403);
    // A delete aimed at the foreign id is a no-op.
    await push(alice, '0', [{ op: 'delete', table: 'chain_board', rowId: victim }]);
    const row = await prisma.chainBoard.findUniqueOrThrow({ where: { id: victim } });
    expect(row).toMatchObject({ name: 'secret', workspaceId: ws2, deletedAt: null });
    // A pull of this workspace never returns the foreign board.
    expect((await ctl.pull(alice, wsId, '0', TABLES)).changes.map((c) => c.rowId)).not.toContain(victim);
  });

  it('request-level validation: non-uuid rowId and unknown tables are rejected before the service; pull tables are validated', () => {
    const Schema = SyncPushSchema;
    const Pull = SyncPullSchema;
    expect(Schema.safeParse({ workspaceId: wsId, baseRevision: '0', changes: [{ op: 'upsert', table: 'chain_board', rowId: 'not-a-uuid', data: {} }] }).success).toBe(false);
    expect(Pull.safeParse({ workspaceId: wsId, since: '0', tables: 'chain_board,bogus' }).success).toBe(false);
    expect(Pull.safeParse({ workspaceId: wsId, since: '0', tables: 'chain_board' }).success).toBe(true);
  });

  it('pull: syncVersion is 4, boards and legacy rows interleave in revision order, a deleted board comes back as a delete, backfill (since=0) returns every live board', async () => {
    const b1 = randomUUID();
    const b2 = randomUUID();
    const coll = randomUUID();
    await push(alice, '0', [
      upsert(b1, { name: 'one', board: board(['a']) }),
      { op: 'upsert', table: 'collection', rowId: coll, data: { id: coll, name: 'C' } },
      upsert(b2, { name: 'two', board: board(['b']) }),
    ]);
    await push(alice, '3', [{ op: 'delete', table: 'chain_board', rowId: b1 }]);
    const full = await ctl.pull(bob, wsId, '0', TABLES);
    expect((full as { syncVersion?: number }).syncVersion).toBe(4);
    expect(full.changes.map((c) => [c.table, c.op])).toEqual([
      ['collection', 'upsert'],
      ['chain_board', 'upsert'],
      ['chain_board', 'delete'],
    ]);
    const backfill = await ctl.pull(bob, wsId, '0', 'globals,chain_board');
    expect(backfill.changes.map((c) => [c.rowId, c.op])).toEqual([[b2, 'upsert'], [b1, 'delete']]);
    // Incremental pull from the middle only returns later rows.
    expect((await ctl.pull(bob, wsId, '3', TABLES)).changes.map((c) => c.op)).toEqual(['delete']);
  });

  it('a viewer can pull boards (read path) but cannot push them, alone or inside a mixed batch', async () => {
    const id = randomUUID();
    await push(alice, '0', [upsert(id, { name: 'T', board: board(['n']) })]);
    const pulled = await ctl.pull(viewer, wsId, '0', TABLES);
    expect(pulled.changes.map((c) => c.rowId)).toEqual([id]);
    await expectAppError(
      push(viewer, '1', [
        { op: 'upsert', table: 'collection', rowId: randomUUID(), data: { id: randomUUID(), name: 'x' } },
        upsert(randomUUID(), { name: 'v', board: board([]) }),
      ]),
      'TEAM_VIEWER_READ_ONLY',
      403,
    );
    expect(await prisma.chainBoard.count()).toBe(1);
    expect(await prisma.collection.count()).toBe(0);
  });

  it('end to end: edit while the other is offline, both sync: loser is in the conflict log, restore re-queues it and the second push converges both clients', async () => {
    const A = new Device(alice, wsId);
    const B = new Device(bob, wsId);
    const id = A.create('Shared', ['s0']);
    await A.push();
    await B.pull();
    // Both edit offline (positions travel: move a node on A).
    A.edit(id, { board: { ...board(['s0', 'a1']), nodes: board(['s0', 'a1']).nodes.map((n) => ({ ...n, x: n.x + 17, y: 99 })) } });
    B.edit(id, { name: 'Bob rename', board: board(['s0', 'b1', 'b2']) });
    await B.push(); // B is first
    await expectAppError(A.push(), 'REVISION_CONFLICT', 409);
    await A.pull(); // A loses whole-board LWW
    expect(A.get(id)).toMatchObject({ name: 'Bob rename', board: board(['s0', 'b1', 'b2']) });
    expect(A.conflicts).toHaveLength(1);
    const mine = A.conflicts[0]!.previousState as { name: string; board: { nodes: Array<{ x: number; y: number }> } };
    expect(mine.board.nodes[0]).toMatchObject({ x: 17, y: 99 }); // node positions travelled in the captured state
    // Restore on A, push, B pulls: both show A's version; B's was logged and A's push worked without a second 409.
    restoreChainBoard(A.db as never, wsId, id, mine, ++A.clock);
    expect(A.dirty()).toHaveLength(1);
    await A.push();
    await B.pull();
    expect(B.get(id)!.board).toEqual(A.get(id)!.board);
    expect(B.get(id)!.name).toBe('Shared');
    expect(B.conflicts).toEqual([]); // B had nothing unsynced
    expect(A.dirty()).toHaveLength(0);
    expect(B.dirty()).toHaveLength(0);
  });

  it('viewport never travels: pan/zoom on A leaves the row clean, B sees no change and the server row has no viewport', async () => {
    const A = new Device(alice, wsId);
    const B = new Device(bob, wsId);
    const id = A.create('V', ['n']);
    await A.push();
    await B.pull();
    const before = A.db.prepare(`SELECT updated_at, dirty FROM chain_boards WHERE id = ?`).all(id)[0];
    setChainViewport(A.db as never, id, { x: 500, y: 500, zoom: 3 });
    expect(A.db.prepare(`SELECT updated_at, dirty FROM chain_boards WHERE id = ?`).all(id)[0]).toEqual(before);
    expect(A.dirty()).toHaveLength(0);
    expect(await A.push()).toBeNull(); // no request at all
    const server = await prisma.chainBoard.findUniqueOrThrow({ where: { id } });
    expect(Object.keys(server).join()).not.toMatch(/viewport|zoom/);
    expect(JSON.stringify(server.board)).not.toMatch(/viewport|zoom/);
    expect(B.get(id)!.viewport).toBeNull();
  });
});
