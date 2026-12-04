import { Injectable, Logger, Optional } from '@nestjs/common';
import { prisma, Prisma } from '@volt/db';
import {
  CollectionMocks,
  DELETED_USER_NAME,
  LEGACY_SYNC_TABLES,
  SYNC_VERSION,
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
    const baseRev = BigInt(baseRevision);

    const result = await prisma.$transaction(async (tx) => {
      // Acquire advisory lock — serializes concurrent pushes for this workspace.
      // pg_advisory_xact_lock auto-releases at end of transaction.
      const lockKey = this.workspaceLockKey(workspaceId);
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(${lockKey})`;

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
      };

      if (workspace.currentRevision !== baseRev) {
        throw new AppError(
          'REVISION_CONFLICT',
          409,
          'Your workspace is out of date. Pull latest changes first.',
          {
            workspaceId,
            baseRevision,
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
    }, { timeout: SYNC_PUSH_TX_TIMEOUT_MS });

    // Notify SSE subscribers (outside the transaction — after commit)
    if (result.moved) this.streams.broadcastChange(workspaceId, result.newRevision);

    return {
      newRevision: result.newRevision.toString(),
      applied: result.applied,
      ...(opts.refusals ? { refused: result.refused } : {}),
    };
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
      ...collections.map((c): FetchedChange => meta(this.collectionToChange(c, withMocks), c)),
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
      await this.deleteRow(tx, workspaceId, userId, change.table, change.rowId, newRevision, ctx);
      return;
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
        this.track(ctx, 'collection', rowId, newRevision, existing, cols);
        break;
      }
      case 'request': {
        const existing = await tx.apiRequest.findUnique({ where: { id: rowId } });
        if (existing && existing.workspaceId !== workspaceId) {
          throw new AppError('WORKSPACE_NOT_FOUND', 403);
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
  ) {
    // Soft delete; the change log records it (content stays restorable).
    switch (table) {
      case 'collection': {
        const existing = await tx.collection.findUnique({ where: { id: rowId } });
        if (!existing || existing.workspaceId !== workspaceId) return;
        this.trackDelete(ctx, 'collection', rowId, newRevision, existing);
        await tx.collection.update({
          where: { id: rowId },
          data: { deletedAt: new Date(), revision: newRevision, updatedBy: userId },
        });
        break;
      }
      case 'request': {
        const existing = await tx.apiRequest.findUnique({ where: { id: rowId } });
        if (!existing || existing.workspaceId !== workspaceId) return;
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
      revision: bigint;
      deletedAt: Date | null;
    },
    withMocks: boolean,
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
  private workspaceLockKey(workspaceId: string): number {
    // Simple djb2 hash → int32 range
    let hash = 5381;
    for (let i = 0; i < workspaceId.length; i++) {
      hash = ((hash << 5) + hash + workspaceId.charCodeAt(i)) | 0;
    }
    return hash;
  }
}
