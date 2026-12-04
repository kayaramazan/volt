import { Injectable, Optional } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import { prisma, Prisma } from '@volt/db';
import {
  FORK_GROUPS,
  FORK_LIST_MAX,
  FORK_MAX_PER_WORKSPACE,
  FORK_MAX_ROWS,
  FOLDER_READ_ONLY_LIMIT,
  MERGE_MAX_ROWS,
  hashGroups,
  type ForkCreateInput,
  type ForkDiff,
  type ForkDirection,
  type ForkList,
  type ForkMergeOutput,
  type ForkPreview,
  type ForkStatus,
  type ForkTable,
  type ForkView,
  type ForkMergeInput,
} from '@volt/shared';

import { AppError } from '../common/app.error';
import { FixedWindowLimiter } from '../common/rate-limit';
import { AuditService } from '../audit/audit.service';
import { EntitlementService, type Account } from '../entitlements/entitlement.service';
import { WorkspaceService } from '../workspace/workspace.service';
import { SyncService } from './sync.service';
import { entryFor, writeChangeEntries, CONTENT_FIELDS, type PendingEntry } from './change-log';
import { scrubVariables } from './scrub-variables';
import { forkIdOf } from './fork-ids';
import {
  buildMerge,
  conflictCount,
  convergedBases,
  diffFork,
  gonePairs,
  planDirection,
  previewRows,
  resolveScope,
  scoped,
  subfolderCounts,
  targetOf,
  unresolved,
  type Cols,
  type PairRow,
  type PlanInput,
  type SideRow,
} from './fork-merge';

type Tx = Prisma.TransactionClient;
type ForkRecord = NonNullable<Awaited<ReturnType<typeof prisma.collectionFork.findUnique>>>;

/** One side may hold this many rows in a compare before it is refused as too large. */
const SIDE_MAX_ROWS = FORK_MAX_ROWS * 2;
/** Merge transaction timeout (two locks, up to 500 rows through push). */
export const MERGE_TX_TIMEOUT_MS = 30_000;
const COPY_TX_TIMEOUT_MS = 30_000;

/**
 * F6-03 fork and merge (docs/decisions/F6.md, F6b). A fork copies a
 * collection subtree into another team workspace of the same company; merge is
 * a server-side 3-way compare by group hash (fork-merge.ts) written through
 * `SyncService.pushLocked`, so folder ACL, plan caps and the change log apply.
 * Everything runs on demand: no timer, no cache, no listener.
 */
@Injectable()
export class ForkService {
  private readonly entitlements: EntitlementService;
  private readonly audit: AuditService;
  /** 20 fork, preview or merge calls per minute per user (bounded, no timer). */
  readonly limiter = new FixedWindowLimiter({ max: 20, windowMs: 60_000, maxKeys: 5_000 });

  constructor(
    private readonly sync: SyncService,
    private readonly workspaces: WorkspaceService,
    @Optional() entitlements?: EntitlementService,
    @Optional() audit?: AuditService,
  ) {
    this.entitlements = entitlements ?? new EntitlementService();
    this.audit = audit ?? new AuditService();
  }

  /** Looser limit for the reads a dialog makes (status, diff): 120 per minute per user. */
  readonly readLimiter = new FixedWindowLimiter({ max: 120, windowMs: 60_000, maxKeys: 5_000 });

  private throttleRead(userId: string): void {
    if (!this.readLimiter.hit(userId).allowed) throw new AppError('RATE_LIMITED', 429);
  }

  private throttle(userId: string): void {
    if (!this.limiter.hit(userId).allowed) throw new AppError('RATE_LIMITED', 429);
  }

  /** Both workspace locks, in ascending key order (a push takes one, so no cycle). */
  private async lockBoth(tx: Tx, a: string, b: string): Promise<void> {
    const keys = [...new Set([this.sync.workspaceLockKey(a), this.sync.workspaceLockKey(b)])].sort((x, y) => x - y);
    for (const k of keys) await tx.$executeRaw`SELECT pg_advisory_xact_lock(${k})`;
  }

  private requireForks(...accounts: Account[]): void {
    for (const a of accounts) {
      if (!this.entitlements.hasFeature(a, 'forks')) {
        throw new AppError('PLAN_FEATURE_UNAVAILABLE', 403, 'Fork and merge are part of the Business plan.', {
          details: { feature: 'forks', plan: a.eff.limits },
        });
      }
    }
  }

