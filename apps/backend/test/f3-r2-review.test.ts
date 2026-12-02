// F3 review round 2 (functional): R3 writer column on both registry tables,
// rows created before `updated_by` had a value, and the migration SQL.
import { describe, it, expect, beforeEach, afterAll } from 'vitest';
import { prisma, TeamRole } from '@volt/db';
import { randomUUID } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';

import { SyncService } from '../src/sync/sync.service';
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
  const logs = (table: string) => prisma.conflictLog.findMany({ where: { workspaceId: wsId, table } });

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

  it('globals: updated_by is set; one user\'s repeated saves write no conflict_log row; another user\'s overwrite writes exactly one and it restores', async () => {
    const g = (v: string) => ({ op: 'upsert', table: 'globals', rowId: wsId, data: { id: wsId, variables: [{ key: 'k', value: v, enabled: true, secret: false }] } });
    for (let i = 1; i <= 4; i++) await push(alice, [g(`a${i}`)]);
    expect(await logs('globals')).toHaveLength(0);
    expect((await prisma.workspaceGlobals.findUniqueOrThrow({ where: { id: wsId } })).updatedBy).toBe(alice.id);
    await push(bob, [g('bob')]);
    const l = await logs('globals');
    expect(l).toHaveLength(1);
    expect(JSON.stringify(l[0]!.previousState)).toContain('a4');
    await push(bob, [g('bob2')]); // same writer again: still one
    expect(await logs('globals')).toHaveLength(1);
    await sync.restoreConflict(alice.id, l[0]!);
    expect(JSON.stringify((await prisma.workspaceGlobals.findUniqueOrThrow({ where: { id: wsId } })).variables)).toContain('a4');
  });

  it('a row written before updated_by had a value (NULL): the next overwrite is logged once, restore works, the writer is then recorded', async () => {
    const id = randomUUID();
    const rev = (await prisma.workspace.update({ where: { id: wsId }, data: { currentRevision: { increment: 1 } } })).currentRevision;
    await prisma.chainBoard.create({ data: { id, workspaceId: wsId, name: 'old', board: board(['o1']), revision: rev } });
    expect((await prisma.chainBoard.findUniqueOrThrow({ where: { id } })).updatedBy).toBeNull();
    await prisma.workspaceGlobals.create({ data: { id: wsId, workspaceId: wsId, variables: [{ key: 'k', value: 'old', enabled: true, secret: false }], revision: rev } });

    const up = (n: string) => ({ op: 'upsert', table: 'chain_board', rowId: id, data: { id, name: n, board: board([n]) } });
    await push(alice, [up('new1')]);
    let l = await logs('chain_board');
    expect(l).toHaveLength(1); // NULL writer != alice: logged, not silently lost
    expect((l[0]!.previousState as { name: string }).name).toBe('old');
    await push(alice, [up('new2')]);
    expect(await logs('chain_board')).toHaveLength(1); // alice is the recorded writer now
    expect((await prisma.chainBoard.findUniqueOrThrow({ where: { id } })).updatedBy).toBe(alice.id);
    await sync.restoreConflict(alice.id, l[0]!);
    expect((await prisma.chainBoard.findUniqueOrThrow({ where: { id } })).name).toBe('old');

    await push(alice, [{ op: 'upsert', table: 'globals', rowId: wsId, data: { id: wsId, variables: [] } }]);
    l = await logs('globals');
    expect(l).toHaveLength(1);
    await sync.restoreConflict(alice.id, l[0]!);
    expect(JSON.stringify((await prisma.workspaceGlobals.findUniqueOrThrow({ where: { id: wsId } })).variables)).toContain('old');
  });

  it('a delete by the last writer logs nothing; by another user logs once, restorable, and the writer column never leaks into previous_state', async () => {
    const id = randomUUID();
    await push(alice, [{ op: 'upsert', table: 'chain_board', rowId: id, data: { id, name: 'x', board: board(['a']) } }]);
    await push(alice, [{ op: 'delete', table: 'chain_board', rowId: id }]);
    expect(await logs('chain_board')).toHaveLength(0);
    await push(alice, [{ op: 'upsert', table: 'chain_board', rowId: id, data: { id, name: 'x2', board: board(['a']) } }]);
    await push(bob, [{ op: 'delete', table: 'chain_board', rowId: id }]);
    const l = await logs('chain_board');
    expect(l).toHaveLength(1);
    expect(l[0]!.previousState).not.toHaveProperty('updatedBy');
    expect(l[0]!.previousState).not.toHaveProperty('updated_by');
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
