import { Injectable, Logger, Optional } from '@nestjs/common';
import { prisma, Prisma } from '@volt/db';
import {
  CollectionMocks,
  DELETED_USER_NAME,
  FOLDER_READ_ONLY_LIMIT,
  LEGACY_SYNC_TABLES,
  SYNC_VERSION,
  type FolderAccessOutput,
  type FetchedChange,
  type HistoryActor,
  type HistoryTable,
  type SyncChange,
  type SyncPullOutput,
  type SyncPushOutput,
  type SyncRefusedRow,
  type SyncRowLimitKey,
  type SyncTable,
} from '@volt/shared';

import { AppError } from '../common/app.error';
import { SyncStreamService } from './sync-stream.service';
import { scrubVariables } from './scrub-variables';
import { SERVER_SYNC_REGISTRY, serverDescriptorFor, type SyncRow } from './registry';
import {
  deleteEntryFor,
  entryFor,
  pruneChangeLog,
  retentionCutoff,
  writeChangeEntries,
  type PendingEntry,
} from './change-log';
import { EntitlementService, type Account } from '../entitlements/entitlement.service';
import { FolderAcl } from './folder-acl';

type Tx = Parameters<Parameters<typeof prisma.$transaction>[0]>[0];

/**
 * F8-03: per-push plan state. Each capped table is counted once per push (on
 * the first create or undelete that needs it), then tracked in memory.
 */
interface PushCtx {
  account: Account;
  /** Client handles per-row refusals (`refusals: true`). */
  refusals: boolean;
  refused: SyncRefusedRow[];
  live: Map<SyncRowLimitKey, number>;
  /** F4-01: change-log entries of this push, written once at its end. */
  entries: PendingEntry[];
  /** F4-03: this push is a restore (entries get op = 'restore'). */
  restore: boolean;
  /** F6-02: folder rules of the workspace for a non-owner pusher; null when
   *  there is no rule (or the pusher is the OWNER): no check at all. */
  acl: FolderAcl | null;
}

/** Returned by applyChange: the row was refused and not written. */
const REFUSED = 'refused' as const;

/**
 * Sync engine — implements last-write-wins with monotonic per-workspace revision.
 *
 * Push flow:
 *   1. Acquire advisory lock for workspace (serializes concurrent pushes)
 *   2. Re-read currentRevision under lock
 *   3. If baseRevision != currentRevision → REVISION_CONFLICT (client must pull first)
 *   4. For each change:
 *        a. Read existing row (if any)
 *        b. Increment workspace currentRevision
 *        c. Apply change with the new revision; note the changed fields'
 *           previous values (F4-01 change log)
 *   5. Write the change-log entries (coalesced per author) and prune expired
 *      ones (bounded), in the same transaction
 *   6. Release lock (automatic at transaction commit)
 *   7. Broadcast SSE 'change' event to subscribers
 *
 * Pull flow:
 *   1. Return all rows where revision > since, ordered ASC
 *   2. Include workspace's currentRevision for client to advance to
 *
 * The advisory lock + transaction guarantees: two concurrent pushes from the
 * same baseRevision will be serialized; the second will see updated
 * currentRevision and get a 409.
 */
/**
 * Interactive transaction timeout for a push. A 200-change chunk is ~600
 * queries; Prisma's 5 s default is too tight under advisory-lock contention
 * (docs/decisions/F0.5.md P-01). A timeout surfaces as 5xx, which clients
 * retry with backoff.
 */
export const SYNC_PUSH_TX_TIMEOUT_MS = 15_000;

@Injectable()
export class SyncService {
  private readonly logger = new Logger(SyncService.name);