  // ─────────────────────────────────────────────────────────
  // Create
  // ─────────────────────────────────────────────────────────

  async create(userId: string, input: ForkCreateInput): Promise<ForkView> {
    this.throttle(userId);
    const { sourceWorkspaceId: srcWs, targetWorkspaceId: dstWs, collectionId } = input;
    if (srcWs === dstWs) throw new AppError('FORK_TARGET_INVALID', 403);
    const { workspace: src } = await this.workspaces.assertRole(userId, srcWs, 'VIEWER');
    const { workspace: dst } = await this.workspaces.assertRole(userId, dstWs, 'EDITOR');
    if (!src.ownerTeamId || !dst.ownerTeamId) throw new AppError('FORK_TARGET_INVALID', 403);
    const teams = await prisma.team.findMany({
      where: { id: { in: [src.ownerTeamId, dst.ownerTeamId] } },
      select: { id: true, organizationId: true },
    });
    const orgs = new Set(teams.map((t) => t.organizationId));
    if (orgs.size !== 1 || [...orgs][0] === null) throw new AppError('FORK_TARGET_INVALID', 403);
    const [srcPlan, dstPlan] = await Promise.all([
      this.entitlements.forWorkspace(prisma, srcWs),
      this.entitlements.forWorkspace(prisma, dstWs),
    ]);
    this.requireForks(srcPlan.account, dstPlan.account);

    const forkId = input.forkId ?? randomUUID();
    const same = (f: ForkRecord) =>
      f.sourceWorkspaceId === srcWs && f.sourceCollectionId === collectionId && f.forkWorkspaceId === dstWs && f.createdBy === userId;

    const out = await prisma.$transaction(async (tx) => {
      await this.lockBoth(tx, srcWs, dstWs);
      // Idempotent retry: the same id and arguments return the fork already made.
      const existing = await tx.collectionFork.findUnique({ where: { id: forkId } });
      if (existing) {
        if (!same(existing)) throw new AppError('VALIDATION_ERROR', 409, 'This fork id is already in use.');
        return { fork: existing, revision: null as bigint | null };
      }
      await this.entitlements.assertWritable(tx, dstPlan.account, dstPlan.ws);

      // Forks whose fork root or workspace was deleted do not hold a slot.
      const [slots] = await tx.$queryRaw<Array<{ n: number }>>`
        SELECT count(*)::int AS n FROM collection_forks f
        JOIN workspaces w ON w.id = f.fork_workspace_id AND w.deleted_at IS NULL
        JOIN collections c ON c.id = f.fork_collection_id AND c.deleted_at IS NULL
        WHERE f.source_workspace_id = ${srcWs}::uuid`;
      const used = slots?.n ?? 0;
      if (used >= FORK_MAX_PER_WORKSPACE) throw new AppError('FORK_LIMIT', 422, undefined, { details: { max: FORK_MAX_PER_WORKSPACE } });

      // Live folders of the source, then the subtree under the collection.
      const folders = await tx.collection.findMany({
        where: { workspaceId: srcWs, deletedAt: null },
        select: { id: true, parentId: true },
      });
      if (!folders.some((f) => f.id === collectionId)) throw new AppError('ROW_NOT_FOUND', 404);
      const ids = subtree(folders, collectionId);
      const reqCount = await tx.apiRequest.count({ where: { workspaceId: srcWs, deletedAt: null, collectionId: { in: ids } } });
      if (ids.length + reqCount > FORK_MAX_ROWS) {
        throw new AppError('FORK_TOO_LARGE', 422, undefined, { details: { max: FORK_MAX_ROWS, rows: ids.length + reqCount } });
      }
      // Plan cap by count: all or 402.
      if (reqCount > 0) {
        const live = await tx.apiRequest.count({ where: { workspaceId: dstWs, deletedAt: null } });
        this.entitlements.assert(dstPlan.account, 'requestsPerWorkspace', live, reqCount);
      }

      const [cols, reqs] = await Promise.all([
        tx.collection.findMany({ where: { workspaceId: srcWs, id: { in: ids }, deletedAt: null } }),
        tx.apiRequest.findMany({ where: { workspaceId: srcWs, collectionId: { in: ids }, deletedAt: null } }),
      ]);
      const byId = new Map(cols.map((c) => [c.id, c]));
      const forkOf = (id: string) => forkIdOf(forkId, id);
      const target = await tx.workspace.findUniqueOrThrow({ where: { id: dstWs }, select: { currentRevision: true } });
      let rev = target.currentRevision;

      const colData: Prisma.CollectionCreateManyInput[] = [];
      const reqData: Prisma.ApiRequestCreateManyInput[] = [];
      const pending: PendingEntry[] = [];
      const pairs: Prisma.ForkRowCreateManyInput[] = [];
      for (const id of ids) {
        const c = byId.get(id);
        if (!c) continue;
        rev += 1n;
        const row = {
          parentId: id === collectionId ? null : c.parentId ? forkOf(c.parentId) : null,
          name: c.name,
          description: c.description,
          sortOrder: c.sortOrder,
          variables: scrubVariables(c.variables) as object,
          auth: c.auth as object,
          headers: c.headers as object,
          mocks: c.mocks as object,
        };
        colData.push({
          id: forkOf(id), workspaceId: dstWs, ...row, forkId: id === collectionId ? forkId : null,
          revision: rev, updatedBy: userId,
        });
        const e = entryFor('collection', null, row);
        if (e) pending.push({ ...e, rowId: forkOf(id), revision: rev });
        pairs.push({ forkId, table: 'collection', sourceRowId: id, forkRowId: forkOf(id), base: hashGroups('collection', c as unknown as Cols) });
      }
      for (const r of reqs) {
        rev += 1n;
        const row = {
          collectionId: forkOf(r.collectionId!),
          name: r.name, method: r.method, url: r.url,
          headers: r.headers as object, queryParams: r.queryParams as object, pathVariables: r.pathVariables as object,
          bodyType: r.bodyType, body: r.body as object, auth: r.auth as object,
          preRequestScript: r.preRequestScript, postResponseScript: r.postResponseScript,
          description: r.description, examples: r.examples as object, sortOrder: r.sortOrder,
        };
        reqData.push({ id: forkOf(r.id), workspaceId: dstWs, ...row, revision: rev, updatedBy: userId });
        const e = entryFor('request', null, row);
        if (e) pending.push({ ...e, rowId: forkOf(r.id), revision: rev });
        pairs.push({ forkId, table: 'request', sourceRowId: r.id, forkRowId: forkOf(r.id), base: hashGroups('request', r as unknown as Cols) });
      }

      const fork = await tx.collectionFork.create({
        data: {
          id: forkId, sourceWorkspaceId: srcWs, sourceCollectionId: collectionId,
          forkWorkspaceId: dstWs, forkCollectionId: forkOf(collectionId), createdBy: userId,
        },
      });
      await tx.collection.createMany({ data: colData });
      await tx.apiRequest.createMany({ data: reqData });
      await tx.forkRow.createMany({ data: pairs });
      await writeChangeEntries(tx, dstWs, userId, pending);
      await tx.workspace.update({ where: { id: dstWs }, data: { currentRevision: rev } });
      return { fork, revision: rev };
    }, { timeout: COPY_TX_TIMEOUT_MS }).catch((e: unknown) => {
      if ((e as { code?: string })?.code === 'P2002') throw new AppError('VALIDATION_ERROR', 409, 'This fork collides with existing rows. Try again.');
      throw e;
    });

    if (out.revision !== null) {
      this.sync.announce(dstWs, out.revision);
      await this.audit.record(dst.ownerTeamId, userId, 'FORK_CREATED', {
        forkId, sourceWorkspaceId: srcWs, collectionId, targetWorkspaceId: dstWs,
      });
    }
    return (await this.views(userId, [out.fork]))[0]!;
  }

