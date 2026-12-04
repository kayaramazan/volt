import { describe, it, expect, beforeEach, afterAll } from 'vitest';
import { prisma, TeamRole } from '@volt/db';
import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import path from 'node:path';

import type { SyncPushInput } from '@volt/shared';
import { SyncService } from '../src/sync/sync.service';
import { SyncStreamService } from '../src/sync/sync-stream.service';
import { SyncController } from '../src/sync/sync.controller';
import { WorkspaceService } from '../src/workspace/workspace.service';
import { WorkspaceController } from '../src/workspace/workspace.controller';
import { TeamService } from '../src/team/team.service';
import { EntitlementService } from '../src/entitlements/entitlement.service';
import { MailService } from '../src/mail/mail.service';
import { TeamController } from '../src/team/team.controller';
import { AuditController } from '../src/audit/audit.controller';
import { AuditService } from '../src/audit/audit.service';
import { BillingService } from '../src/billing/billing.service';
import { TrpcRouter } from '../src/trpc/trpc.router';
import { AppError } from '../src/common/app.error';
import type { RequestUser } from '../src/common/decorators/current-user.decorator';
import { dbTestsEnabled } from './db-guard';

const MIGRATION_SQL = path.resolve(
  __dirname,
  '../../../packages/db/prisma/migrations/20261202120000_scrub_secret_variable_values/migration.sql',
);

async function errOf(p: Promise<unknown> | (() => Promise<unknown>)): Promise<{ code?: string; status?: number; raw?: unknown } | null> {
  try {
    await (typeof p === 'function' ? p() : p);
    return null;
  } catch (e) {
    if (e instanceof AppError) return { code: e.code, status: e.status };
    const any = e as { status?: number; getStatus?: () => number; message?: string };
    return { status: any.getStatus?.() ?? any.status, code: any.message, raw: e };
  }
}