  async push(
    userId: string,
    workspaceId: string,
    baseRevision: string,
    changes: SyncChange[],
    opts: { refusals?: boolean; restore?: boolean } = {},
  ): Promise<SyncPushOutput> {
    const result = await prisma.$transaction(async (tx) => {
      // Acquire advisory lock — serializes concurrent pushes for this workspace.
      // pg_advisory_xact_lock auto-releases at end of transaction.
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(${this.workspaceLockKey(workspaceId)})`;
      return this.pushLocked(tx, userId, workspaceId, BigInt(baseRevision), changes, opts);
    }, { timeout: SYNC_PUSH_TX_TIMEOUT_MS });

    // Notify SSE subscribers (outside the transaction — after commit)
    if (result.moved) this.streams.broadcastChange(workspaceId, result.newRevision);

    return {
      newRevision: result.newRevision.toString(),
      applied: result.applied,
      ...(opts.refusals ? { refused: result.refused } : {}),
    };
  }

  /** Tell open desktops of a workspace that it moved (after the writing transaction committed). */
  announce(workspaceId: string, revision: bigint): void {
    this.streams.broadcastChange(workspaceId, revision);
  }

  /**
   * The body of a push, for a transaction that already holds the workspace's
   * advisory lock (`push` takes it; F6-03 merge takes both locks itself and
   * calls this for the target). Writes the rows, the change log and the new
   * workspace revision; the caller commits and broadcasts.
   */
  async pushLocked(
    tx: Tx,
    userId: string,
    workspaceId: string,
    baseRev: bigint,
    changes: SyncChange[],
    opts: { refusals?: boolean; restore?: boolean } = {},
  ): Promise<{
    newRevision: bigint;
    applied: Array<{ table: SyncTable; rowId: string; revision: string }>;
    refused: SyncRefusedRow[];
    moved: boolean;
  }> {
    // Re-read currentRevision under lock — this is the authoritative value.
    const workspace = await tx.workspace.findUniqueOrThrow({
      where: { id: workspaceId },
      select: { currentRevision: true },
    });

    // F8-04: a lapsed account's over-cap workspace takes no writes. Checked
    // before the revision so a read-only client does not loop on 409s.
    const { account, ws } = await this.entitlements.forWorkspace(tx, workspaceId);
    await this.entitlements.assertWritable(tx, account, ws);
    const ctx: PushCtx = {
      account,
      refusals: !!opts.refusals,
      refused: [],
      live: new Map(),
      entries: [],
      restore: !!opts.restore,
      acl: ws.ownerTeamId ? await this.loadAcl(tx, ws.ownerTeamId, workspaceId, userId) : null,
    };

    if (workspace.currentRevision !== baseRev) {
      throw new AppError(
        'REVISION_CONFLICT',
        409,
        'Your workspace is out of date. Pull latest changes first.',
        {
          workspaceId,
          baseRevision: baseRev.toString(),
          currentRevision: workspace.currentRevision.toString(),
        },
      );
    }

    // Apply changes one by one. Each gets revision = currentRevision + 1, then increment.
    let revisionCounter = workspace.currentRevision;
    const applied: Array<{ table: SyncTable; rowId: string; revision: string }> = [];

    for (const change of changes) {
      const rev = revisionCounter + 1n;
      // A refused row is skipped: no revision, not in `applied`.
      if ((await this.applyChange(tx, workspaceId, userId, change, rev, ctx)) === REFUSED) continue;
      revisionCounter = rev;
      applied.push({
        table: change.table,
        rowId: change.rowId,
        revision: revisionCounter.toString(),
      });
    }

    // F4-01: change log in the same transaction, then a bounded prune of
    // entries past the plan's retention (no timer).
    await writeChangeEntries(tx, workspaceId, userId, ctx.entries);
    await pruneChangeLog(tx, workspaceId, retentionCutoff(this.entitlements.changeHistoryDays(account)));

    // Commit new currentRevision
    await tx.workspace.update({
      where: { id: workspaceId },
      data: { currentRevision: revisionCounter },
    });

    return { newRevision: revisionCounter, applied, refused: ctx.refused, moved: revisionCounter !== baseRev };
  }

  /**
   * `tables` (F3-00): which SyncTables to return. Omitted = the legacy three,
   * exactly what desktops older than F3 receive.
   */
  async pull(workspaceId: string, sinceStr: string, tables?: readonly SyncTable[]): Promise<SyncPullOutput> {
    const since = BigInt(sinceStr);
    const wanted = new Set<SyncTable>(tables ?? LEGACY_SYNC_TABLES);
    // F3-03: collection `mocks` only for desktops that name the tables (F3+).
    // A pull without `tables` gets exactly the pre-F3 payload.
    const withMocks = tables !== undefined;
    const none = Promise.resolve([] as never[]);
    const where = { workspaceId, revision: { gt: since } };

    const workspace = await prisma.workspace.findUniqueOrThrow({
      where: { id: workspaceId },
      select: { currentRevision: true },
    });

    // One query per requested table, in parallel.
    const registry = SERVER_SYNC_REGISTRY.filter((d) => wanted.has(d.table));
    const docsP = Promise.all(
      registry.map((d) => d.model(prisma).findMany({ where, orderBy: { revision: 'asc' } })),
    );
    const [collections, requests, environments, history] = await Promise.all([
      wanted.has('collection')
        ? prisma.collection.findMany({ where, orderBy: { revision: 'asc' } })
        : none,
      wanted.has('request')
        ? prisma.apiRequest.findMany({ where, orderBy: { revision: 'asc' } })
        : none,
      wanted.has('environment')
        ? prisma.environment.findMany({ where, orderBy: { revision: 'asc' } })
        : none,
      // History is device-private (snapshots carry resolved auth headers and
      // tokens). Never hand it to other members, including rows uploaded by
      // older desktop builds.
      Promise.resolve([] as never[]),
    ]);

    // F6-02: `editors` of pulled folders (partial index; only rules are read).
    // Present only when a rule exists: an absent value means "no rule".
    const editors = new Map<string, string[]>();
    if (withMocks && collections.length > 0) {
      const rows = await prisma.$queryRaw<Array<{ id: string; editors: string[] }>>`
        SELECT id::text AS id, editors::text[] AS editors FROM collections
        WHERE workspace_id = ${workspaceId}::uuid AND editors IS NOT NULL AND revision > ${since}`;
      for (const r of rows) editors.set(r.id, r.editors);
    }

    // F4: last writer of each row (one users query for the whole pull).
    const writers: Array<[FetchedChange, string | null]> = [];
    const meta = (ch: FetchedChange, row: object): FetchedChange => {
      const r = row as { updatedBy?: unknown; updatedAt?: unknown };
      if (r.updatedAt instanceof Date) ch.updatedAt = r.updatedAt.toISOString();
      writers.push([ch, typeof r.updatedBy === 'string' ? r.updatedBy : null]);
      return ch;
    };

    // Merge by revision asc into a single ordered stream.
    const fetched: FetchedChange[] = [
      ...collections.map((c): FetchedChange => meta(this.collectionToChange(c, withMocks, editors), c)),
      ...requests.map((r): FetchedChange => meta(this.requestToChange(r), r)),
      ...environments.map((e): FetchedChange => meta(this.environmentToChange(e), e)),
      ...history.map((h): FetchedChange => this.historyToChange(h)),
      ...(await docsP).flatMap((rows, i) =>
        rows.map((row): FetchedChange => meta(this.docToChange(registry[i]!.table, row), row)),
      ),
    ].sort((a, b) => {
      const ar = BigInt(a.revision);
      const br = BigInt(b.revision);
      return ar < br ? -1 : ar > br ? 1 : 0;
    });

    const actors = await this.actors(writers.map(([, id]) => id));
    for (const [ch, id] of writers) ch.updatedBy = id ? actors.get(id)! : null;

    return {
      currentRevision: workspace.currentRevision.toString(),
      changes: fetched,
      syncVersion: SYNC_VERSION,
    };
  }

  /**
   * F8-04: tell open desktops of an account that its plan state changed
   * (webhook, seat change, member change). Callers: billing and company
   * services, after their write commits. One indexed query, no timer.
   */
  async notifyAccountChanged(
    target: { userId: string } | { organizationId: string } | { teamId: string },
  ): Promise<number> {
    const where =
      'userId' in target
        ? { ownerUserId: target.userId, deletedAt: null }
        : 'organizationId' in target
          ? { deletedAt: null, ownerTeam: { organizationId: target.organizationId } }
          : { ownerTeamId: target.teamId, deletedAt: null };
    const rows = await prisma.workspace.findMany({ where, select: { id: true } });
    return this.streams.broadcastAccount(rows.map((r) => r.id));
  }

  /**
   * F4: names of authors, one query. A missing user (account deleted, no FK)
   * reads as "Deleted user".
   */
  async actors(ids: Iterable<string | null | undefined>): Promise<Map<string, HistoryActor>> {
    const want = [...new Set([...ids].filter((x): x is string => !!x))];
    const out = new Map<string, HistoryActor>();
    if (want.length === 0) return out;
    const users = await prisma.user.findMany({ where: { id: { in: want } }, select: { id: true, name: true } });
    for (const u of users) out.set(u.id, { id: u.id, name: u.name });
    for (const id of want) if (!out.has(id)) out.set(id, { id, name: DELETED_USER_NAME, deleted: true });
    return out;
  }

  /** Old conflict rows (F4: no new writes). `author` is null for a deleted account. */
  async listConflicts(workspaceId: string) {
    const rows = await prisma.conflictLog.findMany({
      where: { workspaceId },
      orderBy: { overwrittenAt: 'desc' },
      take: 100,
    });
    const users = await prisma.user.findMany({
      where: { id: { in: [...new Set(rows.map((r) => r.overwrittenBy).filter((x): x is string => !!x))] } },
      select: { id: true, name: true },
    });
    const byId = new Map(users.map((u) => [u.id, u]));
    return rows.map((r) => ({ ...r, author: (r.overwrittenBy && byId.get(r.overwrittenBy)) || null }));
  }

  /**
   * Load a conflict entry. Unknown id → 404 WORKSPACE_NOT_FOUND (same answer
   * as a workspace the caller can't access). Callers must then authorize
   * against `conflict.workspaceId` before restoring.
   */
  async findConflict(conflictId: string) {
    const conflict = await prisma.conflictLog.findUnique({ where: { id: conflictId } });
    if (!conflict) throw new AppError('WORKSPACE_NOT_FOUND', 404);
    return conflict;
  }

  /**
   * Restore an overwritten row by reapplying its previous state as a new
   * change (F4-03: through restoreRow, so it writes an `op=restore` history
   * entry). The caller must have authorized EDITOR on `conflict.workspaceId`
   * (see findConflict).
   */
  async restoreConflict(
    userId: string,
    conflict: { workspaceId: string; table: string; rowId: string; previousState: unknown },
  ) {
    return this.restoreRow(
      userId,
      conflict.workspaceId,
      conflict.table as SyncTable,
      conflict.rowId,
      conflict.previousState as Record<string, unknown>,
    );
  }

  /**
   * F4-03: write `data` to a row as a synthetic upsert through push() (plan
   * checks included: 403 PLAN_READ_ONLY, 402 when the row is refused). The
   * caller authorized EDITOR on `workspaceId`. A concurrent push answers 409
   * REVISION_CONFLICT (retry).
   */
  async restoreRow(
    userId: string,
    workspaceId: string,
    table: SyncTable,
    rowId: string,
    data: Record<string, unknown>,
    baseRevision?: string,
  ) {
    const change: SyncChange = { op: 'upsert', table, rowId, data };

    // `baseRevision`: the revision `data` was built against (history restore,
    // F4 review M1); a push since then answers 409. Without it (conflict
    // restore) the current revision is used: apply now.
    const base =
      baseRevision ??
      (
        await prisma.workspace.findUniqueOrThrow({
          where: { id: workspaceId },
          select: { currentRevision: true },
        })
      ).currentRevision.toString();

    const out = await this.push(userId, workspaceId, base, [change], {
      refusals: true,
      restore: true,
    });
    // A row the plan refused was not restored at all: say so (a collection
    // whose mocks were refused is restored without the extra mocks).
    const refused = out.refused?.[0];
    if (refused && out.applied.length === 0) {
      if (refused.limit === FOLDER_READ_ONLY_LIMIT) throw new AppError('FOLDER_READ_ONLY', 403);
      throw new AppError('PLAN_LIMIT_EXCEEDED', 402, undefined, {
        details: { limit: refused.limit, max: refused.max, used: refused.max, plan: refused.plan, upgradable: true },
      });
    }
    return out;
  }

  // ─────────────────────────────────────────────────────────
  // Internals
  // ─────────────────────────────────────────────────────────

  private readonly entitlements: EntitlementService;

  constructor(
    private readonly streams: SyncStreamService,
    @Optional() entitlements?: EntitlementService,
  ) {
    this.entitlements = entitlements ?? new EntitlementService();
  }

  private async applyChange(
    tx: Tx,
    workspaceId: string,
    userId: string,
    change: SyncChange,
    newRevision: bigint,
    ctx: PushCtx,
  ): Promise<void | typeof REFUSED> {
    if (change.op === 'delete') {
      return this.deleteRow(tx, workspaceId, userId, change.table, change.rowId, newRevision, ctx);
    }

    // upsert
    return this.upsertRow(tx, workspaceId, userId, change.table, change.rowId, change.data, newRevision, ctx);
  }

  /**
   * F8-03: may one more live row be added under `key`? Counts the live rows
   * once per push (inside the transaction, so earlier changes of the batch
   * are included), then tracks them in memory. Grows the count when allowed.
   */
  private async admitRow(
    tx: Tx,
    ctx: PushCtx,
    key: SyncRowLimitKey,
    max: number,
    countLive: () => Promise<number>,
  ): Promise<boolean> {
    if (max === Number.POSITIVE_INFINITY) return true;
    let live = ctx.live.get(key);
    if (live === undefined) live = await countLive();
    if (live >= max) {
      ctx.live.set(key, live);
      return false;
    }
    ctx.live.set(key, live + 1);
    return true;
  }

  /** A live row of `key` was deleted: one less, if this push counted them. */
  private releaseRow(ctx: PushCtx, key: SyncRowLimitKey): void {
    const live = ctx.live.get(key);
    if (live !== undefined) ctx.live.set(key, Math.max(0, live - 1));
  }

  private refuse(ctx: PushCtx, table: SyncTable, rowId: string, limit: SyncRowLimitKey, max: number): void {
    ctx.refused.push({ table, rowId, limit, max, plan: ctx.account.eff.limits });
  }

  /** F6-02: folder rules for a pusher who is not the workspace OWNER (OWNER always passes). */
  private async loadAcl(tx: Tx, teamId: string, workspaceId: string, userId: string): Promise<FolderAcl | null> {
    const acl = await FolderAcl.load(tx, workspaceId, userId);
    if (!acl) return null;
    const m = await tx.teamMember.findFirst({ where: { teamId, userId }, select: { role: true } });
    return m?.role === 'OWNER' ? null : acl;
  }

  /**
   * F6-02: a write to a folder the pusher may not edit. A new desktop gets the
   * row back with the server's copy (`current`, or `deleted`); an older one is
   * acknowledged silently (the row stays on that device, like the plan path).
   */
  private async refuseFolder(
    tx: Tx,
    ctx: PushCtx,
    table: 'request' | 'collection',
    rowId: string,
    existing: { deletedAt: Date | null } | null,
  ): Promise<typeof REFUSED | void> {
    if (!ctx.refusals) {
      // Older desktop: the F3 400 it handles (parks this row, resends the rest).
      throw new AppError('SYNC_ROW_LIMIT', 400, 'You can view this folder but not edit it.', { table, rowId });
    }
    const entry: SyncRefusedRow = { table, rowId, limit: FOLDER_READ_ONLY_LIMIT, max: 0, plan: ctx.account.eff.limits };
    if (!existing || existing.deletedAt) {
      entry.deleted = true;
    } else if (table === 'request') {
      entry.current = (this.requestToChange(existing as never) as { data: Record<string, unknown> }).data;
    } else {
      const ed = await this.editorsOf([rowId], tx);
      entry.current = (
        this.collectionToChange(existing as never, true, ed) as { data: Record<string, unknown> }
      ).data;
    }
    if (entry.current && existing) {
      const e = existing as { revision?: bigint; updatedBy?: string | null; updatedAt?: Date };
      entry.current = {
        ...entry.current,
        revision: e.revision?.toString(),
        updatedBy: e.updatedBy ?? null,
        updatedAt: e.updatedAt?.toISOString(),
      };
    }
    ctx.refused.push(entry);
    return REFUSED;
  }

  /** `editors` of collections (raw: Prisma cannot read a nullable list). Rows without a rule are absent. */
  private async editorsOf(ids: string[], db: Pick<Tx, '$queryRaw'> = prisma): Promise<Map<string, string[]>> {
    if (ids.length === 0) return new Map();
    const rows = await db.$queryRaw<Array<{ id: string; editors: string[] }>>`
      SELECT id::text AS id, editors::text[] AS editors FROM collections
      WHERE id = ANY(${ids}::uuid[]) AND editors IS NOT NULL`;
    return new Map(rows.map((r) => [r.id, r.editors]));
  }

  /**
   * F6-02: set or clear a folder's `editors` (OWNER, Business; the caller
   * checked both). A synthetic push: it takes the workspace lock, gets a
   * revision, a change-log entry (field `editors`) and an SSE `change`, and
   * never answers 409 (a rule is applied now). Ids that are not team members
   * are dropped. An unchanged rule does not move the revision.
   */
  async setFolderAccess(
    userId: string,
    workspaceId: string,
    teamId: string,
    collectionId: string,
    editors: string[] | null,
  ): Promise<FolderAccessOutput> {
    const out = await prisma.$transaction(async (tx) => {
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(${this.workspaceLockKey(workspaceId)})`;
      const ws = await tx.workspace.findUniqueOrThrow({
        where: { id: workspaceId },
        select: { currentRevision: true },
      });
      const { account, ws: ref } = await this.entitlements.forWorkspace(tx, workspaceId);
      await this.entitlements.assertWritable(tx, account, ref);
      const col = await tx.collection.findUnique({ where: { id: collectionId }, select: { workspaceId: true, deletedAt: true } });
      if (!col || col.workspaceId !== workspaceId || col.deletedAt) throw new AppError('ROW_NOT_FOUND', 404);

      let next: string[] | null = null;
      if (editors) {
        const members = await tx.teamMember.findMany({
          where: { teamId, userId: { in: editors } },
          select: { userId: true },
        });
        const ok = new Set(members.map((m) => m.userId));
        next = [...new Set(editors)].filter((id) => ok.has(id));
      }
      const before = (await this.editorsOf([collectionId], tx)).get(collectionId) ?? null;
      const same = JSON.stringify(before) === JSON.stringify(next);
      if (same) return { revision: ws.currentRevision, editors: next, moved: false };

      const rev = ws.currentRevision + 1n;
      await tx.$executeRaw`
        UPDATE collections
        SET editors = ${next === null ? Prisma.sql`NULL` : Prisma.sql`${next}::uuid[]`},
            revision = ${rev}, updated_by = ${userId}::uuid, updated_at = now()
        WHERE id = ${collectionId}::uuid`;
      await writeChangeEntries(tx, workspaceId, userId, [
        { table: 'collection', rowId: collectionId, revision: rev, op: 'update', fields: ['editors'], before: { editors: before }, omitted: [], flipped: [] },
      ]);
      await tx.workspace.update({ where: { id: workspaceId }, data: { currentRevision: rev } });
      return { revision: rev, editors: next, moved: true };
    }, { timeout: SYNC_PUSH_TX_TIMEOUT_MS });
    if (out.moved) this.streams.broadcastChange(workspaceId, out.revision);
    return { collectionId, editors: out.editors, newRevision: out.revision.toString() };
  }