  // ─────────────────────────────────────────────────────────
  // Read
  // ─────────────────────────────────────────────────────────

  /** Forks where the workspace is the source or the fork side (newest first, at most FORK_LIST_MAX). */
  async list(userId: string, workspaceId: string): Promise<ForkList> {
    await this.workspaces.assertRole(userId, workspaceId, 'VIEWER');
    const rows = await prisma.collectionFork.findMany({
      where: { OR: [{ sourceWorkspaceId: workspaceId }, { forkWorkspaceId: workspaceId }] },
      orderBy: { createdAt: 'desc' },
      take: FORK_LIST_MAX,
    });
    return { items: await this.views(userId, rows) };
  }

  async status(userId: string, forkId: string): Promise<ForkStatus> {
    this.throttleRead(userId);
    const fork = await this.loadFork(userId, forkId);
    const [view] = await this.views(userId, [fork]);
    if (view!.detached) return { ...view!, behind: 0, ahead: 0, conflicts: 0 };
    const diffs = await prisma.$transaction(
      async (tx) => diffFork(await this.planInput(tx, fork)),
      { isolationLevel: Prisma.TransactionIsolationLevel.RepeatableRead },
    );
    let behind = 0;
    let ahead = 0;
    let conflicts = 0;
    for (const d of diffs) {
      if (d.gone) continue;
      const verdicts = Object.values(d.groups);
      const isConflict = d.del === 'conflict' || verdicts.includes('conflict');
      if (isConflict) conflicts++;
      // A conflict is a change on both sides: it counts as behind and as ahead.
      if (isConflict || d.kind === 'sourceOnly' || d.del === 'source' || verdicts.includes('source')) behind++;
      if (isConflict || d.kind === 'forkOnly' || d.del === 'fork' || verdicts.includes('fork')) ahead++;
    }
    return { ...view!, behind, ahead, conflicts };
  }

