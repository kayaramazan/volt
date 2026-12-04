import { describe, it, expect, beforeAll, afterAll, beforeEach, vi } from 'vitest';
import { prisma, TeamRole } from '@volt/db';
import { randomUUID } from 'node:crypto';
import argon2 from 'argon2';

import { PUSH_CHUNK_MAX_CHANGES, type SyncChange } from '@volt/shared';
import { SyncService, SYNC_PUSH_TX_TIMEOUT_MS } from '../src/sync/sync.service';
import { SyncStreamService } from '../src/sync/sync-stream.service';
import { AppError } from '../src/common/app.error';
import { dbTestsEnabled } from './db-guard';

// DB-backed: only runs under `pnpm test:db` (throwaway container).
describe.skipIf(!dbTestsEnabled())('SyncService — last-write-wins', () => {
  let sync: SyncService;
  let userIdA: string;
  let userIdB: string;
  let workspaceId: string;

  beforeAll(async () => {
    // Construct directly: vitest's esbuild transform doesn't emit decorator
    // metadata, so Nest's DI would inject `undefined` for the stream service.
    sync = new SyncService(new SyncStreamService());
  });

  beforeEach(async () => {
    // Clean slate
    await prisma.conflictLog.deleteMany();
    await prisma.changeLog.deleteMany();
    await prisma.environment.deleteMany();
    await prisma.apiRequest.deleteMany();
    await prisma.collection.deleteMany();
    await prisma.workspace.deleteMany();
    await prisma.teamMember.deleteMany();
    await prisma.team.deleteMany();
    await prisma.session.deleteMany();
    await prisma.device.deleteMany();
    await prisma.user.deleteMany();

    const passwordHash = await argon2.hash('test-password');
    const userA = await prisma.user.create({
      data: { email: 'a@volt.test', passwordHash, name: 'Alice' },
    });
    const userB = await prisma.user.create({
      data: { email: 'b@volt.test', passwordHash, name: 'Bob' },
    });
    userIdA = userA.id;
    userIdB = userB.id;

    const team = await prisma.team.create({
      data: {
        name: 'Test Team',
        ownerId: userIdA,
        members: {
          create: [
            { userId: userIdA, role: TeamRole.OWNER },
            { userId: userIdB, role: TeamRole.EDITOR },
          ],
        },
      },
    });

    const workspace = await prisma.workspace.create({
      data: { name: 'WS', ownerTeamId: team.id, currentRevision: 0n },
    });
    workspaceId = workspace.id;
  });

  afterAll(async () => {
    await prisma.$disconnect();
  });

  it('applies a single change and increments revision', async () => {
    const requestId = randomUUID();
    const result = await sync.push(userIdA, workspaceId, '0', [
      {
        op: 'upsert',
        table: 'request',
        rowId: requestId,
        data: {
          id: requestId,
          name: 'Test request',
          method: 'GET',
          url: 'https://example.com',
        },
      },
    ]);

    expect(result.newRevision).toBe('1');
    expect(result.applied).toHaveLength(1);
    expect(result.applied[0]?.revision).toBe('1');

    const stored = await prisma.apiRequest.findUnique({ where: { id: requestId } });
    expect(stored?.name).toBe('Test request');
    expect(stored?.revision).toBe(1n);
  });

  it('rejects push with stale baseRevision and returns 409 with currentRevision', async () => {
    // Alice pushes first
    const requestId = randomUUID();
    await sync.push(userIdA, workspaceId, '0', [
      {
        op: 'upsert',
        table: 'request',
        rowId: requestId,
        data: { id: requestId, name: 'Alice version', method: 'GET', url: 'https://x' },
      },
    ]);

    // Bob tries to push from same baseRevision (still 0)
    let caught: AppError | undefined;
    try {
      await sync.push(userIdB, workspaceId, '0', [
        {
          op: 'upsert',
          table: 'request',
          rowId: requestId,
          data: { id: requestId, name: 'Bob version', method: 'GET', url: 'https://y' },
        },
      ]);
    } catch (e) {
      caught = e as AppError;
    }

    expect(caught).toBeInstanceOf(AppError);
    expect(caught?.code).toBe('REVISION_CONFLICT');
    expect(caught?.status).toBe(409);
    expect(caught?.extra?.currentRevision).toBe('1');

    // Alice's version remains
    const stored = await prisma.apiRequest.findUnique({ where: { id: requestId } });
    expect(stored?.name).toBe('Alice version');
  });

  it('last-write-wins after Bob pulls and re-pushes from updated revision', async () => {
    const requestId = randomUUID();

    // Alice pushes first
    const aliceResult = await sync.push(userIdA, workspaceId, '0', [
      {
        op: 'upsert',
        table: 'request',
        rowId: requestId,
        data: { id: requestId, name: 'Alice version', method: 'GET', url: 'https://x' },
      },
    ]);

    // Bob pulls — sees Alice's change
    const pullResult = await sync.pull(workspaceId, '0');
    expect(pullResult.currentRevision).toBe('1');
    expect(pullResult.changes).toHaveLength(1);

    // Bob now pushes with the updated baseRevision
    const bobResult = await sync.push(userIdB, workspaceId, aliceResult.newRevision, [
      {
        op: 'upsert',
        table: 'request',
        rowId: requestId,
        data: { id: requestId, name: 'Bob version', method: 'GET', url: 'https://y' },
      },
    ]);

    expect(bobResult.newRevision).toBe('2');

    // Bob's version wins
    const stored = await prisma.apiRequest.findUnique({ where: { id: requestId } });
    expect(stored?.name).toBe('Bob version');

    // F4: Alice's overwritten values are in the change log (only the changed
    // fields), written by Bob; conflict_log takes no new rows.
    const entries = await prisma.changeLog.findMany({ where: { workspaceId, rowId: requestId }, orderBy: { revision: 'asc' } });
    expect(entries.map((e) => [e.op, e.actorId])).toEqual([['create', userIdA], ['update', userIdB]]);
    expect(entries[1]!.fields).toEqual(['name', 'url']);
    expect(entries[1]!.before).toEqual({ name: 'Alice version', url: 'https://x' });
    expect(await sync.listConflicts(workspaceId)).toHaveLength(0);
  });

  it('restoreConflict reapplies the overwritten state as a new revision', async () => {
    const requestId = randomUUID();

    // Alice pushes, Bob overwrites
    await sync.push(userIdA, workspaceId, '0', [
      {
        op: 'upsert',
        table: 'request',
        rowId: requestId,
        data: { id: requestId, name: 'Alice version', method: 'GET', url: 'https://x' },
      },
    ]);
    await sync.push(userIdB, workspaceId, '1', [
      {
        op: 'upsert',
        table: 'request',
        rowId: requestId,
        data: { id: requestId, name: 'Bob version', method: 'GET', url: 'https://y' },
      },
    ]);

    // Alice restores her version from a conflict row written before F4.
    const old = await prisma.conflictLog.create({
      data: { workspaceId, table: 'request', rowId: requestId, previousState: { id: requestId, name: 'Alice version', method: 'GET', url: 'https://x' }, overwrittenBy: userIdB },
    });
    const conflicts = await sync.listConflicts(workspaceId);
    expect(conflicts).toHaveLength(1);
    expect(conflicts[0]!.author).toMatchObject({ id: userIdB });
    await sync.restoreConflict(userIdA, await sync.findConflict(old.id));

    // Now Alice's version is back
    const stored = await prisma.apiRequest.findUnique({ where: { id: requestId } });
    expect(stored?.name).toBe('Alice version');
    expect(stored?.revision).toBe(3n);

    // F4: the restore is a history entry (op restore) holding Bob's values; no new conflict row.
    const last = await prisma.changeLog.findFirstOrThrow({ where: { workspaceId, rowId: requestId }, orderBy: { revision: 'desc' } });
    expect(last).toMatchObject({ op: 'restore', actorId: userIdA, before: { name: 'Bob version', url: 'https://y' } });
    expect(await sync.listConflicts(workspaceId)).toHaveLength(1);
  });

  it('delete is a sync operation, logged as conflict', async () => {
    const requestId = randomUUID();
    await sync.push(userIdA, workspaceId, '0', [
      {
        op: 'upsert',
        table: 'request',
        rowId: requestId,
        data: { id: requestId, name: 'Will be deleted', method: 'GET', url: 'https://x' },
      },
    ]);

    await sync.push(userIdB, workspaceId, '1', [
      { op: 'delete', table: 'request', rowId: requestId },
    ]);

    // Soft delete: row still exists with deletedAt set
    const stored = await prisma.apiRequest.findUnique({ where: { id: requestId } });
    expect(stored?.deletedAt).toBeInstanceOf(Date);
    expect(stored?.revision).toBe(2n);

    // Pull returns it as a delete operation
    const pull = await sync.pull(workspaceId, '1');
    expect(pull.changes).toHaveLength(1);
    expect(pull.changes[0]?.op).toBe('delete');
  });

  it('pull returns rows ordered by revision ASC across tables', async () => {
    // Mix of operations across tables
    const collId = randomUUID();
    const reqId = randomUUID();
    const envId = randomUUID();

    await sync.push(userIdA, workspaceId, '0', [
      { op: 'upsert', table: 'collection', rowId: collId, data: { id: collId, name: 'C1' } },
      { op: 'upsert', table: 'request', rowId: reqId, data: { id: reqId, name: 'R1', method: 'GET', url: 'https://x' } },
      { op: 'upsert', table: 'environment', rowId: envId, data: { id: envId, name: 'E1' } },
    ]);

    const pull = await sync.pull(workspaceId, '0');
    expect(pull.changes).toHaveLength(3);
    // Revisions should be 1, 2, 3 in order
    expect(pull.changes.map((c) => c.revision)).toEqual(['1', '2', '3']);
    expect(pull.currentRevision).toBe('3');
  });

  // P-01: the client splits a large workspace into sequential chunks, each
  // based on the revision returned by the previous one.
  it('accepts a large workspace pushed as sequential 200-change chunks', async () => {
    const collectionId = randomUUID();
    const changes: SyncChange[] = [
      { op: 'upsert', table: 'collection', rowId: collectionId, data: { id: collectionId, name: 'Root', parentId: null } },
      ...Array.from({ length: 1000 }, (_, i): SyncChange => {
        const id = randomUUID();
        return {
          op: 'upsert',
          table: 'request',
          rowId: id,
          data: { id, collectionId, name: `R ${i}`, method: 'GET', url: `https://x/${i}` },
        };
      }),
    ];
    let base = '0';
    let chunks = 0;
    for (let i = 0; i < changes.length; i += PUSH_CHUNK_MAX_CHANGES) {
      const res = await sync.push(userIdA, workspaceId, base, changes.slice(i, i + PUSH_CHUNK_MAX_CHANGES));
      expect(res.applied).toHaveLength(Math.min(PUSH_CHUNK_MAX_CHANGES, changes.length - i));
      base = res.newRevision;
      chunks += 1;
    }
    expect(chunks).toBe(6);
    expect(base).toBe(String(changes.length));
    expect(await prisma.apiRequest.count({ where: { workspaceId } })).toBe(1000);

    // A teammate pulling from the middle sees exactly the later chunks.
    const pull = await sync.pull(workspaceId, '400');
    expect(pull.changes).toHaveLength(changes.length - 400);
    expect(pull.currentRevision).toBe(String(changes.length));

    // A chunk based on a pre-chunk revision is still a 409 (pull-then-retry).
    await expect(sync.push(userIdA, workspaceId, '200', changes.slice(0, 1))).rejects.toMatchObject({
      code: 'REVISION_CONFLICT',
      status: 409,
    });
  });

  it('runs the push transaction with the 15 s timeout and leaves no partial chunk on failure', async () => {
    expect(SYNC_PUSH_TX_TIMEOUT_MS).toBe(15_000);
    const spy = vi.spyOn(prisma, '$transaction');
    try {
      const id = randomUUID();
      await sync.push(userIdA, workspaceId, '0', [
        { op: 'upsert', table: 'request', rowId: id, data: { id, name: 'T', method: 'GET', url: 'https://t' } },
      ]);
      expect(spy).toHaveBeenCalledWith(expect.any(Function), { timeout: SYNC_PUSH_TX_TIMEOUT_MS });
    } finally {
      spy.mockRestore();
    }

    // Timeout path: an interactive transaction that outlives its timeout is
    // rolled back as a whole, so a timed-out chunk never half-applies and the
    // client can safely retry it from the same baseRevision.
    const id2 = randomUUID();
    await expect(
      prisma.$transaction(
        async (tx) => {
          await tx.workspace.update({ where: { id: workspaceId }, data: { currentRevision: 99n } });
          await new Promise((r) => setTimeout(r, 300));
          await tx.workspace.findUniqueOrThrow({ where: { id: workspaceId } });
        },
        { timeout: 100 },
      ),
    ).rejects.toThrow();
    const ws = await prisma.workspace.findUniqueOrThrow({ where: { id: workspaceId } });
    expect(ws.currentRevision).toBe(1n);
    const retry = await sync.push(userIdA, workspaceId, '1', [
      { op: 'upsert', table: 'request', rowId: id2, data: { id: id2, name: 'T2', method: 'GET', url: 'https://t2' } },
    ]);
    expect(retry.newRevision).toBe('2');
  });
  // Tester: drive the REAL push body through a transaction that outlives its timeout.
  it('a real 200-change push whose transaction exceeds the timeout rolls back completely', async () => {
    const orig = prisma.$transaction.bind(prisma) as (fn: (tx: any) => Promise<unknown>, o?: unknown) => Promise<unknown>;
    const spy = vi.spyOn(prisma, '$transaction').mockImplementation(((fn: (tx: any) => Promise<unknown>) =>
      orig(
        async (tx: any) => {
          const r = await fn(tx); // all writes executed inside the tx
          await new Promise((res) => setTimeout(res, 400)); // outlive the 150 ms timeout
          await tx.workspace.findUniqueOrThrow({ where: { id: workspaceId } });
          return r;
        },
        { timeout: 150 },
      )) as never);
    const before = await prisma.workspace.findUniqueOrThrow({ where: { id: workspaceId } });
    const changes: SyncChange[] = Array.from({ length: 200 }, (_, i): SyncChange => {
      const id = randomUUID();
      return { op: 'upsert', table: 'request', rowId: id, data: { id, name: `T${i}`, method: 'GET', url: 'https://t' } };
    });
    try {
      await expect(sync.push(userIdA, workspaceId, String(before.currentRevision), changes)).rejects.toBeTruthy();
    } finally {
      spy.mockRestore();
    }
    const after = await prisma.workspace.findUniqueOrThrow({ where: { id: workspaceId } });
    expect(after.currentRevision).toBe(before.currentRevision);
    expect(await prisma.apiRequest.count({ where: { workspaceId } })).toBe(0);
    // Same chunk retried from the same base succeeds.
    const ok = await sync.push(userIdA, workspaceId, String(before.currentRevision), changes);
    expect(ok.applied).toHaveLength(200);
  });
});