  private async upsertRow(
    tx: Tx,
    workspaceId: string,
    userId: string,
    table: SyncTable,
    rowId: string,
    data: Record<string, unknown>,
    newRevision: bigint,
    ctx: PushCtx,
  ): Promise<void | typeof REFUSED> {
    switch (table) {
      case 'collection': {
        const existing = await tx.collection.findUnique({ where: { id: rowId } });
        if (existing && existing.workspaceId !== workspaceId) {
          throw new AppError('WORKSPACE_NOT_FOUND', 403, 'Row belongs to another workspace.');
        }
        // F6-02: own chain (rename, edit, undelete) plus the new parent's chain
        // on create or move. `editors` is never part of `cols`: always kept.
        if (ctx.acl) {
          const newParent = (data.parentId as string | null) ?? null;
          const moved = !existing || existing.parentId !== newParent;
          if (!(existing ? ctx.acl.canEdit(rowId) : true) || (moved && !ctx.acl.canEdit(newParent))) {
            return this.refuseFolder(tx, ctx, 'collection', rowId, existing);
          }
        }
        // F3-03: `mocks` is validated (caps included) when present; a push
        // from an older desktop omits it and keeps the stored list.
        let mocks: Prisma.InputJsonValue | undefined;
        if (data.mocks !== undefined) {
          // Technical caps first (F3-03: a 400 the desktop never triggers).
          const parsed = CollectionMocks.safeParse(data.mocks);
          if (!parsed.success) {
            throw new AppError('VALIDATION_ERROR', 400, parsed.error.errors[0]?.message ?? 'Invalid mocks.');
          }
          // F8-03: only growth past the plan cap is refused. The stored list
          // stays and the rest of the row applies; a list already over the
          // cap (from a bigger plan) may still be edited or shrunk.
          const max = this.entitlements.limit(ctx.account, 'mocksPerCollection');
          const had = Array.isArray(existing?.mocks) ? existing.mocks.length : 0;
          if (parsed.data.length > max && parsed.data.length > had) {
            this.refuse(ctx, 'collection', rowId, 'mocksPerCollection', max);
          } else {
            mocks = parsed.data as Prisma.InputJsonValue;
          }
        }
        // Absent fields keep the stored value (defaults for a new row).
        const cols = {
          parentId: (data.parentId as string | null) ?? null,
          name: (data.name as string) ?? existing?.name ?? 'Untitled',
          description: (data.description as string) ?? existing?.description ?? '',
          sortOrder: (data.sortOrder as number) ?? existing?.sortOrder ?? 0,
          variables: scrubVariables(data.variables ?? existing?.variables ?? []) as object,
          auth: (data.auth as object) ?? existing?.auth ?? { type: 'inherit' },
          headers: (data.headers as object) ?? existing?.headers ?? [],
          mocks: mocks ?? (existing?.mocks as Prisma.InputJsonValue | undefined) ?? [],
        };
        await tx.collection.upsert({
          where: { id: rowId },
          create: { id: rowId, workspaceId, ...cols, revision: newRevision, updatedBy: userId },
          update: { ...cols, revision: newRevision, deletedAt: null, updatedBy: userId },
        });
        ctx.acl?.note(rowId, cols.parentId);
        this.track(ctx, 'collection', rowId, newRevision, existing, cols);
        break;
      }
      case 'request': {
        const existing = await tx.apiRequest.findUnique({ where: { id: rowId } });
        if (existing && existing.workspaceId !== workspaceId) {
          throw new AppError('WORKSPACE_NOT_FOUND', 403);
        }
        // F6-02: the folder the request is in now and the one it moves to.
        if (
          ctx.acl &&
          !(ctx.acl.canEdit((data.collectionId as string | null) ?? null) && (!existing || ctx.acl.canEdit(existing.collectionId)))
        ) {
          return this.refuseFolder(tx, ctx, 'request', rowId, existing);
        }
        if (!existing || existing.deletedAt) {
          const max = this.entitlements.limit(ctx.account, 'requestsPerWorkspace');
          const ok = await this.admitRow(tx, ctx, 'requestsPerWorkspace', max, () =>
            tx.apiRequest.count({ where: { workspaceId, deletedAt: null } }),
          );
          if (!ok) {
            if (ctx.refusals) {
              // New desktop: left out of `applied`, listed in `refused`, parked there.
              this.refuse(ctx, 'request', rowId, 'requestsPerWorkspace', max);
              return REFUSED;
            }
            // Older desktop (review #1): acknowledge like `history` and write
            // nothing, so its dirty flag clears and it does not resend the row
            // on every push tick. The row stays on that device only.
            return;
          }
        }
        const cols = {
          collectionId: (data.collectionId as string | null) ?? null,
          name: (data.name as string) ?? existing?.name ?? 'Untitled',
          method: (data.method as string) ?? existing?.method ?? 'GET',
          url: (data.url as string) ?? existing?.url ?? '',
          headers: (data.headers as object) ?? existing?.headers ?? [],
          queryParams: (data.queryParams as object) ?? existing?.queryParams ?? [],
          pathVariables: (data.pathVariables as object) ?? existing?.pathVariables ?? [],
          bodyType: (data.bodyType as string) ?? existing?.bodyType ?? 'none',
          body: (data.body as object) ?? existing?.body ?? {},
          auth: (data.auth as object) ?? existing?.auth ?? { type: 'none' },
          preRequestScript: (data.preRequestScript as string) ?? existing?.preRequestScript ?? '',
          postResponseScript: (data.postResponseScript as string) ?? existing?.postResponseScript ?? '',
          description: (data.description as string) ?? existing?.description ?? '',
          examples: (data.examples as object) ?? existing?.examples ?? [],
          sortOrder: (data.sortOrder as number) ?? existing?.sortOrder ?? 0,
        };
        await tx.apiRequest.upsert({
          where: { id: rowId },
          create: { id: rowId, workspaceId, ...cols, revision: newRevision, updatedBy: userId },
          update: { ...cols, revision: newRevision, deletedAt: null, updatedBy: userId },
        });
        this.track(ctx, 'request', rowId, newRevision, existing, cols);
        break;
      }
      case 'environment': {
        const existing = await tx.environment.findUnique({ where: { id: rowId } });
        if (existing && existing.workspaceId !== workspaceId) {
          throw new AppError('WORKSPACE_NOT_FOUND', 403);
        }
        const cols = {
          name: (data.name as string) ?? existing?.name ?? 'Environment',
          sortOrder: (data.sortOrder as number) ?? existing?.sortOrder ?? 0,
          variables: scrubVariables(data.variables ?? existing?.variables ?? []) as object,
        };
        await tx.environment.upsert({
          where: { id: rowId },
          create: { id: rowId, workspaceId, ...cols, revision: newRevision, updatedBy: userId },
          update: { ...cols, revision: newRevision, deletedAt: null, updatedBy: userId },
        });
        this.track(ctx, 'environment', rowId, newRevision, existing, cols);
        break;
      }
      case 'history': {
        // History is device-private and must not be stored server-side.
        // Older desktop builds still upload it: accept the change (so their
        // dirty flags clear) but drop the data. No change-log entry.
        break;
      }
      default: {
        // F3-00: registry tables (globals, …).
        const desc = serverDescriptorFor(table);
        if (!desc) throw new AppError('VALIDATION_ERROR', 400, `Table ${table} is not synced by this server.`);
        if (desc.rowIdRule && !desc.rowIdRule(rowId, workspaceId)) {
          throw new AppError('VALIDATION_ERROR', 400, `Invalid row id for ${table}.`);
        }
        const parsed = desc.parse.safeParse(data);
        if (!parsed.success) {
          throw new AppError('VALIDATION_ERROR', 400, parsed.error.errors[0]?.message ?? 'Invalid input.');
        }
        const model = desc.model(tx);
        const existing = await model.findUnique({ where: { id: rowId } });
        if (existing && existing.workspaceId !== workspaceId) {
          throw new AppError('WORKSPACE_NOT_FOUND', 403, 'Row belongs to another workspace.');
        }
        // A new (or un-deleted) row counts against the live-row cap: the plan
        // limit (F8-03), never above the technical cap of the descriptor.
        if (desc.planLimit && (!existing || existing.deletedAt)) {
          const key = desc.planLimit;
          const max = Math.min(
            this.entitlements.limit(ctx.account, key),
            desc.maxLivePerWorkspace?.max ?? Number.POSITIVE_INFINITY,
          );
          const ok = await this.admitRow(tx, ctx, key, max, () =>
            model.count({ where: { workspaceId, deletedAt: null } }),
          );
          if (!ok) {
            if (ctx.refusals) {
              this.refuse(ctx, table, rowId, key, max);
              return REFUSED;
            }
            // Older desktops: the F3 400 they handle (park this row, resend the rest).
            throw new AppError('SYNC_ROW_LIMIT', 400, desc.maxLivePerWorkspace?.message(max), { table, rowId });
          }
        }
        const cols = desc.toData(parsed.data, existing);
        await model.upsert({
          where: { id: rowId },
          create: { id: rowId, workspaceId, ...cols, revision: newRevision, updatedBy: userId },
          update: { ...cols, revision: newRevision, deletedAt: null, updatedBy: userId },
        });
        this.track(ctx, table as HistoryTable, rowId, newRevision, existing, cols);
        break;
      }
    }
  }