describe.skipIf(!dbTestsEnabled())('F1 backend hole hunt', () => {
  const streams = new SyncStreamService();
  const sync = new SyncService(streams);
  const teams = new TeamService(MailService.disabled());
  const workspaces = new WorkspaceService(teams);
  const syncCtl = new SyncController(sync, streams, workspaces);
  const wsCtl = new WorkspaceController(workspaces);
  const teamCtl = new TeamController(teams);
  const auditCtl = new AuditController(new AuditService(), teams);
  const billing = new BillingService(teams, new AuditService());
  const trpc = new TrpcRouter({} as never, teams, workspaces, sync).build();

  let owner: RequestUser, editor: RequestUser, viewer: RequestUser, outsider: RequestUser;
  let teamId: string, wsId: string, outsiderWs: string;

  const mk = async (email: string): Promise<RequestUser> => {
    const u = await prisma.user.create({ data: { email, passwordHash: 'x', name: email } });
    return { id: u.id, email: u.email, name: u.name };
  };
  const rev = async (id: string) =>
    (await prisma.workspace.findUniqueOrThrow({ where: { id } })).currentRevision.toString();
  const push = (u: RequestUser, ws: string, base: string, changes: unknown[]) =>
    syncCtl.push(u, { workspaceId: ws, baseRevision: base, changes } as SyncPushInput);

  beforeEach(async () => {
    await prisma.$executeRawUnsafe('TRUNCATE users, teams, workspaces CASCADE');
    owner = await mk('owner@volt.test');
    editor = await mk('editor@volt.test');
    viewer = await mk('viewer@volt.test');
    outsider = await mk('outsider@volt.test');
    const t = await prisma.team.create({
      data: {
        name: 'T',
        ownerId: owner.id,
        members: {
          create: [
            { userId: owner.id, role: TeamRole.OWNER },
            { userId: editor.id, role: TeamRole.EDITOR },
            { userId: viewer.id, role: TeamRole.VIEWER },
          ],
        },
      },
    });
    teamId = t.id;
    wsId = (await prisma.workspace.create({ data: { name: 'WS', ownerTeamId: teamId } })).id;
    outsiderWs = (await prisma.workspace.create({ data: { name: 'O', ownerUserId: outsider.id } })).id;
  });
  afterAll(async () => {
    await prisma.$executeRawUnsafe('TRUNCATE users, teams, workspaces CASCADE');
    await prisma.$disconnect();
  });

  // ── 1. endpoint matrix: outsider must never get through ──────────────
  it('H1 outsider: every workspace/team/billing/audit/tRPC entry rejects with 404 (never 200, never 401)', async () => {
    const id = randomUUID();
    const cases: Array<[string, () => Promise<unknown>]> = [
      ['sync pull', () => syncCtl.pull(outsider, wsId, '0')],
      ['sync push', () => push(outsider, wsId, '0', [])],
      ['sync conflicts', () => syncCtl.conflicts(outsider, wsId)],
      ['sync stream', () => syncCtl.stream(outsider, wsId)],
      ['ws rename', () => wsCtl.rename(outsider, wsId, { name: 'x' })],
      ['ws delete', () => wsCtl.delete(outsider, wsId)],
      ['ws move', () => wsCtl.moveToTeam(outsider, wsId, { teamId })],
      ['ws create in team', () => wsCtl.create(outsider, { name: 'x', teamId })],
      ['team detail', () => teamCtl.getDetail(outsider, teamId)],
      ['team invite', () => teamCtl.invite(outsider, teamId, { email: 'a@b.co' })],
      ['team updateRole', () => teamCtl.updateRole(outsider, teamId, viewer.id, { role: 'EDITOR' as TeamRole })],
      ['team removeMember', () => teamCtl.removeMember(outsider, teamId, viewer.id)],
      ['team transfer', () => teamCtl.transferOwnership(outsider, teamId, { newOwnerId: outsider.id })],
      ['team delete', () => teamCtl.delete(outsider, teamId)],
      ['audit log', () => auditCtl.list(outsider, teamId)],
      ['billing status', () => billing.getStatus(outsider.id, teamId)],
      ['billing checkout', () => billing.createCheckoutSession(outsider.id, teamId, outsider.email)],
      ['billing portal', () => billing.createPortalSession(outsider.id, teamId)],
    ];
    const bad: string[] = [];
    for (const [name, p] of cases) {
      const e = await errOf(p);
      if (!e || e.status !== 404) bad.push(`${name}: ${JSON.stringify(e && { code: e.code, status: e.status })}`);
    }
    // tRPC duplicates
    const caller = (trpc as never as { createCaller: (c: unknown) => Record<string, (i: unknown) => Promise<unknown>> })
      .createCaller({ user: outsider });
    const trpcCases: Array<[string, unknown]> = [
      ['team.detail', { id: teamId }],
      ['team.invite', { teamId, email: 'a@b.co' }],
      ['team.removeMember', { teamId, userId: viewer.id }],
      ['workspace.create', { name: 'x', teamId }],
      ['workspace.rename', { id: wsId, name: 'x' }],
      ['workspace.delete', { id: wsId }],
      ['sync.push', { workspaceId: wsId, baseRevision: '0', changes: [{ op: 'delete', table: 'environment', rowId: id }] }],
      ['sync.pull', { workspaceId: wsId, since: '0' }],
      ['sync.conflicts', { workspaceId: wsId }],
      ['sync.restoreConflict', { conflictId: id }],
    ];
    for (const [name, input] of trpcCases) {
      const fn = (caller as Record<string, (i: unknown) => Promise<unknown>>)[name]!;
      let e: unknown = null;
      try {
        await fn(input);
      } catch (x) {
        e = x;
      }
      const cause = (e as { cause?: unknown } | null)?.cause;
      if (!(cause instanceof AppError) || cause.status !== 404) {
        bad.push(`trpc ${name}: ${e ? String((e as Error).message) : 'SUCCEEDED'} cause=${cause instanceof AppError ? cause.status : cause}`);
      }
    }
    expect(bad).toEqual([]);
  });

  it('H1b viewer: every write rejected 403; reads allowed; team admin endpoints 403', async () => {
    const bad: string[] = [];
    const want403: Array<[string, () => Promise<unknown>]> = [
      ['push', () => push(viewer, wsId, '0', [])],
      ['rename', () => wsCtl.rename(viewer, wsId, { name: 'x' })],
      ['delete', () => wsCtl.delete(viewer, wsId)],
      ['create in team', () => wsCtl.create(viewer, { name: 'x', teamId })],
      ['invite', () => teamCtl.invite(viewer, teamId, { email: 'a@b.co' })],
      ['updateRole', () => teamCtl.updateRole(viewer, teamId, editor.id, { role: 'OWNER' as TeamRole })],
      ['removeMember other', () => teamCtl.removeMember(viewer, teamId, editor.id)],
      ['transfer', () => teamCtl.transferOwnership(viewer, teamId, { newOwnerId: viewer.id })],
      ['team delete', () => teamCtl.delete(viewer, teamId)],
      ['audit', () => auditCtl.list(viewer, teamId)],
      ['checkout', () => billing.createCheckoutSession(viewer.id, teamId, viewer.email)],
      ['portal', () => billing.createPortalSession(viewer.id, teamId)],
    ];
    for (const [n, p] of want403) {
      const e = await errOf(p);
      if (!e || e.status !== 403) bad.push(`${n}: ${JSON.stringify(e && { code: e.code, status: e.status })}`);
    }
    expect(bad).toEqual([]);
    // editor cannot delete / admin either
    for (const [n, p] of [
      ['editor delete ws', () => wsCtl.delete(editor, wsId)],
      ['editor audit', () => auditCtl.list(editor, teamId)],
      ['editor invite', () => teamCtl.invite(editor, teamId, { email: 'a@b.co' })],
    ] as Array<[string, () => Promise<unknown>]>) {
      const e = await errOf(p);
      expect(e?.status, n).toBe(403);
    }
  });

  it('H1c move-to-team: non-owner/non-member of a personal workspace gets same answer as nonexistent (no existence leak)', async () => {
    const real = await errOf(wsCtl.moveToTeam(editor, outsiderWs, { teamId }));
    const fake = await errOf(wsCtl.moveToTeam(editor, randomUUID(), { teamId }));
    expect(real).toEqual(fake); // FAIL expected: 403 vs 404
  });

  it('H1d move-to-team: soft-deleted personal workspace cannot be moved', async () => {
    await prisma.workspace.update({ where: { id: outsiderWs }, data: { deletedAt: new Date() } });
    const e = await errOf(wsCtl.moveToTeam(outsider, outsiderWs, { teamId }));
    expect(e?.status).toBe(404);
  });

  it('H1e move-to-team: owner of a personal ws that is EDITOR in team succeeds; ws becomes team-owned', async () => {
    const mine = await prisma.workspace.create({ data: { name: 'm', ownerUserId: editor.id } });
    await wsCtl.moveToTeam(editor, mine.id, { teamId });
    const after = await prisma.workspace.findUniqueOrThrow({ where: { id: mine.id } });
    expect(after.ownerTeamId).toBe(teamId);
    expect(after.ownerUserId).toBeNull();
  });

  it('H1f cross-workspace: editor of A cannot overwrite/delete a row that lives in workspace B', async () => {
    const other = await prisma.workspace.create({ data: { name: 'B', ownerUserId: outsider.id } });
    const envId = randomUUID();
    await prisma.environment.create({ data: { id: envId, workspaceId: other.id, name: 'victim', variables: [], revision: 1n } });
    const colId = randomUUID();
    await prisma.collection.create({ data: { id: colId, workspaceId: other.id, name: 'victim', revision: 1n } });
    const reqId = randomUUID();
    await prisma.apiRequest.create({ data: { id: reqId, workspaceId: other.id, name: 'victim', method: 'GET', url: 'x', revision: 1n } });
    for (const [table, rowId] of [['environment', envId], ['collection', colId], ['request', reqId]] as const) {
      const e = await errOf(push(editor, wsId, await rev(wsId), [{ op: 'upsert', table, rowId, data: { id: rowId, name: 'PWNED', collectionId: colId } }]));
      expect(e?.status, `upsert ${table}`).toBe(403);
      await push(editor, wsId, await rev(wsId), [{ op: 'delete', table, rowId }]).catch(() => undefined);
    }
    expect((await prisma.environment.findUniqueOrThrow({ where: { id: envId } })).name).toBe('victim');
    expect((await prisma.environment.findUniqueOrThrow({ where: { id: envId } })).deletedAt).toBeNull();
    expect((await prisma.collection.findUniqueOrThrow({ where: { id: colId } })).deletedAt).toBeNull();
    expect((await prisma.apiRequest.findUniqueOrThrow({ where: { id: reqId } })).name).toBe('victim');
    expect((await prisma.apiRequest.findUniqueOrThrow({ where: { id: reqId } })).deletedAt).toBeNull();
  });

  it('H1g conflict restore: editor of team A cannot restore a conflict of workspace B (REST and tRPC)', async () => {
    const other = await prisma.workspace.create({ data: { name: 'B', ownerUserId: outsider.id } });
    const envId = randomUUID();
    await prisma.environment.create({ data: { id: envId, workspaceId: other.id, name: 'now', variables: [], revision: 1n } });
    const c = await prisma.conflictLog.create({
      data: { workspaceId: other.id, table: 'environment', rowId: envId, overwrittenBy: outsider.id, previousState: { id: envId, name: 'old', variables: [] } },
    });
    expect((await errOf(syncCtl.restoreConflict(editor, c.id)))?.status).toBe(404);
    const caller = (trpc as never as { createCaller: (c: unknown) => Record<string, (i: unknown) => Promise<unknown>> }).createCaller({ user: editor });
    await expect(caller['sync.restoreConflict']!({ conflictId: c.id })).rejects.toThrow();
    expect((await prisma.environment.findUniqueOrThrow({ where: { id: envId } })).name).toBe('now');
  });

  it('H5 no AppError raised on permission paths has status 401', async () => {
    const statuses = new Set<number>();
    const attempts: Array<() => Promise<unknown>> = [
      () => push(viewer, wsId, '0', []), () => push(outsider, wsId, '0', []), () => wsCtl.delete(editor, wsId),
      () => teamCtl.invite(viewer, teamId, { email: 'a@b.co' }), () => teamCtl.getDetail(outsider, teamId),
      () => auditCtl.list(viewer, teamId), () => syncCtl.restoreConflict(outsider, randomUUID()),
      () => teams.acceptInvite(outsider.id, 'nope', outsider.email),
    ];
    for (const p of attempts) { const e = await errOf(p); if (e?.status) statuses.add(e.status); }
    expect(statuses.has(401)).toBe(false);
  });

  // ── 2. secret scrubbing ──────────────────────────────────────────────
  describe('secrets', () => {
    const text = async () =>
      (
        await prisma.$queryRawUnsafe<Array<{ t: string }>>(
          `SELECT (SELECT coalesce(string_agg(variables::text,''),'') FROM environments) ||
                  (SELECT coalesce(string_agg(variables::text,''),'') FROM collections) ||
                  (SELECT coalesce(string_agg(previous_state::text,''),'') FROM conflict_log) ||
                  (SELECT coalesce(string_agg(before::text,''),'') FROM change_log) AS t`,
        )
      )[0]!.t;

    const liveText = async () => JSON.stringify([await prisma.environment.findMany(), await prisma.collection.findMany()], (_k, v) => (typeof v === 'bigint' ? v.toString() : v));
    it('H2a create+update via push, nested collections, flip secret->plain->secret, localValue never stored', async () => {
      const root = randomUUID(), child = randomUUID(), env = randomUUID();
      const v = (extra: object) => [{ key: 'k', value: 'SECRETPLAIN', ...extra }];
      let r = await push(editor, wsId, '0', [
        { op: 'upsert', table: 'collection', rowId: root, data: { id: root, name: 'r', variables: v({ secret: true, localValue: 'LOCALVAL' }) } },
        { op: 'upsert', table: 'collection', rowId: child, data: { id: child, name: 'c', parentId: root, variables: v({ secret: true }) } },
        { op: 'upsert', table: 'environment', rowId: env, data: { id: env, name: 'e', variables: v({ secret: true, localValue: 'LOCALVAL2' }) } },
      ]);
      expect(await liveText()).not.toMatch(/SECRETPLAIN|LOCALVAL/);
      // update path: plain -> still scrubbed only when secret
      const base = () => rev(wsId);
      await push(editor, wsId, await base(), [{ op: 'upsert', table: 'environment', rowId: env, data: { id: env, name: 'e', variables: v({ secret: false }) } }]);
      expect(JSON.stringify((await prisma.environment.findUniqueOrThrow({ where: { id: env } })).variables)).toContain('SECRETPLAIN');
      // flip back to secret: must blank again
      await push(editor, wsId, await base(), [{ op: 'upsert', table: 'environment', rowId: env, data: { id: env, name: 'e', variables: v({ secret: true }) } }]);
      expect(await liveText()).not.toMatch(/SECRETPLAIN/);
      void 0;
      // update omitting variables must not resurrect / must scrub legacy plaintext
      await prisma.collection.update({ where: { id: child }, data: { variables: v({ secret: true }) } });
      await push(editor, wsId, await base(), [{ op: 'upsert', table: 'collection', rowId: child, data: { id: child, name: 'c2', parentId: root } }]);
      expect(await liveText()).not.toMatch(/SECRETPLAIN/);
      void r;
    });

    it('H2b same via tRPC sync.push', async () => {
      const env = randomUUID();
      const caller = (trpc as never as { createCaller: (c: unknown) => Record<string, (i: unknown) => Promise<unknown>> }).createCaller({ user: editor });
      await caller['sync.push']!({ workspaceId: wsId, baseRevision: '0', changes: [{ op: 'upsert', table: 'environment', rowId: env, data: { id: env, name: 'e', variables: [{ key: 'k', value: 'TRPCSECRET', secret: true, localValue: 'TRPCLOCAL' }] } }] });
      expect(await text()).not.toMatch(/TRPCSECRET|TRPCLOCAL/);
    });

    it('H2c the change log (F4; conflict_log before) never holds plaintext produced after the fix (overwrite then inspect)', async () => {
      const env = randomUUID();
      await push(editor, wsId, '0', [{ op: 'upsert', table: 'environment', rowId: env, data: { id: env, name: 'e', variables: [{ key: 'k', value: 'LOGSECRET', secret: true }] } }]);
      await push(owner, wsId, await rev(wsId), [{ op: 'upsert', table: 'environment', rowId: env, data: { id: env, name: 'e', variables: [{ key: 'k', value: 'LOGSECRET2', secret: true }] } }]);
      expect(await text()).not.toMatch(/LOGSECRET/);
      // restore round-trip (history restore of the first version)
      const first = await prisma.changeLog.findFirstOrThrow({ where: { workspaceId: wsId, rowId: env }, orderBy: { revision: 'asc' } });
      await syncCtl.historyRestore(owner, { workspaceId: wsId, table: 'environment', rowId: env, asOf: first.revision.toString() });
      expect(await prisma.changeLog.count({ where: { workspaceId: wsId, rowId: env, op: 'restore' } })).toBeLessThanOrEqual(1);
      expect(await text()).not.toMatch(/LOGSECRET/);
    });

    it('H2d move-to-team does not introduce plaintext (workspace rows keep scrubbed variables)', async () => {
      const mine = await prisma.workspace.create({ data: { name: 'm', ownerUserId: editor.id } });
      const env = randomUUID();
      await push(editor, mine.id, '0', [{ op: 'upsert', table: 'environment', rowId: env, data: { id: env, name: 'e', variables: [{ key: 'k', value: 'MOVESECRET', secret: true }] } }]);
      await wsCtl.moveToTeam(editor, mine.id, { teamId });
      expect(await text()).not.toMatch(/MOVESECRET/);
    });

    it('H2e type-confusion: secret given as string "true" / 1 is NOT blanked (informational probe)', async () => {
      const env = randomUUID();
      await push(editor, wsId, '0', [{ op: 'upsert', table: 'environment', rowId: env, data: { id: env, name: 'e', variables: [{ key: 'a', value: 'STRTRUE', secret: 'true' }, { key: 'b', value: 'NUMONE', secret: 1 }] } }]);
      const t = await text();
      // Documented behaviour of strict `=== true`; shared Variable schema has boolean secret.
      expect(t).not.toMatch(/STRTRUE|NUMONE/);
    });

    it('H2f non-string secret value (number/object) is blanked', async () => {
      const env = randomUUID();
      await push(editor, wsId, '0', [{ op: 'upsert', table: 'environment', rowId: env, data: { id: env, name: 'e', variables: [{ key: 'a', value: 987654, secret: true }, { key: 'b', value: { x: 'OBJSECRET' }, secret: true }, { key: 'c', value: null, secret: true }] } }]);
      const t = await text();
      expect(t).not.toMatch(/987654|OBJSECRET/);
    });
  });

  // ── 3. migration edge shapes ─────────────────────────────────────────
  describe('migration', () => {
    const run = async () => {
      const sql = readFileSync(MIGRATION_SQL, 'utf8').split('\n').filter((l) => !l.trimStart().startsWith('--')).join('\n');
      for (const s of sql.split(/;\s*$/m).map((x) => x.trim()).filter(Boolean)) await prisma.$executeRawUnsafe(s);
    };
    it('H3 realistic/malformed shapes: no error, correct result, order preserved, idempotent', async () => {
      const mkEnv = (variables: unknown) => prisma.environment.create({ data: { id: randomUUID(), workspaceId: wsId, name: 'e', variables: variables as never, revision: 5n } });
      const missingKey = await mkEnv([{ key: 'a', value: 'KEEPME' }]);
      const falseSecret = await mkEnv([{ key: 'a', value: 'KEEPME2', secret: false }]);
      const empty = await mkEnv([]);
      const notArray = await mkEnv({ secret: true, value: 'OBJECT_NOT_ARRAY' });
      const scalar = await mkEnv('just a string');
      const nullJson = await prisma.$queryRawUnsafe(`INSERT INTO environments (id, workspace_id, name, variables, revision, sort_order, created_at, updated_at) VALUES ('${randomUUID()}', '${wsId}', 'n', 'null'::jsonb, 5, 0, now(), now()) RETURNING id`).catch((e) => String(e));
      const mixed = await mkEnv([1, 'str', null, [1], { key: 'x', value: 'MIXSECRET', secret: true }, { key: 'y', secret: 'true', value: 'STRKEEP' }, { key: 'z', value: 'ZKEEP' }, { key: 'n', value: null, secret: true }, { key: 'num', value: 123, secret: true }]);
      const col = await prisma.collection.create({ data: { id: randomUUID(), workspaceId: wsId, name: 'c', variables: [{ key: 'q', value: 'COLSECRET', secret: true }], revision: 5n } });
      const cl = (state: unknown) => prisma.conflictLog.create({ data: { workspaceId: wsId, table: 'environment', rowId: randomUUID(), overwrittenBy: owner.id, previousState: state as never } });
      const c1 = await cl({ id: 'x' }); // no variables key
      const c2 = await cl({ id: 'x', variables: 'str' });
      const c3 = await cl({ id: 'x', variables: [{ key: 'a', value: 'CLSECRET', secret: true }] });
      const c4 = await cl([1, 2]); // non-object previous_state
      const c5 = await cl('scalar');
      const before = await prisma.environment.findMany({ orderBy: { id: 'asc' } });
      await run();
      const get = (id: string) => prisma.environment.findUniqueOrThrow({ where: { id } });
      expect((await get(missingKey.id)).variables).toEqual([{ key: 'a', value: 'KEEPME' }]);
      expect((await get(falseSecret.id)).variables).toEqual([{ key: 'a', value: 'KEEPME2', secret: false }]);
      expect((await get(empty.id)).variables).toEqual([]);
      expect((await get(notArray.id)).variables).toEqual({ secret: true, value: 'OBJECT_NOT_ARRAY' });
      expect((await get(scalar.id)).variables).toEqual('just a string');
      expect((await get(mixed.id)).variables).toEqual([1, 'str', null, [1], { key: 'x', value: '', secret: true }, { key: 'y', secret: 'true', value: 'STRKEEP' }, { key: 'z', value: 'ZKEEP' }, { key: 'n', value: '', secret: true }, { key: 'num', value: '', secret: true }]);
      expect((await prisma.collection.findUniqueOrThrow({ where: { id: col.id } })).variables).toEqual([{ key: 'q', value: '', secret: true }]);
      const cget = (id: string) => prisma.conflictLog.findUniqueOrThrow({ where: { id } });
      expect((await cget(c1.id)).previousState).toEqual({ id: 'x' });
      expect((await cget(c2.id)).previousState).toEqual({ id: 'x', variables: 'str' });
      expect((await cget(c3.id)).previousState).toEqual({ id: 'x', variables: [{ key: 'a', value: '', secret: true }] });
      expect((await cget(c4.id)).previousState).toEqual([1, 2]);
      expect((await cget(c5.id)).previousState).toEqual('scalar');
      const after = await prisma.environment.findMany({ orderBy: { id: 'asc' } });
      for (const a of after) {
        const b = before.find((x) => x.id === a.id)!;
        expect(a.revision).toBe(b.revision);
        expect(a.updatedAt).toEqual(b.updatedAt);
      }
      void nullJson;
      await run();
      expect(await prisma.environment.findMany({ orderBy: { id: 'asc' } })).toEqual(after);
    });
  });

  // ── 4. invites ───────────────────────────────────────────────────────
  describe('invites', () => {
    it('H4a case/whitespace variants of the same address accept (invite stored with odd casing / session email with whitespace)', async () => {
      for (const [invEmail, sessEmail] of [
        ['Mixed.Case@Volt.Test', 'mixed.case@volt.test'],
        ['lower@volt.test', ' LOWER@VOLT.TEST '],
        ['  padded@volt.test  ', 'padded@volt.test'],
      ] as const) {
        const u = await mk(sessEmail.trim().toLowerCase() + Math.random());
        const inv = await prisma.teamInvite.create({ data: { teamId, email: invEmail, code: randomUUID(), createdBy: owner.id, expiresAt: new Date(Date.now() + 1e8) } });
        const r = await teams.acceptInvite(u.id, inv.code, sessEmail);
        expect(r.alreadyMember, invEmail).toBe(false);
      }
    });
    it('H4b look-alike / plus-address / substring addresses are rejected and invite stays usable; right user then succeeds', async () => {
      const inv = await prisma.teamInvite.create({ data: { teamId, email: 'target@volt.test', code: randomUUID(), createdBy: owner.id, expiresAt: new Date(Date.now() + 1e8) } });
      for (const bad of ['target+x@volt.test', 'xtarget@volt.test', 'target@volt.test.evil', 'target@volt.tes', '']) {
        const u = await mk('u' + Math.random() + '@volt.test');
        expect((await errOf(teams.acceptInvite(u.id, inv.code, bad)))?.code, bad).toBe('INVITE_EMAIL_MISMATCH');
        expect(await prisma.teamMember.findFirst({ where: { teamId, userId: u.id } })).toBeNull();
      }
      expect((await prisma.teamInvite.findUniqueOrThrow({ where: { id: inv.id } })).acceptedAt).toBeNull();
      const good = await mk('target@volt.test');
      const accepted = await teams.acceptInvite(good.id, inv.code, good.email);
      expect(accepted.alreadyMember).toBe(false);
      expect(accepted.team).toEqual({ id: teamId, name: 'T' });
      expect((await prisma.teamMember.findFirstOrThrow({ where: { teamId, userId: good.id } })).role).toBe('EDITOR');
      // second try by anyone: 409
      expect((await errOf(teams.acceptInvite(good.id, inv.code, good.email)))?.status).toBe(409);
    });
    it('H4c via controller + tRPC pass the session email (mismatch 403 at both surfaces)', async () => {
      const inv = await prisma.teamInvite.create({ data: { teamId, email: 'someone@volt.test', code: randomUUID(), createdBy: owner.id, expiresAt: new Date(Date.now() + 1e8) } });
      expect((await errOf(Promise.resolve().then(() => teamCtl.accept(outsider, inv.code))))?.code).toBe('INVITE_EMAIL_MISMATCH');
      const caller = (trpc as never as { createCaller: (c: unknown) => Record<string, (i: unknown) => Promise<unknown>> }).createCaller({ user: outsider });
      await expect(caller['team.acceptInvite']!({ code: inv.code })).rejects.toThrow();
      expect(await prisma.teamMember.findFirst({ where: { teamId, userId: outsider.id } })).toBeNull();
    });
    it('H4d member-limit gate unchanged: mismatch attempts do not consume a slot; FREE cap still enforced on invite()', async () => {
      const usageBefore = await new EntitlementService().memberUsage(teamId);
      const inv = await prisma.teamInvite.create({ data: { teamId, email: 'x@volt.test', code: randomUUID(), createdBy: owner.id, expiresAt: new Date(Date.now() + 1e8) } });
      await errOf(teams.acceptInvite(outsider.id, inv.code, outsider.email));
      const usageAfter = await new EntitlementService().memberUsage(teamId);
      expect(usageAfter.members).toBe(usageBefore.members);
      expect(usageAfter.pendingInvites).toBe(usageBefore.pendingInvites + 1);
      // fill to cap
      const cap = usageAfter.limit;
      for (let i = usageAfter.totalSlotsUsed; i < cap; i++) {
        await prisma.teamInvite.create({ data: { teamId, email: `f${i}@volt.test`, code: randomUUID(), createdBy: owner.id, expiresAt: new Date(Date.now() + 1e8) } });
      }
      expect((await errOf(teams.invite(owner.id, teamId, 'over@volt.test')))?.status).toBe(402);
    });
    it('H4e expired invite with wrong email answers 410 (not mismatch) and unknown code 404 INVITE_NOT_FOUND', async () => {
      const inv = await prisma.teamInvite.create({ data: { teamId, email: 'x@volt.test', code: randomUUID(), createdBy: owner.id, expiresAt: new Date(Date.now() - 1000) } });
      expect((await errOf(teams.acceptInvite(outsider.id, inv.code, outsider.email)))?.status).toBe(410);
      expect((await errOf(teams.acceptInvite(outsider.id, 'zzz', outsider.email)))?.code).toBe('INVITE_NOT_FOUND');
    });
  });
});
