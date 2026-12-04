"use strict";
var __decorate = (this && this.__decorate) || function (decorators, target, key, desc) {
    var c = arguments.length, r = c < 3 ? target : desc === null ? desc = Object.getOwnPropertyDescriptor(target, key) : desc, d;
    if (typeof Reflect === "object" && typeof Reflect.decorate === "function") r = Reflect.decorate(decorators, target, key, desc);
    else for (var i = decorators.length - 1; i >= 0; i--) if (d = decorators[i]) r = (c < 3 ? d(r) : c > 3 ? d(target, key, r) : d(target, key)) || r;
    return c > 3 && r && Object.defineProperty(target, key, r), r;
};
var __metadata = (this && this.__metadata) || function (k, v) {
    if (typeof Reflect === "object" && typeof Reflect.metadata === "function") return Reflect.metadata(k, v);
};
var __param = (this && this.__param) || function (paramIndex, decorator) {
    return function (target, key) { decorator(target, key, paramIndex); }
};
Object.defineProperty(exports, "__esModule", { value: true });
exports.ForkService = exports.MERGE_TX_TIMEOUT_MS = void 0;
const common_1 = require("@nestjs/common");
const node_crypto_1 = require("node:crypto");
const db_1 = require("@volt/db");
const shared_1 = require("@volt/shared");
const app_error_1 = require("../common/app.error");
const rate_limit_1 = require("../common/rate-limit");
const audit_service_1 = require("../audit/audit.service");
const entitlement_service_1 = require("../entitlements/entitlement.service");
const workspace_service_1 = require("../workspace/workspace.service");
const sync_service_1 = require("./sync.service");
const change_log_1 = require("./change-log");
const scrub_variables_1 = require("./scrub-variables");
const fork_ids_1 = require("./fork-ids");
const fork_merge_1 = require("./fork-merge");
/** One side may hold this many rows in a compare before it is refused as too large. */
const SIDE_MAX_ROWS = shared_1.FORK_MAX_ROWS * 2;
/** Merge transaction timeout (two locks, up to 500 rows through push). */
exports.MERGE_TX_TIMEOUT_MS = 30_000;
const COPY_TX_TIMEOUT_MS = 30_000;
/**
 * F6-03 fork and merge (docs/decisions/F6.md, F6b). A fork copies a
 * collection subtree into another team workspace of the same company; merge is
 * a server-side 3-way compare by group hash (fork-merge.ts) written through
 * `SyncService.pushLocked`, so folder ACL, plan caps and the change log apply.
 * Everything runs on demand: no timer, no cache, no listener.
 */