  async preview(userId: string, forkId: string, direction: ForkDirection, scopeCollectionId?: string): Promise<ForkPreview> {
    this.throttle(userId);
    const fork = await this.loadFork(userId, forkId);
    await this.assertLive(prisma, fork);
    const { inp, sourceRevision, forkRevision } = await prisma.$transaction(
      async (tx) => {
        // Revisions first, in the same snapshot as the rows.
        const [s, f] = await this.revisions(tx, fork);
        return { inp: await this.planInput(tx, fork), sourceRevision: s, forkRevision: f };
      },
      { isolationLevel: Prisma.TransactionIsolationLevel.RepeatableRead },
    );
    const all = diffFork(inp);
    const scope = this.scopeOf(inp, all, scopeCollectionId);
    const plans = planDirection(scoped(inp, all, scope), direction);
    return {
      direction,
      sourceRevision: sourceRevision.toString(),
      forkRevision: forkRevision.toString(),
      rows: previewRows(plans),
      total: plans.length,
      tooLarge: plans.length > MERGE_MAX_ROWS,
      conflictCount: conflictCount(plans),
      ...(plans.length > MERGE_MAX_ROWS ? { subfolders: subfolderCounts(inp, all, plans, scope ?? inp.rootSourceId) } : {}),
    };
  }

  /** Resolve `scopeCollectionId` to a folder of the compare (404 when it is not one). */
  private scopeOf(inp: PlanInput, diffs: ReturnType<typeof diffFork>, id: string | undefined): string | null {
    if (!id) return null;
    const key = resolveScope(inp, diffs, id);
    if (!key) throw new AppError('ROW_NOT_FOUND', 404);
    return key;
  }

  /** The two values of each conflicting group of one pair. */
  async diff(userId: string, forkId: string, rowId: string, scopeCollectionId?: string): Promise<ForkDiff> {
    this.throttleRead(userId);
    const fork = await this.loadFork(userId, forkId);
    await this.assertLive(prisma, fork);
    // Cheap path: one pair and its two rows. A scope or an unpaired row needs the whole compare.
    const inp =
      (!scopeCollectionId && (await this.pairInput(fork, rowId))) ||
      (await prisma.$transaction((tx) => this.planInput(tx, fork), { isolationLevel: Prisma.TransactionIsolationLevel.RepeatableRead }));
    const all = diffFork(inp);
    const scope = this.scopeOf(inp, all, scopeCollectionId);
    const d = scoped(inp, all, scope).find((x) => x.rowId === rowId && !x.gone);
    if (!d) throw new AppError('ROW_NOT_FOUND', 404);
    const s = inp.source.get(d.rowId);
    const f = inp.fork.get(d.forkRowId);
    const pick = (row: SideRow | undefined, group: string): Record<string, unknown> => {
      const out: Record<string, unknown> = {};
      const names = (FORK_GROUPS_OF(d.table))[group] ?? [];
      for (const c of names) out[c] = row && !row.deleted ? (row.cols[c] ?? null) : null;
      return out;
    };
    return {
      rowId: d.rowId,
      table: d.table,
      name: d.name,
      groups: Object.entries(d.groups)
        .filter(([, v]) => v === 'conflict')
        .map(([group]) => ({ group, source: pick(s, group), fork: pick(f, group) })),
      deletedOn: d.del === 'conflict' ? d.deletedOn : null,
    };
  }

  // ─────────────────────────────────────────────────────────
  // Merge
  // ─────────────────────────────────────────────────────────