  private async deleteRow(
    tx: Tx,
    workspaceId: string,
    userId: string,
    table: SyncTable,
    rowId: string,
    newRevision: bigint,
    ctx: PushCtx,
  ): Promise<void | typeof REFUSED> {
    // Soft delete; the change log records it (content stays restorable).
    switch (table) {
      case 'collection': {
        const existing = await tx.collection.findUnique({ where: { id: rowId } });
        if (!existing || existing.workspaceId !== workspaceId) return;
        // F6-02: own chain and every locked descendant (else an editor of a
        // parent folder could delete a protected subtree).
        if (ctx.acl && !ctx.acl.canDeleteFolder(rowId)) {
          return this.refuseFolder(tx, ctx, 'collection', rowId, existing);
        }
        this.trackDelete(ctx, 'collection', rowId, newRevision, existing);
        await tx.collection.update({
          where: { id: rowId },
          data: { deletedAt: new Date(), revision: newRevision, updatedBy: userId },
        });
        // F6-04: deleting a published collection unpublishes its page, in this transaction.
        await tx.publishedDoc.deleteMany({ where: { workspaceId, collectionId: rowId } });
        break;
      }
      case 'request': {
        const existing = await tx.apiRequest.findUnique({ where: { id: rowId } });
        if (!existing || existing.workspaceId !== workspaceId) return;
        if (ctx.acl && !ctx.acl.canEdit(existing.collectionId)) {
          return this.refuseFolder(tx, ctx, 'request', rowId, existing);
        }
        if (!existing.deletedAt) this.releaseRow(ctx, 'requestsPerWorkspace');
        this.trackDelete(ctx, 'request', rowId, newRevision, existing);
        await tx.apiRequest.update({
          where: { id: rowId },
          data: { deletedAt: new Date(), revision: newRevision, updatedBy: userId },
        });
        break;
      }
      case 'environment': {
        const existing = await tx.environment.findUnique({ where: { id: rowId } });
        if (!existing || existing.workspaceId !== workspaceId) return;
        this.trackDelete(ctx, 'environment', rowId, newRevision, existing);
        await tx.environment.update({
          where: { id: rowId },
          data: { deletedAt: new Date(), revision: newRevision, updatedBy: userId },
        });
        break;
      }
      case 'history': {
        const existing = await tx.historyEntry.findUnique({ where: { id: rowId } });
        if (!existing || existing.workspaceId !== workspaceId) return;
        await tx.historyEntry.update({
          where: { id: rowId },
          data: { deletedAt: new Date(), revision: newRevision },
        });
        break;
      }
      default: {
        // F3-00: registry tables.
        const desc = serverDescriptorFor(table);
        if (!desc) throw new AppError('VALIDATION_ERROR', 400, `Table ${table} is not synced by this server.`);
        const model = desc.model(tx);
        const existing = await model.findUnique({ where: { id: rowId } });
        if (!existing || existing.workspaceId !== workspaceId) return;
        if (desc.planLimit && !existing.deletedAt) this.releaseRow(ctx, desc.planLimit);
        this.trackDelete(ctx, table as HistoryTable, rowId, newRevision, existing);
        await model.update({
          where: { id: rowId },
          data: { deletedAt: new Date(), revision: newRevision, updatedBy: userId },
        });
        break;
      }
    }
  }

