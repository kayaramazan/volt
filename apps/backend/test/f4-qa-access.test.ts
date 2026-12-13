// F4 functional QA: who can read and restore history (IDOR across
// workspaces, teams and companies), restore semantics on every table, input
// validation, account deletion, pull compatibility. DB-backed: pnpm test:db.
import { describe, it, expect, beforeEach, afterAll } from 'vitest';
import { prisma, TeamRole, OrgRole, PlanTier, SubscriptionStatus } from '@volt/db';
import { randomUUID } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import path from 'node:path';

import { SyncPushInput as SyncPushInputSchema, RestoreRowInput, type SyncChange } from '@volt/shared';
import { SyncService } from '../src/sync/sync.service';
import { SyncStreamService } from '../src/sync/sync-stream.service';
import { SyncController } from '../src/sync/sync.controller';
import { ChangeHistoryService } from '../src/sync/change-history.service';
import { WorkspaceService } from '../src/workspace/workspace.service';
import { TeamService } from '../src/team/team.service';
import { UserService } from '../src/user/user.service';
import { MailService } from '../src/mail/mail.service';
import { GlobalExceptionFilter } from '../src/common/filters/global-exception.filter';
import { AppError } from '../src/common/app.error';
import type { RequestUser } from '../src/common/decorators/current-user.decorator';
import { dbTestsEnabled } from './db-guard';

const DAY = 86_400_000;
const filter = new GlobalExceptionFilter() as unknown as { toResponse(e: unknown): { status: number; body: { error: { code: string } } } };
/** HTTP status and code the real exception filter would answer with; null when the call succeeded. */
const httpOf = (p: Promise<unknown>) =>
  p.then(
    () => null,
    (e) => {
      const r = filter.toResponse(e);
      return { status: r.status, code: r.body.error.code };
    },
  );