  async merge(userId: string, forkId: string, input: ForkMergeInput): Promise<ForkMergeOutput> {
    this.throttle(userId);
    const direction = input.direction;
    const fork = await this.loadFork(userId, forkId);
    await this.assertLive(prisma, fork);
    const sourceWs = fork.sourceWorkspaceId!;
    const targetWs = targetOf(direction) === 'source' ? sourceWs : fork.forkWorkspaceId;
    const { workspace: target } = await this.workspaces.assertRole(userId, targetWs, 'EDITOR');
    const [a, b] = await Promise.all([
      this.entitlements.forWorkspace(prisma, sourceWs),
      this.entitlements.forWorkspace(prisma, fork.forkWorkspaceId),
    ]);
    const orgs = await prisma.workspace.findMany({
      where: { id: { in: [sourceWs, fork.forkWorkspaceId] } },
      select: { ownerTeam: { select: { organizationId: true } } },
    });
    const orgIds = new Set(orgs.map((w) => w.ownerTeam?.organizationId ?? null));
    if (orgs.length !== 2 || orgIds.size !== 1 || [...orgIds][0] === null) throw new AppError('FORK_TARGET_INVALID', 403);
    this.requireForks(a.account, b.account);
    const resolutions = input.resolutions ?? [];

    const out = await prisma.$transaction(async (tx) => {
      await this.lockBoth(tx, sourceWs, fork.forkWorkspaceId);
      const current = await tx.collectionFork.findUnique({ where: { id: forkId } });
      if (!current) throw new AppError('FORK_NOT_FOUND', 404);
      await this.assertLive(tx, current);
      const [sRev, fRev] = await this.revisions(tx, current);
      if (sRev.toString() !== input.sourceRevision || fRev.toString() !== input.forkRevision) {
        throw new AppError('MERGE_STALE', 409, undefined, {
          details: { sourceRevision: sRev.toString(), forkRevision: fRev.toString() },
        });
      }
      const inp = await this.planInput(tx, current);
      const all = diffFork(inp);
      const scope = this.scopeOf(inp, all, input.scopeCollectionId);
      const diffs = scoped(inp, all, scope);
      const plans = planDirection(diffs, direction);
      if (plans.length > MERGE_MAX_ROWS) {
        throw new AppError('MERGE_TOO_LARGE', 422, undefined, {
          details: { max: MERGE_MAX_ROWS, rows: plans.length, subfolders: subfolderCounts(inp, all, plans, scope ?? inp.rootSourceId) },
        });
      }
      const missing = unresolved(plans, resolutions);
      if (missing.length > 0) throw new AppError('MERGE_UNRESOLVED', 422, undefined, { details: { missing: missing.length } });

      const built = buildMerge(inp, direction, plans, resolutions);
      // Writes go through push: folder ACL, plan caps, read-only and the
      // change log apply. Any refusal aborts the whole merge (rolls back).
      const targetRev = targetOf(direction) === 'source' ? sRev : fRev;
      const res = await this.sync.pushLocked(tx, userId, targetWs, targetRev, built.changes, { refusals: true });
      if (res.refused.length > 0) {
        const folder = res.refused.some((r) => r.limit === FOLDER_READ_ONLY_LIMIT);
        throw new AppError(folder ? 'FOLDER_READ_ONLY' : 'PLAN_LIMIT_EXCEEDED', folder ? 403 : 402, undefined, {
          details: {
            refused: res.refused.map((r) => ({ table: r.table, rowId: r.rowId, limit: r.limit, max: r.max })),
          },
        });
      }

      // Base hashes: processed pairs now share the origin's values (or keep the target's own change).
      const bases = new Map(built.baseUpdates);
      const skip = new Set(plans.map((p) => p.diff.rowId));
      for (const [k, v] of convergedBases(inp, direction, skip, new Set(diffs.map((d) => d.rowId)))) bases.set(k, v);
      for (const k of built.removePairs) bases.delete(k);
      const remove = [...built.removePairs, ...gonePairs(diffs)];
      if (remove.length) await tx.forkRow.deleteMany({ where: { forkId, sourceRowId: { in: remove } } });
      if (built.newPairs.length) {
        await tx.forkRow.createMany({ data: built.newPairs.map((p) => ({ forkId, ...p })) });
      }
      if (bases.size) {
        const ids = [...bases.keys()];
        const json = ids.map((k) => JSON.stringify(bases.get(k)));
        await tx.$executeRaw`
          UPDATE fork_rows f SET base = v.base::jsonb
          FROM (SELECT * FROM unnest(${ids}::uuid[], ${json}::text[]) AS t(id, base)) v
          WHERE f.fork_id = ${forkId}::uuid AND f.source_row_id = v.id`;
      }
      await tx.collectionFork.update({ where: { id: forkId }, data: { lastSyncedAt: new Date() } });
      return {
        built,
        sourceRevision: targetOf(direction) === 'source' ? res.newRevision : sRev,
        forkRevision: targetOf(direction) === 'fork' ? res.newRevision : fRev,
        moved: res.moved,
        targetRevision: res.newRevision,
      };
    }, { timeout: MERGE_TX_TIMEOUT_MS });

    if (out.moved) this.sync.announce(targetWs, out.targetRevision);
    if (target.ownerTeamId) {
      await this.audit.record(target.ownerTeamId, userId, 'FORK_MERGED', {
        forkId, direction, added: out.built.added, changed: out.built.changed, deleted: out.built.deleted,
      });
    }
    return {
      added: out.built.added,
      changed: out.built.changed,
      deleted: out.built.deleted,
      sourceRevision: out.sourceRevision.toString(),
      forkRevision: out.forkRevision.toString(),
    };
  }