  /** F4-01: note the change-log entry of an upsert (nothing when no field changed). */
  private track(
    ctx: PushCtx,
    table: HistoryTable,
    rowId: string,
    revision: bigint,
    existing: object | null,
    written: object,
  ): void {
    const e = entryFor(table, existing as Record<string, unknown> | null, written as Record<string, unknown>, {
      restore: ctx.restore,
    });
    if (e) ctx.entries.push({ ...e, rowId, revision });
  }

  private trackDelete(ctx: PushCtx, table: HistoryTable, rowId: string, revision: bigint, existing: object): void {
    const e = deleteEntryFor(table, existing as Record<string, unknown>);
    if (e) ctx.entries.push({ ...e, rowId, revision });
  }

  private collectionToChange(
    c: {
      id: string;
      parentId: string | null;
      name: string;
      description: string;
      sortOrder: number;
      variables: unknown;
      auth: unknown;
      headers: unknown;
      mocks: unknown;
      forkId?: string | null;
      revision: bigint;
      deletedAt: Date | null;
    },
    withMocks: boolean,
    editors?: Map<string, string[]>,
  ): FetchedChange {
    if (c.deletedAt) {
      return {
        op: 'delete',
        table: 'collection',
        rowId: c.id,
        revision: c.revision.toString(),
      };
    }
    return {
      op: 'upsert',
      table: 'collection',
      rowId: c.id,
      revision: c.revision.toString(),
      data: {
        id: c.id,
        parentId: c.parentId,
        name: c.name,
        description: c.description,
        sortOrder: c.sortOrder,
        variables: c.variables,
        auth: c.auth,
        headers: c.headers,
        ...(withMocks ? { mocks: c.mocks } : {}),
        // F6-03: the root of a fork (server-managed; a push never writes it).
        ...(withMocks && c.forkId ? { forkId: c.forkId } : {}),
        ...(withMocks && editors?.has(c.id) ? { editors: editors.get(c.id) } : {}),
      },
    };
  }