describe.skipIf(!dbTestsEnabled())('F4 QA: access and restore', () => {
  const streams = new SyncStreamService();
  const sync = new SyncService(streams);
  const history = new ChangeHistoryService(sync);
  const workspaces = new WorkspaceService(new TeamService(MailService.disabled()));
  const ctl = new SyncController(sync, streams, workspaces, history);

  let alice: RequestUser; // owner + editor of WS-A (team A)
  let bob: RequestUser; // editor of WS-A
  let viewer: RequestUser; // viewer of WS-A
  let dave: RequestUser; // owner of WS-B (team B, other company)
  let eve: RequestUser; // editor of WS-A only
  let erin: RequestUser; // member of the company that owns WS-B, NOT a member of team B
  let wsA: string;
  let wsB: string;

  const mkUser = async (name: string): Promise<RequestUser> => {
    const u = await prisma.user.create({ data: { email: `${name.toLowerCase()}@volt.test`, passwordHash: 'x', name } });
    return { id: u.id, email: u.email, name: u.name };
  };
  const cur = async (ws: string) => (await prisma.workspace.findUniqueOrThrow({ where: { id: ws } })).currentRevision.toString();
  const push = async (u: RequestUser, ws: string, changes: SyncChange[]) =>
    ctl.push(u, { workspaceId: ws, baseRevision: await cur(ws), changes } as never);
  const req = (id: string, data: Record<string, unknown> = {}): SyncChange => ({
    op: 'upsert',
    table: 'request',
    rowId: id,
    data: { id, name: 'R', method: 'GET', url: 'u0', ...data },
  });
  const coll = (id: string, data: Record<string, unknown> = {}): SyncChange => ({ op: 'upsert', table: 'collection', rowId: id, data: { id, name: 'C', ...data } });
  const envr = (id: string, variables: unknown[] = [], name = 'E'): SyncChange => ({ op: 'upsert', table: 'environment', rowId: id, data: { id, name, variables } });
  const glob = (ws: string, variables: unknown[]): SyncChange => ({ op: 'upsert', table: 'globals', rowId: ws, data: { id: ws, variables } });
  const board = (id: string, name: string, nodes: string[]): SyncChange =>
    ({
      op: 'upsert',
      table: 'chain_board',
      rowId: id,
      data: {
        id,
        name,
        board: {
          nodes: nodes.map((n, i) => ({ id: n, requestId: `req-${n}`, x: i * 350, y: 0, extracts: [] })),
          edges: [],
          stopOnFailure: true,
          failOnHttpError: true,
        },
      },
    }) as SyncChange;
  const entries = (rowId: string) => prisma.changeLog.findMany({ where: { rowId }, orderBy: { revision: 'asc' } });
  // The controller's @Body ZodValidationPipe does not run in a direct call: apply the same schema.
  const restore = (u: RequestUser, ws: string, table: string, rowId: string, asOf: string | bigint, expectedRevision?: string) =>
    Promise.resolve().then(() =>
      ctl.historyRestore(u, RestoreRowInput.parse({ workspaceId: ws, table, rowId, asOf: asOf.toString(), ...(expectedRevision ? { expectedRevision } : {}) })),
    );

  beforeEach(async () => {
    await prisma.$executeRawUnsafe('TRUNCATE users, teams, workspaces, organizations, subscriptions, conflict_log, change_log CASCADE');
    alice = await mkUser('Alice');
    bob = await mkUser('Bob');
    viewer = await mkUser('Viewer');
    dave = await mkUser('Dave');
    eve = await mkUser('Eve');
    erin = await mkUser('Erin');
    const teamA = await prisma.team.create({
      data: {
        name: 'A',
        ownerId: alice.id,
        members: { create: [{ userId: alice.id, role: TeamRole.OWNER }, { userId: bob.id, role: TeamRole.EDITOR }, { userId: viewer.id, role: TeamRole.VIEWER }, { userId: eve.id, role: TeamRole.EDITOR }] },
      },
    });
    const org = await prisma.organization.create({ data: { name: 'CoB', ownerId: dave.id } });
    await prisma.organizationMember.create({ data: { organizationId: org.id, userId: dave.id, role: OrgRole.OWNER } });
    await prisma.organizationMember.create({ data: { organizationId: org.id, userId: erin.id, role: OrgRole.MEMBER } });
    await prisma.subscription.create({ data: { organizationId: org.id, plan: PlanTier.BUSINESS, status: SubscriptionStatus.ACTIVE, seats: 5, billingCustomerId: 'c', billingSubscriptionId: 's' } });
    const teamB = await prisma.team.create({ data: { name: 'B', ownerId: dave.id, organizationId: org.id, members: { create: [{ userId: dave.id, role: TeamRole.OWNER }] } } });
    wsA = (await prisma.workspace.create({ data: { name: 'WS-A', ownerTeamId: teamA.id } })).id;
    wsB = (await prisma.workspace.create({ data: { name: 'WS-B', ownerTeamId: teamB.id } })).id;
  });
  afterAll(async () => {
    await prisma.$executeRawUnsafe('TRUNCATE users, teams, workspaces, organizations, subscriptions, conflict_log, change_log CASCADE');
    await prisma.$disconnect();
  });

  // ───────────────── (4) IDOR ─────────────────

  describe('IDOR: table / rowId / revision / workspaceId swaps', () => {
    const SECRET_B = 'WS-B-ONLY-CONTENT';
    let reqB: string, envB: string, colB: string, brdB: string, reqA: string;

    beforeEach(async () => {
      reqB = randomUUID(); envB = randomUUID(); colB = randomUUID(); brdB = randomUUID(); reqA = randomUUID();
      await push(dave, wsB, [req(reqB, { description: SECRET_B }), envr(envB, [{ key: 'k', value: SECRET_B, secret: false }]), coll(colB, { description: SECRET_B }), glob(wsB, [{ key: 'g', value: SECRET_B, secret: false }]), board(brdB, SECRET_B, ['n1'])]);
      await push(dave, wsB, [req(reqB, { description: 'edited' }), envr(envB, [{ key: 'k', value: 'x', secret: false }]), coll(colB, { description: 'edited' }), glob(wsB, []), board(brdB, 'b2', ['n2'])]);
      await push(alice, wsA, [req(reqA, { description: 'A-own' })]);
      await push(bob, wsA, [req(reqA, { description: 'A-own-2' })]);
    });

    const rowsB: Array<[string, () => string]> = [['request', () => reqB], ['environment', () => envB], ['collection', () => colB], ['globals', () => wsB], ['chain_board', () => brdB]];

    it.each(rowsB)('an editor of WS-A cannot read or restore %s of WS-B, whichever workspaceId is claimed', async (table, rid) => {
      const rowId = rid();
      const bRev = (await entries(rowId)).at(-1)!.revision.toString();
      // claiming B: not a member
      for (const call of [
        () => ctl.historyList(eve, wsB, table, rowId),
        () => ctl.historyEntry(eve, wsB, table, rowId, bRev),
        () => ctl.historyEntry(eve, wsB, table, rowId, bRev, '1'),
        () => restore(eve, wsB, table, rowId, '1'),
      ]) expect(await httpOf(call())).toMatchObject({ status: 404 });
      // claiming A with B's row id: no data, no restore, no write
      const before = await cur(wsA);
      const list = await ctl.historyList(eve, wsA, table as never, rowId);
      expect(list.entries).toEqual([]);
      expect(list.lastEditedBy).toBeNull();
      expect(list.lastEditedAt).toBeNull();
      expect(await httpOf(ctl.historyEntry(eve, wsA, table, rowId, bRev, '1'))).toMatchObject({ status: 404 });
      expect(await httpOf(restore(eve, wsA, table, rowId, '1'))).toMatchObject({ status: 404 });
      expect(await cur(wsA)).toBe(before);
      expect(JSON.stringify(list)).not.toContain(SECRET_B);
    });

    it('an entry id (revision) of another workspace never resolves: A\'s own row answers only with A\'s entries', async () => {
      const bRev = (await entries(reqB)).at(-1)!.revision.toString(); // a revision that B's row holds
      const aRevs = (await entries(reqA)).map((e) => e.revision.toString());
      // asking A's row for a revision that only B's row has
      if (!aRevs.includes(bRev)) expect(await httpOf(ctl.historyEntry(alice, wsA, 'request', reqA, bRev))).toMatchObject({ status: 404 });
      // and for revision numbers that exist on both sides the content is A's
      const e = await ctl.historyEntry(alice, wsA, 'request', reqA, aRevs[1]!);
      expect(JSON.stringify(e)).not.toContain(SECRET_B);
    });

    it('table swap: A\'s request id used as environment / collection / globals / chain_board is 404 on entry and restore, empty on list', async () => {
      const rev = (await entries(reqA))[1]!.revision.toString();
      for (const t of ['environment', 'collection', 'globals', 'chain_board']) {
        expect((await ctl.historyList(alice, wsA, t as never, reqA)).entries).toEqual([]);
        expect(await httpOf(ctl.historyEntry(alice, wsA, t, reqA, rev))).toMatchObject({ status: 404 });
        expect(await httpOf(restore(alice, wsA, t, reqA, '1'))).toMatchObject({ status: 404 });
      }
    });

    it('company: an org member who is not in the workspace team (erin), a removed member and a soft-deleted workspace all get 404 on every history route', async () => {
      const rev = (await entries(reqB)).at(-1)!.revision.toString();
      for (const call of [
        () => ctl.historyList(erin, wsB, 'request', reqB),
        () => ctl.historyEntry(erin, wsB, 'request', reqB, rev),
        () => restore(erin, wsB, 'request', reqB, '1'),
      ]) expect(await httpOf(call())).toMatchObject({ status: 404 });

      // member removed from team A
      expect((await ctl.historyList(bob, wsA, 'request', reqA)).entries.length).toBeGreaterThan(0);
      await prisma.teamMember.deleteMany({ where: { userId: bob.id } });
      expect(await httpOf(ctl.historyList(bob, wsA, 'request', reqA))).toMatchObject({ status: 404 });
      expect(await httpOf(restore(bob, wsA, 'request', reqA, '1'))).toMatchObject({ status: 404 });

      // soft-deleted workspace
      await prisma.workspace.update({ where: { id: wsB }, data: { deletedAt: new Date() } });
      expect(await httpOf(ctl.historyList(dave, wsB, 'request', reqB))).toMatchObject({ status: 404 });
      expect(await httpOf(restore(dave, wsB, 'request', reqB, '1'))).toMatchObject({ status: 404 });
    });

    it('roles: viewer reads list and entry (200), restore is 403 and writes nothing; editors restore', async () => {
      const first = (await entries(reqA))[0]!;
      expect((await ctl.historyList(viewer, wsA, 'request', reqA)).entries.length).toBe(2);
      expect((await ctl.historyEntry(viewer, wsA, 'request', reqA, first.revision.toString())).entry.op).toBe('create');
      const rev = await cur(wsA);
      expect(await httpOf(restore(viewer, wsA, 'request', reqA, first.revision))).toMatchObject({ status: 403 });
      expect(await cur(wsA)).toBe(rev);
      await restore(bob, wsA, 'request', reqA, first.revision);
      expect((await prisma.apiRequest.findUniqueOrThrow({ where: { id: reqA } })).description).toBe('A-own');
    });

    it('a normal push naming a row of another workspace is refused and leaves no entry in either workspace', async () => {
      const nB = await prisma.changeLog.count({ where: { workspaceId: wsB } });
      const nA = await prisma.changeLog.count({ where: { workspaceId: wsA } });
      expect(await httpOf(push(eve, wsA, [req(reqB, { description: 'hijack' })]))).toMatchObject({ status: 403 });
      expect(await prisma.changeLog.count({ where: { workspaceId: wsB } })).toBe(nB);
      expect(await prisma.changeLog.count({ where: { workspaceId: wsA } })).toBe(nA);
      expect((await prisma.apiRequest.findUniqueOrThrow({ where: { id: reqB } })).description).toBe('edited');
    });

    it('conflict restore of another workspace\'s conflict id: 404 for an outsider, 403 for a viewer, no write', async () => {
      const c = await prisma.conflictLog.create({ data: { workspaceId: wsB, table: 'request', rowId: reqB, previousState: { id: reqB, name: 'x' }, overwrittenBy: dave.id } });
      expect(await httpOf(ctl.restoreConflict(eve, c.id))).toMatchObject({ status: 404 });
      expect(await httpOf(ctl.conflicts(eve, wsB))).toMatchObject({ status: 404 });
      const cA = await prisma.conflictLog.create({ data: { workspaceId: wsA, table: 'request', rowId: reqA, previousState: { id: reqA, name: 'x' }, overwrittenBy: alice.id } });
      expect(await httpOf(ctl.restoreConflict(viewer, cA.id))).toMatchObject({ status: 403 });
    });

    it('the internal restore flag cannot be set by a client: SyncPushInput strips unknown keys', () => {
      const parsed = SyncPushInputSchema.parse({ workspaceId: wsA, baseRevision: '0', restore: true, refusals: true, changes: [req(randomUUID())] }) as Record<string, unknown>;
      expect(parsed.restore).toBeUndefined();
    });
  });

  // ───────────────── input validation ─────────────────

  describe('validation answers 4xx, never 500', () => {
    let id: string;
    beforeEach(async () => {
      id = randomUUID();
      await push(alice, wsA, [req(id)]);
      await push(bob, wsA, [req(id, { url: 'u1' })]);
    });

    it.each([
      ['table=history', (i: string) => ctl.historyList(alice, wsA, 'history', i)],
      ['table=junk', (i: string) => ctl.historyList(alice, wsA, "request'; DROP TABLE change_log;--", i)],
      ['rowId not a uuid', () => ctl.historyList(alice, wsA, 'request', 'nope')],
      ['workspaceId not a uuid', (i: string) => ctl.historyList(alice, 'nope', 'request', i)],
      ['cursor not numeric', (i: string) => ctl.historyList(alice, wsA, 'request', i, 'abc')],
      ['cursor negative', (i: string) => ctl.historyList(alice, wsA, 'request', i, '-1')],
      ['entry revision not numeric', (i: string) => ctl.historyEntry(alice, wsA, 'request', i, '1;--')],
      ['restore asOf not numeric', (i: string) => restore(alice, wsA, 'request', i, 'x')],
      ['restore table history', (i: string) => restore(alice, wsA, 'history', i, '1')],
    ])('%s -> 400', async (_n, call) => {
      expect(await httpOf(call(id))).toMatchObject({ status: 400 });
    });

    // KNOWN DEFECT (Low): 19 digits satisfy the Zod regex but overflow int8: Prisma throws, the client sees 500.
    // `it.fails` keeps the suite green and turns red when the code is fixed.
    const overflow: Array<[string, (i: string) => Promise<unknown>]> = [
      ['cursor above int8', (i) => ctl.historyList(alice, wsA, 'request', i, '9999999999999999999')],
      ['entry revision above int8', (i) => ctl.historyEntry(alice, wsA, 'request', i, '9999999999999999999')],
      ['restore asOf above int8', (i) => restore(alice, wsA, 'request', i, '9999999999999999999')],
    ];
    for (const [name, call] of overflow) {
      it.fails(`KNOWN DEFECT: ${name} (19 digits pass the Zod regex) -> not a 5xx`, async () => {
        const r = await httpOf(call(id));
        expect(r === null || r.status < 500, JSON.stringify(r)).toBe(true);
      });
    }
    it('expectedRevision above int8 is handled (compared as text)', async () => {
      const r = await httpOf(restore(alice, wsA, 'request', id, '1', '9999999999999999999'));
      expect(r).toMatchObject({ status: 409, code: 'HISTORY_STALE' });
    });
  });

  // ───────────────── restore semantics ─────────────────

  describe('restore', () => {
    it('content only: request keeps its current folder and position even when the old folder was deleted; folder keeps its parent', async () => {
      const f1 = randomUUID(), f2 = randomUUID(), r = randomUUID();
      await push(alice, wsA, [coll(f1), coll(f2), req(r, { collectionId: f1, sortOrder: 1, url: 'v1' })]);
      const v1 = await cur(wsA);
      await push(bob, wsA, [req(r, { collectionId: f2, sortOrder: 7, url: 'v2' })]);
      await push(bob, wsA, [{ op: 'delete', table: 'collection', rowId: f1 } as SyncChange]);
      await restore(alice, wsA, 'request', r, v1);
      const row = await prisma.apiRequest.findUniqueOrThrow({ where: { id: r } });
      expect([row.url, row.collectionId, row.sortOrder]).toEqual(['v1', f2, 7]);

      const child = randomUUID();
      await push(alice, wsA, [coll(child, { parentId: f1, name: 'old', sortOrder: 1 })]);
      const c1 = await cur(wsA);
      await push(bob, wsA, [coll(child, { parentId: f2, name: 'new', sortOrder: 9 })]);
      await restore(alice, wsA, 'collection', child, c1);
      const c = await prisma.collection.findUniqueOrThrow({ where: { id: child } });
      expect([c.name, c.parentId, c.sortOrder]).toEqual(['old', f2, 9]);
    });

    it('collection (variables, mocks), environment and globals restore; each writes its own op=restore entry and the undo of the restore returns to the pre-restore content', async () => {
      const c = randomUUID(), e = randomUUID();
      const mock = (n: string) => [{ id: randomUUID(), name: n, method: 'GET', path: `/${n}`, status: 200, body: '{}', headers: [], enabled: true }];
      await push(alice, wsA, [coll(c, { variables: [{ key: 'a', value: '1', secret: false }], description: 'd1' }), envr(e, [{ key: 'a', value: '1', secret: false }]), glob(wsA, [{ key: 'g', value: '1', secret: false }])]);
      const r1 = await cur(wsA);
      await push(bob, wsA, [coll(c, { variables: [{ key: 'a', value: '2', secret: false }], description: 'd2' }), envr(e, [{ key: 'a', value: '2', secret: false }]), glob(wsA, [{ key: 'g', value: '2', secret: false }])]);
      for (const [table, rowId] of [['collection', c], ['environment', e], ['globals', wsA]] as const) {
        await restore(alice, wsA, table, rowId, r1);
        const log = await entries(rowId);
        expect(log.at(-1)).toMatchObject({ op: 'restore', actorId: alice.id });
        // undo the restore: back to bob's content
        await restore(alice, wsA, table, rowId, log.at(-1)!.revision - 1n);
      }
      expect((await prisma.collection.findUniqueOrThrow({ where: { id: c } })).description).toBe('d2');
      expect(((await prisma.environment.findUniqueOrThrow({ where: { id: e } })).variables as Array<{ value: string }>)[0]!.value).toBe('2');
      expect(((await prisma.workspaceGlobals.findUniqueOrThrow({ where: { id: wsA } })).variables as Array<{ value: string }>)[0]!.value).toBe('2');
      // folder with mocks: restore brings the old mock list back
      await push(alice, wsA, [coll(c, { mocks: mock('one') })]);
      const m1 = await cur(wsA);
      await push(bob, wsA, [coll(c, { mocks: mock('two') })]);
      await restore(alice, wsA, 'collection', c, m1);
      expect(((await prisma.collection.findUniqueOrThrow({ where: { id: c } })).mocks as Array<{ name: string }>)[0]!.name).toBe('one');
    });

    it('restore of a deleted row: undeleted with the pre-delete content, a restore entry, last-edited-by is the restorer, pull shows it live', async () => {
      const r = randomUUID();
      await push(alice, wsA, [req(r, { url: 'keep-me' })]);
      const live = await cur(wsA);
      await push(bob, wsA, [{ op: 'delete', table: 'request', rowId: r } as SyncChange]);
      expect((await entries(r)).at(-1)!.op).toBe('delete');
      await restore(alice, wsA, 'request', r, live);
      const row = await prisma.apiRequest.findUniqueOrThrow({ where: { id: r } });
      expect([row.deletedAt, row.url, row.updatedBy]).toEqual([null, 'keep-me', alice.id]);
      expect((await entries(r)).at(-1)).toMatchObject({ op: 'restore', actorId: alice.id });
      const pull = await ctl.pull(alice, wsA, '0');
      expect(pull.changes.find((c) => c.rowId === r)).toMatchObject({ op: 'upsert', updatedBy: { id: alice.id } });
      // the deleted row's history is still readable by a viewer after the delete
      expect((await ctl.historyList(viewer, wsA, 'request', r)).entries.map((x) => x.op)).toEqual(['restore', 'delete', 'create']);
    });

    it('asOf in the future (above the workspace revision) is refused or a harmless no-op: it must not bump the revision for nothing or write a bogus entry', async () => {
      const r = randomUUID();
      await push(alice, wsA, [req(r)]);
      await push(bob, wsA, [req(r, { url: 'u1' })]);
      const before = { rev: await cur(wsA), n: await prisma.changeLog.count({ where: { rowId: r } }) };
      const out = await httpOf(restore(alice, wsA, 'request', r, '999999'));
      if (out === null) {
        // accepted: nothing may change in the row or the log
        expect(await prisma.changeLog.count({ where: { rowId: r } })).toBe(before.n);
        expect((await prisma.apiRequest.findUniqueOrThrow({ where: { id: r } })).url).toBe('u1');
      } else {
        expect(out.status).toBeLessThan(500);
      }
    });

    it('stale expectedRevision answers 409 HISTORY_STALE with the current revision and changes nothing; a fresh one passes', async () => {
      const r = randomUUID();
      await push(alice, wsA, [req(r)]);
      const first = (await entries(r))[0]!.revision;
      await push(bob, wsA, [req(r, { url: 'u1' })]);
      const rowRev = (await prisma.apiRequest.findUniqueOrThrow({ where: { id: r } })).revision.toString();
      const stale = await httpOf(restore(alice, wsA, 'request', r, first, '1'));
      expect(stale).toMatchObject({ status: 409, code: 'HISTORY_STALE' });
      expect((await prisma.apiRequest.findUniqueOrThrow({ where: { id: r } })).url).toBe('u1');
      await restore(alice, wsA, 'request', r, first, rowRev);
      expect((await prisma.apiRequest.findUniqueOrThrow({ where: { id: r } })).url).toBe('u0');
    });

    it('the restore result is an ordinary push result: the new revision is pullable by an old client (no tables param)', async () => {
      const r = randomUUID();
      await push(alice, wsA, [req(r)]);
      const first = await cur(wsA);
      await push(bob, wsA, [req(r, { url: 'u1' })]);
      const since = await cur(wsA);
      const out = await restore(alice, wsA, 'request', r, first);
      const pulled = await ctl.pull(bob, wsA, since); // no `tables`: legacy desktop
      expect(pulled.changes.map((c) => c.rowId)).toEqual([r]);
      expect(pulled.currentRevision).toBe(out.newRevision);
    });
  });

  // ───────────────── (5) account deletion ─────────────────

  describe('account deletion', () => {
    it('a user who wrote every kind of row and overwrote a teammate (change_log, conflict_log, registry updated_by) can delete the account; reads show "Deleted user"; the rest of the history stays', async () => {
      const r = randomUUID(), c = randomUUID(), e = randomUUID(), b = randomUUID();
      await push(alice, wsA, [req(r), coll(c), envr(e), glob(wsA, []), board(b, 'b', ['1'])]);
      await push(bob, wsA, [req(r, { url: 'bob' }), coll(c, { description: 'bob' }), envr(e, [{ key: 'x', value: '1', secret: false }]), glob(wsA, [{ key: 'g', value: '1', secret: false }]), board(b, 'b2', ['2'])]);
      await prisma.conflictLog.create({ data: { workspaceId: wsA, table: 'request', rowId: r, previousState: { id: r }, overwrittenBy: bob.id } });
      // the FK that used to block this is gone
      const fks = await prisma.$queryRaw<Array<{ n: number }>>`
        SELECT count(*)::int n FROM information_schema.table_constraints WHERE table_name = 'conflict_log' AND constraint_name = 'conflict_log_overwritten_by_fkey'`;
      expect(fks[0]!.n).toBe(0);

      await new UserService().deleteAccount(bob.id);
      expect(await prisma.user.findUnique({ where: { id: bob.id } })).toBeNull();

      for (const [table, rowId] of [['request', r], ['collection', c], ['environment', e], ['globals', wsA], ['chain_board', b]] as const) {
        const page = await ctl.historyList(alice, wsA, table, rowId);
        expect(page.lastEditedBy).toEqual({ id: bob.id, name: 'Deleted user', deleted: true });
        expect(page.entries[0]!.actor).toEqual({ id: bob.id, name: 'Deleted user', deleted: true });
        expect(page.entries[1]!.actor).toMatchObject({ id: alice.id, name: 'Alice' });
        const det = await ctl.historyEntry(alice, wsA, table, rowId, page.entries[0]!.revision);
        expect(det.entry.actor).toMatchObject({ name: 'Deleted user' });
      }
      const pull = await ctl.pull(alice, wsA, '0', 'collection,request,environment,globals,chain_board');
      for (const ch of pull.changes.filter((x) => x.rowId !== undefined && (x as { updatedBy?: unknown }).updatedBy !== undefined)) {
        const by = (ch as { updatedBy: { name: string } | null }).updatedBy;
        if (by) expect(['Alice', 'Deleted user']).toContain(by.name);
      }
      expect((await sync.listConflicts(wsA))[0]!.author).toBeNull();
      // restore still works on a row last written by a deleted user
      await restore(alice, wsA, 'request', r, (await entries(r))[0]!.revision);
      expect((await prisma.apiRequest.findUniqueOrThrow({ where: { id: r } })).url).toBe('u0');
    });

    it('deleting the account of the OWNER of a solo workspace cascades its change_log (no orphan entries)', async () => {
      const solo = await mkUser('Solo');
      const ws = await prisma.workspace.create({ data: { name: 'solo', ownerUserId: solo.id } });
      const r = randomUUID();
      await push(solo, ws.id, [req(r)]);
      await push(solo, ws.id, [req(r, { url: 'x' })]);
      expect(await prisma.changeLog.count({ where: { workspaceId: ws.id } })).toBeGreaterThan(0);
      await new UserService().deleteAccount(solo.id);
      expect(await prisma.changeLog.count({ where: { workspaceId: ws.id } })).toBe(0);
    });
  });

  // ───────────────── (7) pull compatibility ─────────────────

  describe('pull', () => {
    it('every table carries updatedBy/updatedAt; legacy pull (no tables) returns only the three legacy tables with the same fields plus the two new ones', async () => {
      const r = randomUUID(), c = randomUUID(), e = randomUUID(), b = randomUUID();
      await push(alice, wsA, [req(r), coll(c), envr(e), glob(wsA, []), board(b, 'b', ['1'])]);
      await push(bob, wsA, [req(r, { url: 'x' })]);
      const all = await ctl.pull(viewer, wsA, '0', 'collection,request,environment,globals,chain_board');
      for (const ch of all.changes) {
        const x = ch as unknown as { op: string; table: string; updatedBy?: { id: string; name: string } | null; updatedAt?: string };
        expect(x.updatedAt, x.table).toEqual(expect.any(String));
        expect(x.updatedBy, x.table).toMatchObject({ id: expect.any(String), name: expect.any(String) });
      }
      expect((all.changes.find((x) => x.rowId === r) as { updatedBy: { name: string } }).updatedBy.name).toBe('Bob');
      const legacy = await ctl.pull(viewer, wsA, '0');
      expect(legacy.changes.map((x) => x.table).sort()).toEqual(['collection', 'environment', 'request']);
      const lr = legacy.changes.find((x) => x.rowId === r) as unknown as { data: Record<string, unknown> };
      expect(Object.keys(lr.data).sort()).toEqual(['auth', 'bodyType', 'body', 'collectionId', 'description', 'examples', 'headers', 'id', 'method', 'name', 'pathVariables', 'postResponseScript', 'preRequestScript', 'queryParams', 'sortOrder', 'url'].sort());
      expect(lr.data.updatedBy).toBeUndefined(); // new fields are top level, not inside `data`
    });

    it('rows written before F4 (updated_by NULL) pull with updatedBy null, not an error; a deleted-row tombstone does not break the pull', async () => {
      const r = randomUUID();
      await push(alice, wsA, [req(r), { op: 'delete', table: 'request', rowId: r } as SyncChange]);
      await prisma.$executeRaw`UPDATE api_requests SET updated_by = NULL WHERE id = ${r}::uuid`;
      const out = await ctl.pull(viewer, wsA, '0');
      const ch = out.changes.find((x) => x.rowId === r) as unknown as { op: string; updatedBy?: unknown };
      expect(ch.op).toBe('delete');
      expect(ch.updatedBy ?? null).toBeNull();
    });

    it('the HEAD (pre-F4) shared schema is not strict, so an old desktop that validates a pull ignores the new keys', () => {
      const root = path.resolve(__dirname, '../../..');
      const old = execFileSync('git', ['show', 'HEAD:packages/shared/src/schemas/sync.ts'], { cwd: root, encoding: 'utf8' });
      expect(old).not.toMatch(/\.strict\(\)/);
    });
  });
});