  // ─────────────────────────────────────────────────────────
  // Internals
  // ─────────────────────────────────────────────────────────

  /** The fork, if the caller can read both sides (anything else: 404). */
  private async loadFork(userId: string, forkId: string): Promise<ForkRecord> {
    const fork = await prisma.collectionFork.findUnique({ where: { id: forkId } });
    if (!fork) throw new AppError('FORK_NOT_FOUND', 404);
    try {
      await this.workspaces.assertRole(userId, fork.forkWorkspaceId, 'VIEWER');
      if (fork.sourceWorkspaceId) await this.workspaces.assertRole(userId, fork.sourceWorkspaceId, 'VIEWER');
    } catch (e) {
      if (e instanceof AppError && e.code === 'WORKSPACE_NOT_FOUND') throw new AppError('FORK_NOT_FOUND', 404);
      throw e;
    }
    return fork;
  }

  /** 409 FORK_DETACHED when the source is gone: workspace hard- or soft-deleted, or its root folder deleted. */
  private async assertLive(db: Tx | typeof prisma, fork: ForkRecord): Promise<void> {
    if (!fork.sourceWorkspaceId) throw new AppError('FORK_DETACHED', 409);
    const [ws, root] = await Promise.all([
      db.workspace.findUnique({ where: { id: fork.sourceWorkspaceId }, select: { deletedAt: true } }),
      db.collection.findUnique({ where: { id: fork.sourceCollectionId }, select: { deletedAt: true } }),
    ]);
    if (!ws || ws.deletedAt || !root || root.deletedAt) throw new AppError('FORK_DETACHED', 409);
    // A deleted fork root would read as "deleted on the fork" for every pair and a toSource merge would wipe the source.
    const [fws, froot] = await Promise.all([
      db.workspace.findUnique({ where: { id: fork.forkWorkspaceId }, select: { deletedAt: true } }),
      db.collection.findUnique({ where: { id: fork.forkCollectionId }, select: { deletedAt: true } }),
    ]);
    if (!fws || fws.deletedAt || !froot || froot.deletedAt) throw new AppError('FORK_ROOT_DELETED', 409);
  }

  private async revisions(tx: Tx, fork: ForkRecord): Promise<[bigint, bigint]> {
    const rows = await tx.workspace.findMany({
      where: { id: { in: [fork.sourceWorkspaceId!, fork.forkWorkspaceId] }, deletedAt: null },
      select: { id: true, currentRevision: true },
    });
    const rev = new Map(rows.map((r) => [r.id, r.currentRevision]));
    const s = rev.get(fork.sourceWorkspaceId!);
    const f = rev.get(fork.forkWorkspaceId);
    if (s === undefined) throw new AppError('FORK_DETACHED', 409);
    if (f === undefined) throw new AppError('FORK_NOT_FOUND', 404);
    return [s, f];
  }