  private requestToChange(r: {
    id: string;
    collectionId: string | null;
    name: string;
    method: string;
    url: string;
    headers: unknown;
    queryParams: unknown;
    pathVariables: unknown;
    bodyType: string;
    body: unknown;
    auth: unknown;
    preRequestScript: string;
    postResponseScript: string;
    description: string;
    examples: unknown;
    sortOrder: number;
    revision: bigint;
    deletedAt: Date | null;
  }): FetchedChange {
    if (r.deletedAt) {
      return {
        op: 'delete',
        table: 'request',
        rowId: r.id,
        revision: r.revision.toString(),
      };
    }
    return {
      op: 'upsert',
      table: 'request',
      rowId: r.id,
      revision: r.revision.toString(),
      data: {
        id: r.id,
        collectionId: r.collectionId,
        name: r.name,
        method: r.method,
        url: r.url,
        headers: r.headers,
        queryParams: r.queryParams,
        pathVariables: r.pathVariables,
        bodyType: r.bodyType,
        body: r.body,
        auth: r.auth,
        preRequestScript: r.preRequestScript,
        postResponseScript: r.postResponseScript,
        description: r.description,
        examples: r.examples,
        sortOrder: r.sortOrder,
      },
    };
  }

  private environmentToChange(e: {
    id: string;
    name: string;
    sortOrder: number;
    variables: unknown;
    revision: bigint;
    deletedAt: Date | null;
  }): FetchedChange {
    if (e.deletedAt) {
      return {
        op: 'delete',
        table: 'environment',
        rowId: e.id,
        revision: e.revision.toString(),
      };
    }
    return {
      op: 'upsert',
      table: 'environment',
      rowId: e.id,
      revision: e.revision.toString(),
      data: {
        id: e.id,
        name: e.name,
        sortOrder: e.sortOrder,
        variables: e.variables,
      },
    };
  }

