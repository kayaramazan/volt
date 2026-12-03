// F3 review round 2 (functional): R3 writer column on both registry tables,
// rows created before `updated_by` had a value, and the migration SQL.
import { describe, it, expect, beforeEach, afterAll } from 'vitest';
import { prisma, TeamRole } from '@volt/db';
import { randomUUID } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';

import { SyncService } from '../src/sync/sync.service';
import { ChangeHistoryService } from '../src/sync/change-history.service';
import { SyncStreamService } from '../src/sync/sync-stream.service';
import { SyncController } from '../src/sync/sync.controller';
import { WorkspaceService } from '../src/workspace/workspace.service';
import { TeamService } from '../src/team/team.service';
import { MailService } from '../src/mail/mail.service';
import type { RequestUser } from '../src/common/decorators/current-user.decorator';
import { dbTestsEnabled } from './db-guard';

const node = (id: string) => ({ id, requestId: `req-${id}`, x: 0, y: 0, extracts: [] });
const board = (ids: string[]) => ({ nodes: ids.map(node), edges: [], stopOnFailure: true, failOnHttpError: true });

describe.skipIf(!dbTestsEnabled())('F3 round 2: R3 writer column and migration SQL', () => {
  const streams = new SyncStreamService();
  const sync = new SyncService(streams);
  const history = new ChangeHistoryService(sync);
  const ctl = new SyncController(sync, streams, new WorkspaceService(new TeamService(MailService.disabled())));
  let alice: RequestUser;
  let bob: RequestUser;
  let wsId: string;

  const mkUser = async (email: string, name: string): Promise<RequestUser> => {
    const u = await prisma.user.create({ data: { email, passwordHash: 'x', name } });
    return { id: u.id, email: u.email, name: u.name };
  };
  const cur = async () => (await prisma.workspace.findUniqueOrThrow({ where: { id: wsId } })).currentRevision.toString();
  const push = async (user: RequestUser, changes: unknown[]) =>
    ctl.push(user, { workspaceId: wsId, baseRevision: await cur(), changes } as never);
  // F4: the change log replaced conflict_log writes (which must stay empty).
  const logs = (table: string) => prisma.changeLog.findMany({ where: { workspaceId: wsId, table }, orderBy: { revision: 'asc' } });
  const undo = (table: 'globals' | 'chain_board', rowId: string, revision: bigint) =>
    history.restore(alice.id, wsId, table, rowId, (revision - 1n).toString());

  beforeEach(async () => {
    await prisma.$executeRawUnsafe('TRUNCATE users, teams, workspaces CASCADE');
    alice = await mkUser('a@volt.test', 'Alice');
    bob = await mkUser('b@volt.test', 'Bob');
    const team = await prisma.team.create({
      data: { name: 'T', ownerId: alice.id, members: { create: [{ userId: alice.id, role: TeamRole.OWNER }, { userId: bob.id, role: TeamRole.EDITOR }] } },
    });
    wsId = (await prisma.workspace.create({ data: { name: 'WS', ownerTeamId: team.id } })).id;
  });
  afterAll(async () => {
    await prisma.$executeRawUnsafe('TRUNCATE users, teams, workspaces CASCADE');
    await prisma.$disconnect();
  });

  it('globals: updated_by is set; one user\'s repeated saves coalesce into one entry; another user\'s overwrite starts one and undoing it restores', async () => {
    const g = (v: string) => ({ op: 'upsert', table: 'globals', rowId: wsId, data: { id: wsId, variables: [{ key: 'k', value: v, enabled: true, secret: false }] } });
    for (let i = 1; i <= 4; i++) await push(alice, [g(`a${i}`)]);
    expect((await logs('globals')).map((l) => l.op)).toEqual(['create', 'update']);
    expect((await prisma.workspaceGlobals.findUniqueOrThrow({ where: { id: wsId } })).updatedBy).toBe(alice.id);
    await push(bob, [g('bob')]);
    let l = await logs('globals');
    expect(l).toHaveLength(3);
    expect(JSON.stringify(l[2]!.before)).toContain('a4');
    await push(bob, [g('bob2')]); // same writer again: coalesced
    l = await logs('globals');
    expect(l).toHaveLength(3);
    await undo('globals', wsId, l[2]!.revision);
    expect(JSON.stringify((await prisma.workspaceGlobals.findUniqueOrThrow({ where: { id: wsId } })).variables)).toContain('a4');
    expect(await prisma.conflictLog.count()).toBe(0);
  });

  it('a row written before updated_by had a value (NULL): the next write is logged, undo works, the writer is then recorded', async () => {
    const id = randomUUID();
    const rev = (await prisma.workspace.update({ where: { id: wsId }, data: { currentRevision: { increment: 1 } } })).currentRevision;
    await prisma.chainBoard.create({ data: { id, workspaceId: wsId, name: 'old', board: board(['o1']), revision: rev } });
    expect((await prisma.chainBoard.findUniqueOrThrow({ where: { id } })).updatedBy).toBeNull();
    await prisma.workspaceGlobals.create({ data: { id: wsId, workspaceId: wsId, variables: [{ key: 'k', value: 'old', enabled: true, secret: false }], revision: rev } });

    const up = (n: string) => ({ op: 'upsert', table: 'chain_board', rowId: id, data: { id, name: n, board: board([n]) } });
    await push(alice, [up('new1')]);
    let l = await logs('chain_board');
    expect(l).toHaveLength(1);
    expect((l[0]!.before as { name: string }).name).toBe('old');
    await push(alice, [up('new2')]);
    l = await logs('chain_board');
    expect(l).toHaveLength(1); // coalesced: older before kept
    expect((l[0]!.before as { name: string }).name).toBe('old');
    expect((await prisma.chainBoard.findUniqueOrThrow({ where: { id } })).updatedBy).toBe(alice.id);
    await undo('chain_board', id, l[0]!.revision);
    expect((await prisma.chainBoard.findUniqueOrThrow({ where: { id } })).name).toBe('old');

    await push(alice, [{ op: 'upsert', table: 'globals', rowId: wsId, data: { id: wsId, variables: [] } }]);
    l = await logs('globals');
    expect(l).toHaveLength(1);
    await undo('globals', wsId, l[0]!.revision);
    expect(JSON.stringify((await prisma.workspaceGlobals.findUniqueOrThrow({ where: { id: wsId } })).variables)).toContain('old');
  });

  it('every delete is logged (op delete), restorable, and the writer column never leaks into before', async () => {
    const id = randomUUID();
    await push(alice, [{ op: 'upsert', table: 'chain_board', rowId: id, data: { id, name: 'x', board: board(['a']) } }]);
    await push(alice, [{ op: 'delete', table: 'chain_board', rowId: id }]);
    await push(alice, [{ op: 'upsert', table: 'chain_board', rowId: id, data: { id, name: 'x2', board: board(['a']) } }]);
    await push(bob, [{ op: 'delete', table: 'chain_board', rowId: id }]);
    const l = await logs('chain_board');
    expect(l.map((x) => [x.op, x.actorId])).toEqual([
      ['create', alice.id],
      ['delete', alice.id],
      ['create', alice.id],
      ['delete', bob.id],
    ]);
    for (const x of l) {
      expect(x.before ?? {}).not.toHaveProperty('updatedBy');
      expect(x.before ?? {}).not.toHaveProperty('updated_by');
    }
    await undo('chain_board', id, l[3]!.revision);
    expect(await prisma.chainBoard.findUniqueOrThrow({ where: { id } })).toMatchObject({ name: 'x2', deletedAt: null });
    expect(await prisma.conflictLog.count()).toBe(0);
  });

  // Round 3 #5 (was a defect): the foreign keys are inline in CREATE TABLE IF NOT EXISTS, so a second run is a no-op.
  it('migration SQL: every statement can be applied a second time (idempotent), nothing in it drops or rewrites', async () => {
    const dir = path.resolve(__dirname, '../../../packages/db/prisma/migrations/20261210100000_sync_scope_f3');
    const sql = fs.readFileSync(path.join(dir, 'migration.sql'), 'utf8');
    const stmts = sql
      .split('\n')
      .filter((l) => !l.trim().startsWith('--'))
      .join('\n')
      .split(';')
      .map((s) => s.trim())
      .filter(Boolean);
    expect(stmts.length).toBeGreaterThan(5);
    // expand-only: no DROP / ALTER ... DROP / RENAME / UPDATE / DELETE outside comments
    for (const s of stmts) expect(s.replace(/ON (UPDATE|DELETE) CASCADE/gi, '')).not.toMatch(/\b(DROP|RENAME|UPDATE|DELETE|TRUNCATE)\b/i);
    const failed: string[] = [];
    for (const s of stmts) {
      try {
        await prisma.$executeRawUnsafe(s);
      } catch (e) {
        failed.push(`${s.split('\n')[0]!.slice(0, 90)} -> ${(e as Error).message.split('\n').pop()}`);
      }
    }
    expect(failed).toEqual([]);
  });
});