  /** Only the pair `rowId` (plus its fork-side parent's pair, for the place group) and its two rows; null when not a pair. */
  private async pairInput(fork: ForkRecord, rowId: string): Promise<PlanInput | null> {
    const pair = await prisma.forkRow.findUnique({ where: { forkId_sourceRowId: { forkId: fork.id, sourceRowId: rowId } } });
    if (!pair) return null;
    const table = pair.table as ForkTable;
    const [s, f] = await Promise.all([
      this.loadRow(fork.sourceWorkspaceId!, table, pair.sourceRowId),
      this.loadRow(fork.forkWorkspaceId, table, pair.forkRowId),
    ]);
    const parent = f?.cols[table === 'collection' ? 'parentId' : 'collectionId'];
    const parentPair = typeof parent === 'string' ? await prisma.forkRow.findUnique({ where: { forkId_forkRowId: { forkId: fork.id, forkRowId: parent } } }) : null;
    const pairs: PairRow[] = [pair, ...(parentPair ? [parentPair] : [])].map((p) => ({
      table: p.table as ForkTable, sourceRowId: p.sourceRowId, forkRowId: p.forkRowId, base: (p.base ?? {}) as Record<string, string>,
    }));
    return {
      forkId: fork.id,
      rootSourceId: fork.sourceCollectionId,
      pairs,
      source: new Map(s ? [[s.id, s]] : []),
      fork: new Map(f ? [[f.id, f]] : []),
      sourceOnly: [],
      forkOnly: [],
    };
  }

  private async loadRow(workspaceId: string, table: ForkTable, id: string): Promise<SideRow | null> {
    const r = table === 'collection'
      ? await prisma.collection.findFirst({ where: { id, workspaceId } })
      : await prisma.apiRequest.findFirst({ where: { id, workspaceId } });
    if (!r) return null;
    const cols: Cols = {};
    for (const k of CONTENT_FIELDS[table]) cols[k] = (r as Record<string, unknown>)[k] ?? null;
    return { table, id: r.id, deleted: r.deletedAt !== null, cols };
  }

  /** Both sides' rows for the compare (bounded: SIDE_MAX_ROWS per side, else MERGE_TOO_LARGE). */
  private async planInput(tx: Tx, fork: ForkRecord): Promise<PlanInput> {
    const pairsDb = await tx.forkRow.findMany({ where: { forkId: fork.id } });
    const pairs: PairRow[] = pairsDb.map((p) => ({
      table: p.table as ForkTable,
      sourceRowId: p.sourceRowId,
      forkRowId: p.forkRowId,
      base: (p.base ?? {}) as Record<string, string>,
    }));
    const [source, fk] = await Promise.all([
      this.loadSide(tx, fork.sourceWorkspaceId!, fork.sourceCollectionId, pairs.map((p) => [p.table, p.sourceRowId])),
      this.loadSide(tx, fork.forkWorkspaceId, fork.forkCollectionId, pairs.map((p) => [p.table, p.forkRowId])),
    ]);
    const paired = {
      source: new Set(pairs.map((p) => p.sourceRowId)),
      fork: new Set(pairs.map((p) => p.forkRowId)),
    };
    return {
      forkId: fork.id,
      rootSourceId: fork.sourceCollectionId,
      pairs,
      source: source.rows,
      fork: fk.rows,
      sourceOnly: source.live.filter((r) => !paired.source.has(r.id)),
      forkOnly: fk.live.filter((r) => !paired.fork.has(r.id)),
    };
  }

  /** Live rows under the root, plus every paired row (live or deleted). */
  private async loadSide(
    tx: Tx,
    workspaceId: string,
    rootId: string,
    paired: Array<[ForkTable, string]>,
  ): Promise<{ rows: Map<string, SideRow>; live: SideRow[] }> {
    const folders = await tx.collection.findMany({
      where: { workspaceId, deletedAt: null },
      select: { id: true, parentId: true },
    });
    const ids = folders.some((f) => f.id === rootId) ? subtree(folders, rootId) : [];
    if (ids.length > SIDE_MAX_ROWS) throw new AppError('MERGE_TOO_LARGE', 422, undefined, { details: { max: SIDE_MAX_ROWS } });
    const pairCols = paired.filter(([t]) => t === 'collection').map(([, id]) => id);
    const pairReqs = paired.filter(([t]) => t === 'request').map(([, id]) => id);
    const [cols, reqs] = await Promise.all([
      tx.collection.findMany({ where: { workspaceId, id: { in: [...new Set([...ids, ...pairCols])] } } }),
      tx.apiRequest.findMany({
        where: {
          workspaceId,
          OR: [{ collectionId: { in: ids }, deletedAt: null }, { id: { in: pairReqs } }],
        },
        take: SIDE_MAX_ROWS + 1,
      }),
    ]);
    if (reqs.length > SIDE_MAX_ROWS) throw new AppError('MERGE_TOO_LARGE', 422, undefined, { details: { max: SIDE_MAX_ROWS } });
    const inTree = new Set(ids);
    const rows = new Map<string, SideRow>();
    const live: SideRow[] = [];
    const add = (table: ForkTable, r: Record<string, unknown> & { id: string; deletedAt: Date | null }, inSubtree: boolean) => {
      const cols: Cols = {};
      for (const k of CONTENT_FIELDS[table]) cols[k] = r[k] ?? null;
      const row: SideRow = { table, id: r.id, deleted: r.deletedAt !== null, cols };
      rows.set(r.id, row);
      if (inSubtree && !row.deleted) live.push(row);
    };
    for (const c of cols) add('collection', c as never, inTree.has(c.id));
    for (const r of reqs) add('request', r as never, r.collectionId !== null && inTree.has(r.collectionId));
    return { rows, live };
  }