  private historyToChange(h: {
    id: string;
    requestId: string | null;
    method: string;
    url: string;
    requestSnapshot: unknown;
    statusCode: number | null;
    responseHeaders: unknown;
    responseSizeBytes: number | null;
    responseContentType: string | null;
    startedAt: Date;
    durationMs: number;
    errorCode: string | null;
    pinned: boolean;
    revision: bigint;
    deletedAt: Date | null;
  }): FetchedChange {
    if (h.deletedAt) {
      return {
        op: 'delete',
        table: 'history',
        rowId: h.id,
        revision: h.revision.toString(),
      };
    }
    return {
      op: 'upsert',
      table: 'history',
      rowId: h.id,
      revision: h.revision.toString(),
      data: {
        id: h.id,
        requestId: h.requestId,
        method: h.method,
        url: h.url,
        requestSnapshot: h.requestSnapshot,
        statusCode: h.statusCode,
        responseHeaders: h.responseHeaders,
        responseSizeBytes: h.responseSizeBytes,
        responseContentType: h.responseContentType,
        // Send as epoch ms so the desktop's integer column maps cleanly.
        startedAt: h.startedAt.getTime(),
        durationMs: h.durationMs,
        errorCode: h.errorCode,
        pinned: h.pinned,
      },
    };
  }

  /** F3-00: registry row → pull change (soft-deleted rows become deletes). */
  private docToChange(table: SyncTable, row: SyncRow): FetchedChange {
    const revision = row.revision.toString();
    if (row.deletedAt) return { op: 'delete', table, rowId: row.id, revision };
    const desc = serverDescriptorFor(table)!;
    return { op: 'upsert', table, rowId: row.id, revision, data: desc.toWire(row) };
  }

  /**
   * Convert a workspace UUID string to a stable bigint for pg_advisory_lock.
   * Uses Postgres hashtext() which returns int4, then casts via SQL.
   * Here we compute hashtext-equivalent in JS for the lock key.
   */
  workspaceLockKey(workspaceId: string): number {
    // Simple djb2 hash → int32 range
    let hash = 5381;
    for (let i = 0; i < workspaceId.length; i++) {
      hash = ((hash << 5) + hash + workspaceId.charCodeAt(i)) | 0;
    }
    return hash;
  }
}
