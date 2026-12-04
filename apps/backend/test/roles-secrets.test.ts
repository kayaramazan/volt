import { describe, it, expect, beforeEach, afterAll } from 'vitest';
import { prisma, TeamRole } from '@volt/db';
import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { isObservable } from 'rxjs';

import type { SyncPushInput } from '@volt/shared';
import { SyncService } from '../src/sync/sync.service';
import { SyncStreamService } from '../src/sync/sync-stream.service';
import { SyncController } from '../src/sync/sync.controller';
import { WorkspaceService } from '../src/workspace/workspace.service';
import { WorkspaceController } from '../src/workspace/workspace.controller';
import { TeamService } from '../src/team/team.service';
import { MailService } from '../src/mail/mail.service';
import { AppError } from '../src/common/app.error';
import type { RequestUser } from '../src/common/decorators/current-user.decorator';
import { dbTestsEnabled } from './db-guard';

const MIGRATION_SQL = path.resolve(
  __dirname,
  '../../../packages/db/prisma/migrations/20261202120000_scrub_secret_variable_values/migration.sql',
);

async function resetDb() {
  await prisma.$executeRawUnsafe('TRUNCATE users, teams, workspaces CASCADE');
}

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
describe.skipIf(!dbTestsEnabled())('F1 roles, invites, secrets', () => {
  // Construct directly: vitest's esbuild transform doesn't emit decorator
  // metadata, so Nest's DI can't wire these.
  const streams = new SyncStreamService();
  const sync = new SyncService(streams);
  const teams = new TeamService(MailService.disabled());
  const workspaces = new WorkspaceService(teams);
  const syncCtl = new SyncController(sync, streams, workspaces);
  const wsCtl = new WorkspaceController(workspaces);

  let owner: RequestUser;
  let editor: RequestUser;
  let viewer: RequestUser;
  let outsider: RequestUser;
  let teamId: string;
  let wsId: string;
  let outsiderPersonalId: string;
  let viewerPersonalId: string;

  const mkUser = async (email: string, name: string): Promise<RequestUser> => {
    const u = await prisma.user.create({ data: { email, passwordHash: 'x', name } });
    return { id: u.id, email: u.email, name: u.name };
  };

  const pushInput = (
    workspaceId: string,
    baseRevision: string,
    changes: SyncPushInput['changes'],
  ): SyncPushInput => ({ workspaceId, baseRevision, changes }) as SyncPushInput;

  const envChange = (id: string, name: string, variables: unknown[] = []) => ({
    op: 'upsert' as const,
    table: 'environment' as const,
    rowId: id,
    data: { id, name, variables },
  });

  const revisionOf = async (id: string) =>
    (await prisma.workspace.findUniqueOrThrow({ where: { id } })).currentRevision.toString();

  beforeEach(async () => {
    await resetDb();
    owner = await mkUser('owner@volt.test', 'Owner');
    editor = await mkUser('editor@volt.test', 'Editor');
    viewer = await mkUser('viewer@volt.test', 'Viewer');
    outsider = await mkUser('outsider@volt.test', 'Outsider');
    const team = await prisma.team.create({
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
    teamId = team.id;
    wsId = (await prisma.workspace.create({ data: { name: 'WS', ownerTeamId: teamId } })).id;
    outsiderPersonalId = (
      await prisma.workspace.create({ data: { name: 'Mine', ownerUserId: outsider.id } })
    ).id;
    viewerPersonalId = (
      await prisma.workspace.create({ data: { name: 'V personal', ownerUserId: viewer.id } })
    ).id;
  });

  afterAll(async () => {
    await resetDb();
    await prisma.$disconnect();
  });

  // ─────────────────────────────────────────────────────────
  // F1-01 role matrix
  // ─────────────────────────────────────────────────────────

  describe('sync push (EDITOR)', () => {
    it('owner and editor can push', async () => {
      const r1 = await syncCtl.push(owner, pushInput(wsId, '0', [envChange(randomUUID(), 'A')]));
      expect(r1.newRevision).toBe('1');
      const r2 = await syncCtl.push(editor, pushInput(wsId, '1', [envChange(randomUUID(), 'B')]));
      expect(r2.newRevision).toBe('2');
    });

    it('viewer push → 403 TEAM_VIEWER_READ_ONLY, nothing written', async () => {
      await expectAppError(
        syncCtl.push(viewer, pushInput(wsId, '0', [envChange(randomUUID(), 'V')])),
        'TEAM_VIEWER_READ_ONLY',
        403,
      );
      expect(await prisma.environment.count()).toBe(0);
      expect(await revisionOf(wsId)).toBe('0');
    });

    it('non-member push → 404 WORKSPACE_NOT_FOUND', async () => {
      await expectAppError(
        syncCtl.push(outsider, pushInput(wsId, '0', [envChange(randomUUID(), 'X')])),
        'WORKSPACE_NOT_FOUND',
        404,
      );
      expect(await prisma.environment.count()).toBe(0);
    });

    it('personal workspace owner can push to own workspace', async () => {
      const r = await syncCtl.push(
        outsider,
        pushInput(outsiderPersonalId, '0', [envChange(randomUUID(), 'P')]),
      );
      expect(r.newRevision).toBe('1');
    });
  });

  describe('read paths (VIEWER)', () => {
    it('viewer can pull, list conflicts and open the stream', async () => {
      await syncCtl.push(editor, pushInput(wsId, '0', [envChange(randomUUID(), 'A')]));
      const pulled = await syncCtl.pull(viewer, wsId, '0');
      expect(pulled.changes).toHaveLength(1);
      expect(await syncCtl.conflicts(viewer, wsId)).toEqual([]);
      const stream = await syncCtl.stream(viewer, wsId);
      expect(isObservable(stream)).toBe(true);
    });

    it('non-member pull / conflicts / stream → 404', async () => {
      await expectAppError(syncCtl.pull(outsider, wsId, '0'), 'WORKSPACE_NOT_FOUND', 404);
      await expectAppError(syncCtl.conflicts(outsider, wsId), 'WORKSPACE_NOT_FOUND', 404);
      await expectAppError(syncCtl.stream(outsider, wsId), 'WORKSPACE_NOT_FOUND', 404);
    });

    it('soft-deleted workspace → 404 even for the owner', async () => {
      await prisma.workspace.update({ where: { id: wsId }, data: { deletedAt: new Date() } });
      await expectAppError(syncCtl.pull(owner, wsId, '0'), 'WORKSPACE_NOT_FOUND', 404);
    });
  });

  describe('conflict restore (EDITOR on the conflict workspace)', () => {
    let conflictId: string;
    let envId: string;

    beforeEach(async () => {
      envId = randomUUID();
      await syncCtl.push(editor, pushInput(wsId, '0', [envChange(envId, 'first')]));
      await syncCtl.push(owner, pushInput(wsId, '1', [envChange(envId, 'second')]));
      // F4: pushes no longer write conflict_log; rows written before F4 stay restorable.
      const c = await prisma.conflictLog.create({
        data: { workspaceId: wsId, table: 'environment', rowId: envId, previousState: envChange(envId, 'first').data, overwrittenBy: editor.id },
      });
      conflictId = c.id;
    });

    it('editor can restore', async () => {
      const r = await syncCtl.restoreConflict(editor, conflictId);
      expect(r.newRevision).toBe('3');
      const env = await prisma.environment.findUniqueOrThrow({ where: { id: envId } });
      expect(env.name).toBe('first');
    });

    it('viewer restore → 403, nothing written', async () => {
      const conflictsBefore = await prisma.conflictLog.count();
      await expectAppError(
        syncCtl.restoreConflict(viewer, conflictId),
        'TEAM_VIEWER_READ_ONLY',
        403,
      );
      expect(await revisionOf(wsId)).toBe('2');
      expect(await prisma.conflictLog.count()).toBe(conflictsBefore);
    });

    it('non-member restore → 404 and nothing written', async () => {
      const conflictsBefore = await prisma.conflictLog.count();
      await expectAppError(
        syncCtl.restoreConflict(outsider, conflictId),
        'WORKSPACE_NOT_FOUND',
        404,
      );
      expect(await revisionOf(wsId)).toBe('2');
      expect(await prisma.conflictLog.count()).toBe(conflictsBefore);
      const env = await prisma.environment.findUniqueOrThrow({ where: { id: envId } });
      expect(env.name).toBe('second');
    });

    it('unknown conflict id → 404', async () => {
      await expectAppError(
        syncCtl.restoreConflict(editor, randomUUID()),
        'WORKSPACE_NOT_FOUND',
        404,
      );
    });
  });

  describe('workspace rename / delete / create / move', () => {
    it('rename: editor ok, viewer 403, non-member 404', async () => {
      await wsCtl.rename(editor, wsId, { name: 'Renamed' });
      expect((await prisma.workspace.findUniqueOrThrow({ where: { id: wsId } })).name).toBe(
        'Renamed',
      );
      await expectAppError(wsCtl.rename(viewer, wsId, { name: 'v' }), 'TEAM_VIEWER_READ_ONLY', 403);
      await expectAppError(wsCtl.rename(outsider, wsId, { name: 'x' }), 'WORKSPACE_NOT_FOUND', 404);
    });

    it('delete: viewer 403, editor 403, non-member 404, owner ok', async () => {
      await expectAppError(wsCtl.delete(viewer, wsId), 'TEAM_VIEWER_READ_ONLY', 403);
      await expectAppError(wsCtl.delete(editor, wsId), 'TEAM_VIEWER_READ_ONLY', 403);
      await expectAppError(wsCtl.delete(outsider, wsId), 'WORKSPACE_NOT_FOUND', 404);
      expect((await prisma.workspace.findUniqueOrThrow({ where: { id: wsId } })).deletedAt).toBeNull();
      await wsCtl.delete(owner, wsId);
      expect(
        (await prisma.workspace.findUniqueOrThrow({ where: { id: wsId } })).deletedAt,
      ).not.toBeNull();
    });

    it('delete: personal workspace owner ok', async () => {
      await wsCtl.delete(outsider, outsiderPersonalId);
      expect(
        (await prisma.workspace.findUniqueOrThrow({ where: { id: outsiderPersonalId } })).deletedAt,
      ).not.toBeNull();
    });

    it('create in team: editor ok, viewer 403, non-member 404', async () => {
      const ws = await wsCtl.create(editor, { name: 'New', teamId });
      expect(ws.ownerTeamId).toBe(teamId);
      await expectAppError(
        wsCtl.create(viewer, { name: 'v', teamId }),
        'TEAM_VIEWER_READ_ONLY',
        403,
      );
      await expectAppError(wsCtl.create(outsider, { name: 'x', teamId }), 'NOT_TEAM_MEMBER', 404);
    });

    it('move-to-team: viewer of the target team → 403, workspace stays personal', async () => {
      await expectAppError(
        wsCtl.moveToTeam(viewer, viewerPersonalId, { teamId }),
        'TEAM_VIEWER_READ_ONLY',
        403,
      );
      const ws = await prisma.workspace.findUniqueOrThrow({ where: { id: viewerPersonalId } });
      expect(ws.ownerUserId).toBe(viewer.id);
    });

    it('no role failure answers 401 (desktop treats 401 as session expiry)', async () => {
      const calls: Array<() => Promise<unknown>> = [
        () => syncCtl.push(viewer, pushInput(wsId, '0', [])),
        () => syncCtl.pull(outsider, wsId, '0'),
        () => wsCtl.delete(editor, wsId),
        () => syncCtl.restoreConflict(outsider, randomUUID()),
      ];
      for (const call of calls) {
        const e = await call().then(() => null, (err: AppError) => err);
        expect(e).toBeInstanceOf(AppError);
        expect([403, 404]).toContain(e!.status);
      }
    });
  });

  describe('GET /workspaces role (F1-02 contract)', () => {
    it('team items carry the caller role, personal items carry null', async () => {
      const forViewer = await wsCtl.list(viewer);
      expect(forViewer.team).toHaveLength(1);
      expect(forViewer.team[0]!.role).toBe('VIEWER');
      expect(forViewer.team[0]!.ownerTeam).toEqual({ id: teamId, name: 'T' });
      expect(forViewer.personal.map((w) => w.role)).toEqual([null]);

      expect((await wsCtl.list(editor)).team[0]!.role).toBe('EDITOR');
      expect((await wsCtl.list(owner)).team[0]!.role).toBe('OWNER');

      const forOutsider = await wsCtl.list(outsider);
      expect(forOutsider.team).toEqual([]);
      expect(forOutsider.personal).toHaveLength(1);
      expect(forOutsider.personal[0]!.role).toBeNull();
    });

    it('a role change shows in the next list response', async () => {
      await teams.updateMemberRole(owner.id, teamId, viewer.id, TeamRole.EDITOR);
      expect((await wsCtl.list(viewer)).team[0]!.role).toBe('EDITOR');
    });
  });

  // ─────────────────────────────────────────────────────────
  // F1-03 invite bound to the invited email
  // ─────────────────────────────────────────────────────────

  describe('acceptInvite', () => {
    it('accepts when the email matches case-insensitively', async () => {
      const newbie = await mkUser('newbie@volt.test', 'Newbie');
      const inv = await teams.invite(owner.id, teamId, 'NewBie@Volt.TEST');
      const r = await teams.acceptInvite(newbie.id, inv.code, newbie.email);
      expect(r).toMatchObject({ teamId, alreadyMember: false, team: { id: teamId } });
      expect(typeof r.team.name).toBe('string');
      const m = await prisma.teamMember.findFirst({ where: { teamId, userId: newbie.id } });
      expect(m?.role).toBe('EDITOR');
    });

    it('rejects a different account with 403 INVITE_EMAIL_MISMATCH; invite stays usable', async () => {
      const inv = await teams.invite(owner.id, teamId, 'someone@volt.test');
      await expectAppError(
        teams.acceptInvite(outsider.id, inv.code, outsider.email),
        'INVITE_EMAIL_MISMATCH',
        403,
      );
      expect(await prisma.teamMember.findFirst({ where: { teamId, userId: outsider.id } })).toBeNull();
      const stored = await prisma.teamInvite.findUniqueOrThrow({ where: { id: inv.id } });
      expect(stored.acceptedAt).toBeNull();
    });

    it('unknown code → 404 INVITE_NOT_FOUND', async () => {
      await expectAppError(
        teams.acceptInvite(outsider.id, 'no-such-code-123', outsider.email),
        'INVITE_NOT_FOUND',
        404,
      );
    });

    it('expired → 410 INVITE_EXPIRED, used → 409 INVITE_ALREADY_ACCEPTED (unchanged)', async () => {
      const expired = await prisma.teamInvite.create({
        data: {
          teamId,
          email: outsider.email,
          code: 'expired-code-0001',
          createdBy: owner.id,
          expiresAt: new Date(Date.now() - 1000),
        },
      });
      await expectAppError(
        teams.acceptInvite(outsider.id, expired.code, outsider.email),
        'INVITE_EXPIRED',
        410,
      );
      const used = await prisma.teamInvite.create({
        data: {
          teamId,
          email: outsider.email,
          code: 'used-code-000001',
          createdBy: owner.id,
          expiresAt: new Date(Date.now() + 86_400_000),
          acceptedAt: new Date(),
        },
      });
      await expectAppError(
        teams.acceptInvite(outsider.id, used.code, outsider.email),
        'INVITE_ALREADY_ACCEPTED',
        409,
      );
    });
  });

  // ─────────────────────────────────────────────────────────
  // F1-04 server-side blanking of secret values on push
  // ─────────────────────────────────────────────────────────

  describe('secret blanking on push', () => {
    const PLAINTEXT = 'pl41nt3xt-s3cret';

    const countPlaintext = async () => {
      const rows = await prisma.$queryRawUnsafe<Array<{ n: bigint }>>(
        `SELECT (
           (SELECT count(*) FROM environments WHERE variables::text LIKE $1) +
           (SELECT count(*) FROM collections WHERE variables::text LIKE $1) +
           (SELECT count(*) FROM conflict_log WHERE previous_state::text LIKE $1)
         ) AS n`,
        `%${PLAINTEXT}%`,
      );
      return Number(rows[0]!.n);
    };

    it('secret values and localValue never reach Postgres; non-secret values kept', async () => {
      const envId = randomUUID();
      const colId = randomUUID();
      const vars = [
        { key: 'token', value: PLAINTEXT, secret: true, localValue: PLAINTEXT },
        { key: 'host', value: 'api.example.com', localValue: PLAINTEXT },
      ];
      await syncCtl.push(
        editor,
        pushInput(wsId, '0', [
          envChange(envId, 'Env', vars),
          {
            op: 'upsert',
            table: 'collection',
            rowId: colId,
            data: { id: colId, name: 'Col', variables: vars },
          },
        ]),
      );
      // Second push updates both rows (exercises the update path + conflict_log).
      await syncCtl.push(
        editor,
        pushInput(wsId, '2', [
          envChange(envId, 'Env', vars),
          {
            op: 'upsert',
            table: 'collection',
            rowId: colId,
            data: { id: colId, name: 'Col', variables: vars },
          },
        ]),
      );

      expect(await countPlaintext()).toBe(0);
      const expected = [
        { key: 'token', value: '', secret: true },
        { key: 'host', value: 'api.example.com' },
      ];
      expect((await prisma.environment.findUniqueOrThrow({ where: { id: envId } })).variables).toEqual(
        expected,
      );
      expect((await prisma.collection.findUniqueOrThrow({ where: { id: colId } })).variables).toEqual(
        expected,
      );
      const pulled = await syncCtl.pull(viewer, wsId, '0');
      expect(JSON.stringify(pulled)).not.toContain(PLAINTEXT);
    });

    it('restoring a conflict that still holds plaintext writes a blanked value', async () => {
      const envId = randomUUID();
      await syncCtl.push(editor, pushInput(wsId, '0', [envChange(envId, 'Env')]));
      const c = await prisma.conflictLog.create({
        data: {
          workspaceId: wsId,
          table: 'environment',
          rowId: envId,
          overwrittenBy: editor.id,
          previousState: {
            id: envId,
            name: 'Old',
            variables: [{ key: 'token', value: PLAINTEXT, secret: true }],
          },
        },
      });
      await syncCtl.restoreConflict(editor, c.id);
      const env = await prisma.environment.findUniqueOrThrow({ where: { id: envId } });
      expect(env.variables).toEqual([{ key: 'token', value: '', secret: true }]);
    });
  });

  // ─────────────────────────────────────────────────────────
  // F1-05 one-off scrub migration
  // ─────────────────────────────────────────────────────────

  describe('scrub migration', () => {
    const runMigration = async () => {
      const sql = readFileSync(MIGRATION_SQL, 'utf8')
        .split('\n')
        .filter((l) => !l.trimStart().startsWith('--'))
        .join('\n');
      for (const stmt of sql.split(/;\s*$/m).map((s) => s.trim()).filter(Boolean)) {
        await prisma.$executeRawUnsafe(stmt);
      }
    };

    const snapshot = async () => ({
      envs: await prisma.environment.findMany({ orderBy: { id: 'asc' } }),
      cols: await prisma.collection.findMany({ orderBy: { id: 'asc' } }),
      conflicts: await prisma.conflictLog.findMany({ orderBy: { id: 'asc' } }),
      ws: await prisma.workspace.findUniqueOrThrow({ where: { id: wsId } }),
    });

    it('blanks secrets in environments, collections, conflict_log; keeps revisions and other values', async () => {
      const secretVars = [
        { key: 'token', value: 'tok-plain', secret: true, enabled: true },
        { key: 'host', value: 'h.example', enabled: true },
        { key: 'empty', value: '', secret: true },
      ];
      const plainVars = [{ key: 'a', value: '1' }];
      const envSecret = randomUUID();
      const envPlain = randomUUID();
      const colSecret = randomUUID();
      // Seed directly (bypasses the push scrub, like rows written before F1-04).
      await prisma.workspace.update({ where: { id: wsId }, data: { currentRevision: 9n } });
      await prisma.environment.createMany({
        data: [
          { id: envSecret, workspaceId: wsId, name: 'S', variables: secretVars, revision: 7n },
          { id: envPlain, workspaceId: wsId, name: 'P', variables: plainVars, revision: 8n },
        ],
      });
      await prisma.collection.create({
        data: { id: colSecret, workspaceId: wsId, name: 'C', variables: secretVars, revision: 9n },
      });
      await prisma.conflictLog.createMany({
        data: [
          {
            workspaceId: wsId,
            table: 'environment',
            rowId: envSecret,
            overwrittenBy: owner.id,
            previousState: { id: envSecret, name: 'S', revision: '3', variables: secretVars },
          },
          {
            workspaceId: wsId,
            table: 'request',
            rowId: randomUUID(),
            overwrittenBy: owner.id,
            previousState: { id: 'r', name: 'req', headers: [] },
          },
        ],
      });

      const before = await snapshot();
      await runMigration();
      const after = await snapshot();

      const blanked = [
        { key: 'token', value: '', secret: true, enabled: true },
        { key: 'host', value: 'h.example', enabled: true },
        { key: 'empty', value: '', secret: true },
      ];
      const env = after.envs.find((e) => e.id === envSecret)!;
      expect(env.variables).toEqual(blanked);
      expect(after.cols[0]!.variables).toEqual(blanked);
      const envConflict = after.conflicts.find((c) => c.table === 'environment')!;
      expect(envConflict.previousState).toEqual({
        id: envSecret,
        name: 'S',
        revision: '3',
        variables: blanked,
      });

      // Untouched: non-secret rows, unrelated conflicts, revisions, updated_at.
      expect(after.envs.find((e) => e.id === envPlain)).toEqual(
        before.envs.find((e) => e.id === envPlain),
      );
      expect(after.conflicts.find((c) => c.table === 'request')).toEqual(
        before.conflicts.find((c) => c.table === 'request'),
      );
      for (const [b, a] of [
        ...before.envs.map((e, i) => [e, after.envs[i]!] as const),
        ...before.cols.map((c, i) => [c, after.cols[i]!] as const),
      ]) {
        expect(a.revision).toBe(b.revision);
        expect(a.updatedAt).toEqual(b.updatedAt);
      }
      expect(after.ws.currentRevision).toBe(9n);

      // No plaintext secret left anywhere.
      const left = await prisma.$queryRawUnsafe<Array<{ n: bigint }>>(
        `SELECT (
           (SELECT count(*) FROM environments WHERE variables::text LIKE '%tok-plain%') +
           (SELECT count(*) FROM collections WHERE variables::text LIKE '%tok-plain%') +
           (SELECT count(*) FROM conflict_log WHERE previous_state::text LIKE '%tok-plain%')
         ) AS n`,
      );
      expect(Number(left[0]!.n)).toBe(0);

      // Re-run: no error, no change. Helper functions are dropped again.
      await runMigration();
      expect(await snapshot()).toEqual(after);
      const fns = await prisma.$queryRawUnsafe<unknown[]>(
        `SELECT 1 FROM pg_proc WHERE proname LIKE 'volt_f105_%'`,
      );
      expect(fns).toHaveLength(0);
    });
  });
});