  /** Fork views for the caller: names only for workspaces the caller can read. */
  private async views(userId: string, forks: ForkRecord[]): Promise<ForkView[]> {
    if (forks.length === 0) return [];
    const wsIds = [...new Set(forks.flatMap((f) => [f.forkWorkspaceId, ...(f.sourceWorkspaceId ? [f.sourceWorkspaceId] : [])]))];
    const colIds = [...new Set(forks.flatMap((f) => [f.sourceCollectionId, f.forkCollectionId]))];
    const [wss, cols] = await Promise.all([
      prisma.workspace.findMany({
        where: { id: { in: wsIds } },
        select: {
          id: true, name: true, deletedAt: true, ownerUserId: true,
          ownerTeam: { select: { members: { where: { userId }, select: { userId: true } } } },
        },
      }),
      prisma.collection.findMany({ where: { id: { in: colIds } }, select: { id: true, name: true, deletedAt: true } }),
    ]);
    const ws = new Map(wss.map((w) => [w.id, w]));
    const col = new Map(cols.map((c) => [c.id, c]));
    const visible = (id: string | null): string | null => {
      const w = id ? ws.get(id) : undefined;
      if (!w || w.deletedAt) return null;
      const member = w.ownerUserId === userId || (w.ownerTeam?.members.length ?? 0) > 0;
      return member ? w.name : null;
    };
    return forks.map((f) => {
      const srcRoot = col.get(f.sourceCollectionId);
      const srcWs = f.sourceWorkspaceId ? ws.get(f.sourceWorkspaceId) : undefined;
      const root = col.get(f.forkCollectionId);
      return {
        id: f.id,
        sourceWorkspaceId: f.sourceWorkspaceId,
        sourceCollectionId: f.sourceCollectionId,
        forkWorkspaceId: f.forkWorkspaceId,
        forkCollectionId: f.forkCollectionId,
        sourceWorkspaceName: visible(f.sourceWorkspaceId),
        forkWorkspaceName: visible(f.forkWorkspaceId),
        name: root && !root.deletedAt && visible(f.forkWorkspaceId) !== null ? root.name : null,
        detached: !f.sourceWorkspaceId || !srcWs || !!srcWs.deletedAt || !srcRoot || !!srcRoot.deletedAt,
        createdAt: f.createdAt.toISOString(),
        lastSyncedAt: f.lastSyncedAt.toISOString(),
      };
    });
  }
}

/** Folder ids of the subtree under `rootId` (root included), cycle safe. */
function subtree(folders: Array<{ id: string; parentId: string | null }>, rootId: string): string[] {
  const kids = new Map<string, string[]>();
  for (const f of folders) {
    if (!f.parentId) continue;
    const l = kids.get(f.parentId);
    if (l) l.push(f.id);
    else kids.set(f.parentId, [f.id]);
  }
  const out: string[] = [];
  const seen = new Set<string>([rootId]);
  const queue = [rootId];
  while (queue.length) {
    const id = queue.shift()!;
    out.push(id);
    for (const c of kids.get(id) ?? []) {
      if (seen.has(c)) continue;
      seen.add(c);
      queue.push(c);
    }
  }
  return out;
}

const FORK_GROUPS_OF = (t: ForkTable): Record<string, readonly string[]> => FORK_GROUPS[t] as Record<string, readonly string[]>;