let ForkService = class ForkService {
    sync;
    workspaces;
    entitlements;
    audit;
    /** 20 fork, preview or merge calls per minute per user (bounded, no timer). */
    limiter = new rate_limit_1.FixedWindowLimiter({ max: 20, windowMs: 60_000, maxKeys: 5_000 });
    constructor(sync, workspaces, entitlements, audit) {
        this.sync = sync;
        this.workspaces = workspaces;
        this.entitlements = entitlements ?? new entitlement_service_1.EntitlementService();
        this.audit = audit ?? new audit_service_1.AuditService();
    }
    /** Looser limit for the reads a dialog makes (status, diff): 120 per minute per user. */
    readLimiter = new rate_limit_1.FixedWindowLimiter({ max: 120, windowMs: 60_000, maxKeys: 5_000 });
    throttleRead(userId) {
        if (!this.readLimiter.hit(userId).allowed)
            throw new app_error_1.AppError('RATE_LIMITED', 429);
    }
    throttle(userId) {
        if (!this.limiter.hit(userId).allowed)
            throw new app_error_1.AppError('RATE_LIMITED', 429);
    }
    /** Both workspace locks, in ascending key order (a push takes one, so no cycle). */
    async lockBoth(tx, a, b) {
        const keys = [...new Set([this.sync.workspaceLockKey(a), this.sync.workspaceLockKey(b)])].sort((x, y) => x - y);
        for (const k of keys)
            await tx.$executeRaw `SELECT pg_advisory_xact_lock(${k})`;
    }
    requireForks(...accounts) {
        for (const a of accounts) {
            if (!this.entitlements.hasFeature(a, 'forks')) {
                throw new app_error_1.AppError('PLAN_FEATURE_UNAVAILABLE', 403, 'Fork and merge are part of the Business plan.', {
                    details: { feature: 'forks', plan: a.eff.limits },
                });
            }
        }
    }
    // ─────────────────────────────────────────────────────────
    // Create
    // ─────────────────────────────────────────────────────────
    async create(userId, input) {
        this.throttle(userId);
        const { sourceWorkspaceId: srcWs, targetWorkspaceId: dstWs, collectionId } = input;
        if (srcWs === dstWs)
            throw new app_error_1.AppError('FORK_TARGET_INVALID', 403);
        const { workspace: src } = await this.workspaces.assertRole(userId, srcWs, 'VIEWER');
        const { workspace: dst } = await this.workspaces.assertRole(userId, dstWs, 'EDITOR');
        if (!src.ownerTeamId || !dst.ownerTeamId)
            throw new app_error_1.AppError('FORK_TARGET_INVALID', 403);
        const teams = await db_1.prisma.team.findMany({
            where: { id: { in: [src.ownerTeamId, dst.ownerTeamId] } },
            select: { id: true, organizationId: true },
        });
        const orgs = new Set(teams.map((t) => t.organizationId));
        if (orgs.size !== 1 || [...orgs][0] === null)
            throw new app_error_1.AppError('FORK_TARGET_INVALID', 403);
        const [srcPlan, dstPlan] = await Promise.all([
            this.entitlements.forWorkspace(db_1.prisma, srcWs),
            this.entitlements.forWorkspace(db_1.prisma, dstWs),
        ]);
        this.requireForks(srcPlan.account, dstPlan.account);
        const forkId = input.forkId ?? (0, node_crypto_1.randomUUID)();
        const same = (f) => f.sourceWorkspaceId === srcWs && f.sourceCollectionId === collectionId && f.forkWorkspaceId === dstWs && f.createdBy === userId;
        const out = await db_1.prisma.$transaction(async (tx) => {
            await this.lockBoth(tx, srcWs, dstWs);
            // Idempotent retry: the same id and arguments return the fork already made.
            const existing = await tx.collectionFork.findUnique({ where: { id: forkId } });
            if (existing) {
                if (!same(existing))
                    throw new app_error_1.AppError('VALIDATION_ERROR', 409, 'This fork id is already in use.');
                return { fork: existing, revision: null };
            }
            await this.entitlements.assertWritable(tx, dstPlan.account, dstPlan.ws);
            // Forks whose fork root or workspace was deleted do not hold a slot.
            const [slots] = await tx.$queryRaw `
        SELECT count(*)::int AS n FROM collection_forks f
        JOIN workspaces w ON w.id = f.fork_workspace_id AND w.deleted_at IS NULL
        JOIN collections c ON c.id = f.fork_collection_id AND c.deleted_at IS NULL
        WHERE f.source_workspace_id = ${srcWs}::uuid`;
            const used = slots?.n ?? 0;
            if (used >= shared_1.FORK_MAX_PER_WORKSPACE)
                throw new app_error_1.AppError('FORK_LIMIT', 422, undefined, { details: { max: shared_1.FORK_MAX_PER_WORKSPACE } });
            // Live folders of the source, then the subtree under the collection.
            const folders = await tx.collection.findMany({
                where: { workspaceId: srcWs, deletedAt: null },
                select: { id: true, parentId: true },
            });
            if (!folders.some((f) => f.id === collectionId))
                throw new app_error_1.AppError('ROW_NOT_FOUND', 404);
            const ids = subtree(folders, collectionId);
            const reqCount = await tx.apiRequest.count({ where: { workspaceId: srcWs, deletedAt: null, collectionId: { in: ids } } });
            if (ids.length + reqCount > shared_1.FORK_MAX_ROWS) {
                throw new app_error_1.AppError('FORK_TOO_LARGE', 422, undefined, { details: { max: shared_1.FORK_MAX_ROWS, rows: ids.length + reqCount } });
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
            const forkOf = (id) => (0, fork_ids_1.forkIdOf)(forkId, id);
            const target = await tx.workspace.findUniqueOrThrow({ where: { id: dstWs }, select: { currentRevision: true } });
            let rev = target.currentRevision;
            const colData = [];
            const reqData = [];
            const pending = [];
            const pairs = [];
            for (const id of ids) {
                const c = byId.get(id);
                if (!c)
                    continue;
                rev += 1n;
                const row = {
                    parentId: id === collectionId ? null : c.parentId ? forkOf(c.parentId) : null,
                    name: c.name,
                    description: c.description,
                    sortOrder: c.sortOrder,
                    variables: (0, scrub_variables_1.scrubVariables)(c.variables),
                    auth: c.auth,
                    headers: c.headers,
                    mocks: c.mocks,
                };
                colData.push({
                    id: forkOf(id), workspaceId: dstWs, ...row, forkId: id === collectionId ? forkId : null,
                    revision: rev, updatedBy: userId,
                });
                const e = (0, change_log_1.entryFor)('collection', null, row);
                if (e)
                    pending.push({ ...e, rowId: forkOf(id), revision: rev });
                pairs.push({ forkId, table: 'collection', sourceRowId: id, forkRowId: forkOf(id), base: (0, shared_1.hashGroups)('collection', c) });
            }
            for (const r of reqs) {
                rev += 1n;
                const row = {
                    collectionId: forkOf(r.collectionId),
                    name: r.name, method: r.method, url: r.url,
                    headers: r.headers, queryParams: r.queryParams, pathVariables: r.pathVariables,
                    bodyType: r.bodyType, body: r.body, auth: r.auth,
                    preRequestScript: r.preRequestScript, postResponseScript: r.postResponseScript,
                    description: r.description, examples: r.examples, sortOrder: r.sortOrder,
                };
                reqData.push({ id: forkOf(r.id), workspaceId: dstWs, ...row, revision: rev, updatedBy: userId });
                const e = (0, change_log_1.entryFor)('request', null, row);
                if (e)
                    pending.push({ ...e, rowId: forkOf(r.id), revision: rev });
                pairs.push({ forkId, table: 'request', sourceRowId: r.id, forkRowId: forkOf(r.id), base: (0, shared_1.hashGroups)('request', r) });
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
            await (0, change_log_1.writeChangeEntries)(tx, dstWs, userId, pending);
            await tx.workspace.update({ where: { id: dstWs }, data: { currentRevision: rev } });
            return { fork, revision: rev };
        }, { timeout: COPY_TX_TIMEOUT_MS }).catch((e) => {
            if (e?.code === 'P2002')
                throw new app_error_1.AppError('VALIDATION_ERROR', 409, 'This fork collides with existing rows. Try again.');
            throw e;
        });
        if (out.revision !== null) {
            this.sync.announce(dstWs, out.revision);
            await this.audit.record(dst.ownerTeamId, userId, 'FORK_CREATED', {
                forkId, sourceWorkspaceId: srcWs, collectionId, targetWorkspaceId: dstWs,
            });
        }
        return (await this.views(userId, [out.fork]))[0];
    }
    // ─────────────────────────────────────────────────────────
    // Read
    // ─────────────────────────────────────────────────────────
    /** Forks where the workspace is the source or the fork side (newest first, at most FORK_LIST_MAX). */
    async list(userId, workspaceId) {
        await this.workspaces.assertRole(userId, workspaceId, 'VIEWER');
        const rows = await db_1.prisma.collectionFork.findMany({
            where: { OR: [{ sourceWorkspaceId: workspaceId }, { forkWorkspaceId: workspaceId }] },
            orderBy: { createdAt: 'desc' },
            take: shared_1.FORK_LIST_MAX,
        });
        return { items: await this.views(userId, rows) };
    }
    async status(userId, forkId) {
        this.throttleRead(userId);
        const fork = await this.loadFork(userId, forkId);
        const [view] = await this.views(userId, [fork]);
        if (view.detached)
            return { ...view, behind: 0, ahead: 0, conflicts: 0 };
        const diffs = await db_1.prisma.$transaction(async (tx) => (0, fork_merge_1.diffFork)(await this.planInput(tx, fork)), { isolationLevel: db_1.Prisma.TransactionIsolationLevel.RepeatableRead });
        let behind = 0;
        let ahead = 0;
        let conflicts = 0;
        for (const d of diffs) {
            if (d.gone)
                continue;
            const verdicts = Object.values(d.groups);
            const isConflict = d.del === 'conflict' || verdicts.includes('conflict');
            if (isConflict)
                conflicts++;
            // A conflict is a change on both sides: it counts as behind and as ahead.
            if (isConflict || d.kind === 'sourceOnly' || d.del === 'source' || verdicts.includes('source'))
                behind++;
            if (isConflict || d.kind === 'forkOnly' || d.del === 'fork' || verdicts.includes('fork'))
                ahead++;
        }
        return { ...view, behind, ahead, conflicts };
    }
    async preview(userId, forkId, direction, scopeCollectionId) {
        this.throttle(userId);
        const fork = await this.loadFork(userId, forkId);
        await this.assertLive(db_1.prisma, fork);
        const { inp, sourceRevision, forkRevision } = await db_1.prisma.$transaction(async (tx) => {
            // Revisions first, in the same snapshot as the rows.
            const [s, f] = await this.revisions(tx, fork);
            return { inp: await this.planInput(tx, fork), sourceRevision: s, forkRevision: f };
        }, { isolationLevel: db_1.Prisma.TransactionIsolationLevel.RepeatableRead });
        const all = (0, fork_merge_1.diffFork)(inp);
        const scope = this.scopeOf(inp, all, scopeCollectionId);
        const plans = (0, fork_merge_1.planDirection)((0, fork_merge_1.scoped)(inp, all, scope), direction);
        return {
            direction,
            sourceRevision: sourceRevision.toString(),
            forkRevision: forkRevision.toString(),
            rows: (0, fork_merge_1.previewRows)(plans),
            total: plans.length,
            tooLarge: plans.length > shared_1.MERGE_MAX_ROWS,
            conflictCount: (0, fork_merge_1.conflictCount)(plans),
            ...(plans.length > shared_1.MERGE_MAX_ROWS ? { subfolders: (0, fork_merge_1.subfolderCounts)(inp, all, plans, scope ?? inp.rootSourceId) } : {}),
        };
    }
    /** Resolve `scopeCollectionId` to a folder of the compare (404 when it is not one). */
    scopeOf(inp, diffs, id) {
        if (!id)
            return null;
        const key = (0, fork_merge_1.resolveScope)(inp, diffs, id);
        if (!key)
            throw new app_error_1.AppError('ROW_NOT_FOUND', 404);
        return key;
    }
    /** The two values of each conflicting group of one pair. */
    async diff(userId, forkId, rowId, scopeCollectionId) {
        this.throttleRead(userId);
        const fork = await this.loadFork(userId, forkId);
        await this.assertLive(db_1.prisma, fork);
        // Cheap path: one pair and its two rows. A scope or an unpaired row needs the whole compare.
        const inp = (!scopeCollectionId && (await this.pairInput(fork, rowId))) ||
            (await db_1.prisma.$transaction((tx) => this.planInput(tx, fork), { isolationLevel: db_1.Prisma.TransactionIsolationLevel.RepeatableRead }));
        const all = (0, fork_merge_1.diffFork)(inp);
        const scope = this.scopeOf(inp, all, scopeCollectionId);
        const d = (0, fork_merge_1.scoped)(inp, all, scope).find((x) => x.rowId === rowId && !x.gone);
        if (!d)
            throw new app_error_1.AppError('ROW_NOT_FOUND', 404);
        const s = inp.source.get(d.rowId);
        const f = inp.fork.get(d.forkRowId);
        const pick = (row, group) => {
            const out = {};
            const names = (FORK_GROUPS_OF(d.table))[group] ?? [];
            for (const c of names)
                out[c] = row && !row.deleted ? (row.cols[c] ?? null) : null;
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
    async merge(userId, forkId, input) {
        this.throttle(userId);
        const direction = input.direction;
        const fork = await this.loadFork(userId, forkId);
        await this.assertLive(db_1.prisma, fork);
        const sourceWs = fork.sourceWorkspaceId;
        const targetWs = (0, fork_merge_1.targetOf)(direction) === 'source' ? sourceWs : fork.forkWorkspaceId;
        const { workspace: target } = await this.workspaces.assertRole(userId, targetWs, 'EDITOR');
        const [a, b] = await Promise.all([
            this.entitlements.forWorkspace(db_1.prisma, sourceWs),
            this.entitlements.forWorkspace(db_1.prisma, fork.forkWorkspaceId),
        ]);
        const orgs = await db_1.prisma.workspace.findMany({
            where: { id: { in: [sourceWs, fork.forkWorkspaceId] } },
            select: { ownerTeam: { select: { organizationId: true } } },
        });
        const orgIds = new Set(orgs.map((w) => w.ownerTeam?.organizationId ?? null));
        if (orgs.length !== 2 || orgIds.size !== 1 || [...orgIds][0] === null)
            throw new app_error_1.AppError('FORK_TARGET_INVALID', 403);
        this.requireForks(a.account, b.account);
        const resolutions = input.resolutions ?? [];
        const out = await db_1.prisma.$transaction(async (tx) => {
            await this.lockBoth(tx, sourceWs, fork.forkWorkspaceId);
            const current = await tx.collectionFork.findUnique({ where: { id: forkId } });
            if (!current)
                throw new app_error_1.AppError('FORK_NOT_FOUND', 404);
            await this.assertLive(tx, current);
            const [sRev, fRev] = await this.revisions(tx, current);
            if (sRev.toString() !== input.sourceRevision || fRev.toString() !== input.forkRevision) {
                throw new app_error_1.AppError('MERGE_STALE', 409, undefined, {
                    details: { sourceRevision: sRev.toString(), forkRevision: fRev.toString() },
                });
            }
            const inp = await this.planInput(tx, current);
            const all = (0, fork_merge_1.diffFork)(inp);
            const scope = this.scopeOf(inp, all, input.scopeCollectionId);
            const diffs = (0, fork_merge_1.scoped)(inp, all, scope);
            const plans = (0, fork_merge_1.planDirection)(diffs, direction);
            if (plans.length > shared_1.MERGE_MAX_ROWS) {
                throw new app_error_1.AppError('MERGE_TOO_LARGE', 422, undefined, {
                    details: { max: shared_1.MERGE_MAX_ROWS, rows: plans.length, subfolders: (0, fork_merge_1.subfolderCounts)(inp, all, plans, scope ?? inp.rootSourceId) },
                });
            }
            const missing = (0, fork_merge_1.unresolved)(plans, resolutions);
            if (missing.length > 0)
                throw new app_error_1.AppError('MERGE_UNRESOLVED', 422, undefined, { details: { missing: missing.length } });
            const built = (0, fork_merge_1.buildMerge)(inp, direction, plans, resolutions);
            // Writes go through push: folder ACL, plan caps, read-only and the
            // change log apply. Any refusal aborts the whole merge (rolls back).
            const targetRev = (0, fork_merge_1.targetOf)(direction) === 'source' ? sRev : fRev;
            const res = await this.sync.pushLocked(tx, userId, targetWs, targetRev, built.changes, { refusals: true });
            if (res.refused.length > 0) {
                const folder = res.refused.some((r) => r.limit === shared_1.FOLDER_READ_ONLY_LIMIT);
                throw new app_error_1.AppError(folder ? 'FOLDER_READ_ONLY' : 'PLAN_LIMIT_EXCEEDED', folder ? 403 : 402, undefined, {
                    details: {
                        refused: res.refused.map((r) => ({ table: r.table, rowId: r.rowId, limit: r.limit, max: r.max })),
                    },
                });
            }
            // Base hashes: processed pairs now share the origin's values (or keep the target's own change).
            const bases = new Map(built.baseUpdates);
            const skip = new Set(plans.map((p) => p.diff.rowId));
            for (const [k, v] of (0, fork_merge_1.convergedBases)(inp, direction, skip, new Set(diffs.map((d) => d.rowId))))
                bases.set(k, v);
            for (const k of built.removePairs)
                bases.delete(k);
            const remove = [...built.removePairs, ...(0, fork_merge_1.gonePairs)(diffs)];
            if (remove.length)
                await tx.forkRow.deleteMany({ where: { forkId, sourceRowId: { in: remove } } });
            if (built.newPairs.length) {
                await tx.forkRow.createMany({ data: built.newPairs.map((p) => ({ forkId, ...p })) });
            }
            if (bases.size) {
                const ids = [...bases.keys()];
                const json = ids.map((k) => JSON.stringify(bases.get(k)));
                await tx.$executeRaw `
          UPDATE fork_rows f SET base = v.base::jsonb
          FROM (SELECT * FROM unnest(${ids}::uuid[], ${json}::text[]) AS t(id, base)) v
          WHERE f.fork_id = ${forkId}::uuid AND f.source_row_id = v.id`;
            }
            await tx.collectionFork.update({ where: { id: forkId }, data: { lastSyncedAt: new Date() } });
            return {
                built,
                sourceRevision: (0, fork_merge_1.targetOf)(direction) === 'source' ? res.newRevision : sRev,
                forkRevision: (0, fork_merge_1.targetOf)(direction) === 'fork' ? res.newRevision : fRev,
                moved: res.moved,
                targetRevision: res.newRevision,
            };
        }, { timeout: exports.MERGE_TX_TIMEOUT_MS });
        if (out.moved)
            this.sync.announce(targetWs, out.targetRevision);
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
    async loadFork(userId, forkId) {
        const fork = await db_1.prisma.collectionFork.findUnique({ where: { id: forkId } });
        if (!fork)
            throw new app_error_1.AppError('FORK_NOT_FOUND', 404);
        try {
            await this.workspaces.assertRole(userId, fork.forkWorkspaceId, 'VIEWER');
            if (fork.sourceWorkspaceId)
                await this.workspaces.assertRole(userId, fork.sourceWorkspaceId, 'VIEWER');
        }
        catch (e) {
            if (e instanceof app_error_1.AppError && e.code === 'WORKSPACE_NOT_FOUND')
                throw new app_error_1.AppError('FORK_NOT_FOUND', 404);
            throw e;
        }
        return fork;
    }
    /** 409 FORK_DETACHED when the source is gone: workspace hard- or soft-deleted, or its root folder deleted. */
    async assertLive(db, fork) {
        if (!fork.sourceWorkspaceId)
            throw new app_error_1.AppError('FORK_DETACHED', 409);
        const [ws, root] = await Promise.all([
            db.workspace.findUnique({ where: { id: fork.sourceWorkspaceId }, select: { deletedAt: true } }),
            db.collection.findUnique({ where: { id: fork.sourceCollectionId }, select: { deletedAt: true } }),
        ]);
        if (!ws || ws.deletedAt || !root || root.deletedAt)
            throw new app_error_1.AppError('FORK_DETACHED', 409);
        // A deleted fork root would read as "deleted on the fork" for every pair and a toSource merge would wipe the source.
        const [fws, froot] = await Promise.all([
            db.workspace.findUnique({ where: { id: fork.forkWorkspaceId }, select: { deletedAt: true } }),
            db.collection.findUnique({ where: { id: fork.forkCollectionId }, select: { deletedAt: true } }),
        ]);
        if (!fws || fws.deletedAt || !froot || froot.deletedAt)
            throw new app_error_1.AppError('FORK_ROOT_DELETED', 409);
    }
    async revisions(tx, fork) {
        const rows = await tx.workspace.findMany({
            where: { id: { in: [fork.sourceWorkspaceId, fork.forkWorkspaceId] }, deletedAt: null },
            select: { id: true, currentRevision: true },
        });
        const rev = new Map(rows.map((r) => [r.id, r.currentRevision]));
        const s = rev.get(fork.sourceWorkspaceId);
        const f = rev.get(fork.forkWorkspaceId);
        if (s === undefined)
            throw new app_error_1.AppError('FORK_DETACHED', 409);
        if (f === undefined)
            throw new app_error_1.AppError('FORK_NOT_FOUND', 404);
        return [s, f];
    }
    /** Only the pair `rowId` (plus its fork-side parent's pair, for the place group) and its two rows; null when not a pair. */
    async pairInput(fork, rowId) {
        const pair = await db_1.prisma.forkRow.findUnique({ where: { forkId_sourceRowId: { forkId: fork.id, sourceRowId: rowId } } });
        if (!pair)
            return null;
        const table = pair.table;
        const [s, f] = await Promise.all([
            this.loadRow(fork.sourceWorkspaceId, table, pair.sourceRowId),
            this.loadRow(fork.forkWorkspaceId, table, pair.forkRowId),
        ]);
        const parent = f?.cols[table === 'collection' ? 'parentId' : 'collectionId'];
        const parentPair = typeof parent === 'string' ? await db_1.prisma.forkRow.findUnique({ where: { forkId_forkRowId: { forkId: fork.id, forkRowId: parent } } }) : null;
        const pairs = [pair, ...(parentPair ? [parentPair] : [])].map((p) => ({
            table: p.table, sourceRowId: p.sourceRowId, forkRowId: p.forkRowId, base: (p.base ?? {}),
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
    async loadRow(workspaceId, table, id) {
        const r = table === 'collection'
            ? await db_1.prisma.collection.findFirst({ where: { id, workspaceId } })
            : await db_1.prisma.apiRequest.findFirst({ where: { id, workspaceId } });
        if (!r)
            return null;
        const cols = {};
        for (const k of change_log_1.CONTENT_FIELDS[table])
            cols[k] = r[k] ?? null;
        return { table, id: r.id, deleted: r.deletedAt !== null, cols };
    }
    /** Both sides' rows for the compare (bounded: SIDE_MAX_ROWS per side, else MERGE_TOO_LARGE). */
    async planInput(tx, fork) {
        const pairsDb = await tx.forkRow.findMany({ where: { forkId: fork.id } });
        const pairs = pairsDb.map((p) => ({
            table: p.table,
            sourceRowId: p.sourceRowId,
            forkRowId: p.forkRowId,
            base: (p.base ?? {}),
        }));
        const [source, fk] = await Promise.all([
            this.loadSide(tx, fork.sourceWorkspaceId, fork.sourceCollectionId, pairs.map((p) => [p.table, p.sourceRowId])),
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
    async loadSide(tx, workspaceId, rootId, paired) {
        const folders = await tx.collection.findMany({
            where: { workspaceId, deletedAt: null },
            select: { id: true, parentId: true },
        });
        const ids = folders.some((f) => f.id === rootId) ? subtree(folders, rootId) : [];
        if (ids.length > SIDE_MAX_ROWS)
            throw new app_error_1.AppError('MERGE_TOO_LARGE', 422, undefined, { details: { max: SIDE_MAX_ROWS } });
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
        if (reqs.length > SIDE_MAX_ROWS)
            throw new app_error_1.AppError('MERGE_TOO_LARGE', 422, undefined, { details: { max: SIDE_MAX_ROWS } });
        const inTree = new Set(ids);
        const rows = new Map();
        const live = [];
        const add = (table, r, inSubtree) => {
            const cols = {};
            for (const k of change_log_1.CONTENT_FIELDS[table])
                cols[k] = r[k] ?? null;
            const row = { table, id: r.id, deleted: r.deletedAt !== null, cols };
            rows.set(r.id, row);
            if (inSubtree && !row.deleted)
                live.push(row);
        };
        for (const c of cols)
            add('collection', c, inTree.has(c.id));
        for (const r of reqs)
            add('request', r, r.collectionId !== null && inTree.has(r.collectionId));
        return { rows, live };
    }
    /** Fork views for the caller: names only for workspaces the caller can read. */
    async views(userId, forks) {
        if (forks.length === 0)
            return [];
        const wsIds = [...new Set(forks.flatMap((f) => [f.forkWorkspaceId, ...(f.sourceWorkspaceId ? [f.sourceWorkspaceId] : [])]))];
        const colIds = [...new Set(forks.flatMap((f) => [f.sourceCollectionId, f.forkCollectionId]))];
        const [wss, cols] = await Promise.all([
            db_1.prisma.workspace.findMany({
                where: { id: { in: wsIds } },
                select: {
                    id: true, name: true, deletedAt: true, ownerUserId: true,
                    ownerTeam: { select: { members: { where: { userId }, select: { userId: true } } } },
                },
            }),
            db_1.prisma.collection.findMany({ where: { id: { in: colIds } }, select: { id: true, name: true, deletedAt: true } }),
        ]);
        const ws = new Map(wss.map((w) => [w.id, w]));
        const col = new Map(cols.map((c) => [c.id, c]));
        const visible = (id) => {
            const w = id ? ws.get(id) : undefined;
            if (!w || w.deletedAt)
                return null;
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
};
exports.ForkService = ForkService;
exports.ForkService = ForkService = __decorate([
    (0, common_1.Injectable)(),
    __param(2, (0, common_1.Optional)()),
    __param(3, (0, common_1.Optional)()),
    __metadata("design:paramtypes", [sync_service_1.SyncService,
        workspace_service_1.WorkspaceService,
        entitlement_service_1.EntitlementService,
        audit_service_1.AuditService])
], ForkService);
/** Folder ids of the subtree under `rootId` (root included), cycle safe. */
function subtree(folders, rootId) {
    const kids = new Map();
    for (const f of folders) {
        if (!f.parentId)
            continue;
        const l = kids.get(f.parentId);
        if (l)
            l.push(f.id);
        else
            kids.set(f.parentId, [f.id]);
    }
    const out = [];
    const seen = new Set([rootId]);
    const queue = [rootId];
    while (queue.length) {
        const id = queue.shift();
        out.push(id);
        for (const c of kids.get(id) ?? []) {
            if (seen.has(c))
                continue;
            seen.add(c);
            queue.push(c);
        }
    }
    return out;
}
const FORK_GROUPS_OF = (t) => shared_1.FORK_GROUPS[t];
//# sourceMappingURL=fork.service.js.map