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
var SyncService_1;
Object.defineProperty(exports, "__esModule", { value: true });
exports.SyncService = exports.SYNC_PUSH_TX_TIMEOUT_MS = void 0;
const common_1 = require("@nestjs/common");
const db_1 = require("@volt/db");
const shared_1 = require("@volt/shared");
const app_error_1 = require("../common/app.error");
const sync_stream_service_1 = require("./sync-stream.service");
const scrub_variables_1 = require("./scrub-variables");
const registry_1 = require("./registry");
const entitlement_service_1 = require("../entitlements/entitlement.service");
/** Returned by applyChange: the row was refused and not written. */
const REFUSED = 'refused';
/**
 * Sync engine — implements last-write-wins with monotonic per-workspace revision.
 *
 * Push flow:
 *   1. Acquire advisory lock for workspace (serializes concurrent pushes)
 *   2. Re-read currentRevision under lock
 *   3. If baseRevision != currentRevision → REVISION_CONFLICT (client must pull first)
 *   4. For each change:
 *        a. Read existing row (if any)
 *        b. If existing row's revision > baseRevision: that row was changed by someone
 *           else after the client's baseRevision. Save its state to ConflictLog
 *           BEFORE overwriting (last-write-wins, but with audit trail).
 *           [Note: this can't actually happen when baseRevision == currentRevision,
 *            since no row can have revision > workspace revision. Defensive check.]
 *        c. Increment workspace currentRevision
 *        d. Apply change with the new revision
 *   5. Release lock (automatic at transaction commit)
 *   6. Broadcast SSE 'change' event to subscribers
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
exports.SYNC_PUSH_TX_TIMEOUT_MS = 15_000;
let SyncService = SyncService_1 = class SyncService {
    streams;
    logger = new common_1.Logger(SyncService_1.name);
    async push(userId, workspaceId, baseRevision, changes, opts = {}) {
        const baseRev = BigInt(baseRevision);
        const result = await db_1.prisma.$transaction(async (tx) => {
            // Acquire advisory lock — serializes concurrent pushes for this workspace.
            // pg_advisory_xact_lock auto-releases at end of transaction.
            const lockKey = this.workspaceLockKey(workspaceId);
            await tx.$executeRaw `SELECT pg_advisory_xact_lock(${lockKey})`;
            // Re-read currentRevision under lock — this is the authoritative value.
            const workspace = await tx.workspace.findUniqueOrThrow({
                where: { id: workspaceId },
                select: { currentRevision: true },
            });
            // F8-04: a lapsed account's over-cap workspace takes no writes. Checked
            // before the revision so a read-only client does not loop on 409s.
            const { account, ws } = await this.entitlements.forWorkspace(tx, workspaceId);
            await this.entitlements.assertWritable(tx, account, ws);
            const ctx = { account, refusals: !!opts.refusals, refused: [], live: new Map() };
            if (workspace.currentRevision !== baseRev) {
                throw new app_error_1.AppError('REVISION_CONFLICT', 409, 'Your workspace is out of date. Pull latest changes first.', {
                    workspaceId,
                    baseRevision,
                    currentRevision: workspace.currentRevision.toString(),
                });
            }
            // Apply changes one by one. Each gets revision = currentRevision + 1, then increment.
            let revisionCounter = workspace.currentRevision;
            const applied = [];
            for (const change of changes) {
                const rev = revisionCounter + 1n;
                // A refused row is skipped: no revision, not in `applied`.
                if ((await this.applyChange(tx, workspaceId, userId, change, rev, ctx)) === REFUSED)
                    continue;
                revisionCounter = rev;
                applied.push({
                    table: change.table,
                    rowId: change.rowId,
                    revision: revisionCounter.toString(),
                });
            }
            // Commit new currentRevision
            await tx.workspace.update({
                where: { id: workspaceId },
                data: { currentRevision: revisionCounter },
            });
            return { newRevision: revisionCounter, applied, refused: ctx.refused, moved: revisionCounter !== baseRev };
        }, { timeout: exports.SYNC_PUSH_TX_TIMEOUT_MS });
        // Notify SSE subscribers (outside the transaction — after commit)
        if (result.moved)
            this.streams.broadcastChange(workspaceId, result.newRevision);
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
    async pull(workspaceId, sinceStr, tables) {
        const since = BigInt(sinceStr);
        const wanted = new Set(tables ?? shared_1.LEGACY_SYNC_TABLES);
        // F3-03: collection `mocks` only for desktops that name the tables (F3+).
        // A pull without `tables` gets exactly the pre-F3 payload.
        const withMocks = tables !== undefined;
        const none = Promise.resolve([]);
        const where = { workspaceId, revision: { gt: since } };
        const workspace = await db_1.prisma.workspace.findUniqueOrThrow({
            where: { id: workspaceId },
            select: { currentRevision: true },
        });
        // One query per requested table, in parallel.
        const registry = registry_1.SERVER_SYNC_REGISTRY.filter((d) => wanted.has(d.table));
        const docsP = Promise.all(registry.map((d) => d.model(db_1.prisma).findMany({ where, orderBy: { revision: 'asc' } })));
        const [collections, requests, environments, history] = await Promise.all([
            wanted.has('collection')
                ? db_1.prisma.collection.findMany({ where, orderBy: { revision: 'asc' } })
                : none,
            wanted.has('request')
                ? db_1.prisma.apiRequest.findMany({ where, orderBy: { revision: 'asc' } })
                : none,
            wanted.has('environment')
                ? db_1.prisma.environment.findMany({ where, orderBy: { revision: 'asc' } })
                : none,
            // History is device-private (snapshots carry resolved auth headers and
            // tokens). Never hand it to other members, including rows uploaded by
            // older desktop builds.
            Promise.resolve([]),
        ]);
        // Merge by revision asc into a single ordered stream.
        const fetched = [
            ...collections.map((c) => this.collectionToChange(c, withMocks)),
            ...requests.map((r) => this.requestToChange(r)),
            ...environments.map((e) => this.environmentToChange(e)),
            ...history.map((h) => this.historyToChange(h)),
            ...(await docsP).flatMap((rows, i) => rows.map((row) => this.docToChange(registry[i].table, row))),
        ].sort((a, b) => {
            const ar = BigInt(a.revision);
            const br = BigInt(b.revision);
            return ar < br ? -1 : ar > br ? 1 : 0;
        });
        return {
            currentRevision: workspace.currentRevision.toString(),
            changes: fetched,
            syncVersion: shared_1.SYNC_VERSION,
        };
    }
    /**
     * F8-04: tell open desktops of an account that its plan state changed
     * (webhook, seat change, member change). Callers: billing and company
     * services, after their write commits. One indexed query, no timer.
     */
    async notifyAccountChanged(target) {
        const where = 'userId' in target
            ? { ownerUserId: target.userId, deletedAt: null }
            : 'organizationId' in target
                ? { deletedAt: null, ownerTeam: { organizationId: target.organizationId } }
                : { ownerTeamId: target.teamId, deletedAt: null };
        const rows = await db_1.prisma.workspace.findMany({ where, select: { id: true } });
        return this.streams.broadcastAccount(rows.map((r) => r.id));
    }
    async listConflicts(workspaceId) {
        return db_1.prisma.conflictLog.findMany({
            where: { workspaceId },
            orderBy: { overwrittenAt: 'desc' },
            include: { author: { select: { id: true, name: true } } },
            take: 100,
        });
    }
    /**
     * Load a conflict entry. Unknown id → 404 WORKSPACE_NOT_FOUND (same answer
     * as a workspace the caller can't access). Callers must then authorize
     * against `conflict.workspaceId` before restoring.
     */
    async findConflict(conflictId) {
        const conflict = await db_1.prisma.conflictLog.findUnique({ where: { id: conflictId } });
        if (!conflict)
            throw new app_error_1.AppError('WORKSPACE_NOT_FOUND', 404);
        return conflict;
    }
    /**
     * Restore an overwritten row by reapplying its previous state as a new change.
     * The "winner" of the original conflict is overwritten in turn — recorded
     * as a fresh conflict entry. The caller must have authorized EDITOR on
     * `conflict.workspaceId` (see findConflict).
     */
    async restoreConflict(userId, conflict) {
        // Build a synthetic upsert change from the previous state.
        const change = {
            op: 'upsert',
            table: conflict.table,
            rowId: conflict.rowId,
            data: conflict.previousState,
        };
        // Read current revision to use as baseRevision (we want to apply now).
        const workspace = await db_1.prisma.workspace.findUniqueOrThrow({
            where: { id: conflict.workspaceId },
            select: { currentRevision: true },
        });
        const out = await this.push(userId, conflict.workspaceId, workspace.currentRevision.toString(), [change], { refusals: true });
        // A row the plan refused was not restored at all: say so (a collection
        // whose mocks were refused is restored without the extra mocks).
        const refused = out.refused?.[0];
        if (refused && out.applied.length === 0) {
            throw new app_error_1.AppError('PLAN_LIMIT_EXCEEDED', 402, undefined, {
                details: { limit: refused.limit, max: refused.max, used: refused.max, plan: refused.plan, upgradable: true },
            });
        }
        return out;
    }
    // ─────────────────────────────────────────────────────────
    // Internals
    // ─────────────────────────────────────────────────────────
    entitlements;
    constructor(streams, entitlements) {
        this.streams = streams;
        this.entitlements = entitlements ?? new entitlement_service_1.EntitlementService();
    }
    async applyChange(tx, workspaceId, userId, change, newRevision, ctx) {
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
    async admitRow(tx, ctx, key, max, countLive) {
        if (max === Number.POSITIVE_INFINITY)
            return true;
        let live = ctx.live.get(key);
        if (live === undefined)
            live = await countLive();
        if (live >= max) {
            ctx.live.set(key, live);
            return false;
        }
        ctx.live.set(key, live + 1);
        return true;
    }
    /** A live row of `key` was deleted: one less, if this push counted them. */
    releaseRow(ctx, key) {
        const live = ctx.live.get(key);
        if (live !== undefined)
            ctx.live.set(key, Math.max(0, live - 1));
    }
    refuse(ctx, table, rowId, limit, max) {
        ctx.refused.push({ table, rowId, limit, max, plan: ctx.account.eff.limits });
    }
    async upsertRow(tx, workspaceId, userId, table, rowId, data, newRevision, ctx) {
        switch (table) {
            case 'collection': {
                const existing = await tx.collection.findUnique({ where: { id: rowId } });
                if (existing && existing.workspaceId !== workspaceId) {
                    throw new app_error_1.AppError('WORKSPACE_NOT_FOUND', 403, 'Row belongs to another workspace.');
                }
                if (existing) {
                    await this.logConflict(tx, workspaceId, userId, 'collection', existing);
                }
                // F3-03: `mocks` is validated (caps included) when present; a push
                // from an older desktop omits it and keeps the stored list.
                let mocks;
                if (data.mocks !== undefined) {
                    // Technical caps first (F3-03: a 400 the desktop never triggers).
                    const parsed = shared_1.CollectionMocks.safeParse(data.mocks);
                    if (!parsed.success) {
                        throw new app_error_1.AppError('VALIDATION_ERROR', 400, parsed.error.errors[0]?.message ?? 'Invalid mocks.');
                    }
                    // F8-03: only growth past the plan cap is refused. The stored list
                    // stays and the rest of the row applies; a list already over the
                    // cap (from a bigger plan) may still be edited or shrunk.
                    const max = this.entitlements.limit(ctx.account, 'mocksPerCollection');
                    const had = Array.isArray(existing?.mocks) ? existing.mocks.length : 0;
                    if (parsed.data.length > max && parsed.data.length > had) {
                        this.refuse(ctx, 'collection', rowId, 'mocksPerCollection', max);
                    }
                    else {
                        mocks = parsed.data;
                    }
                }
                await tx.collection.upsert({
                    where: { id: rowId },
                    create: {
                        id: rowId,
                        workspaceId,
                        parentId: data.parentId ?? null,
                        name: data.name ?? 'Untitled',
                        description: data.description ?? '',
                        sortOrder: data.sortOrder ?? 0,
                        variables: (0, scrub_variables_1.scrubVariables)(data.variables ?? []),
                        auth: data.auth ?? { type: 'inherit' },
                        headers: data.headers ?? [],
                        mocks: mocks ?? [],
                        revision: newRevision,
                    },
                    update: {
                        parentId: data.parentId ?? null,
                        name: data.name ?? existing?.name ?? 'Untitled',
                        description: data.description ?? existing?.description ?? '',
                        sortOrder: data.sortOrder ?? existing?.sortOrder ?? 0,
                        variables: (0, scrub_variables_1.scrubVariables)(data.variables ?? existing?.variables ?? []),
                        auth: data.auth ?? existing?.auth ?? { type: 'inherit' },
                        headers: data.headers ?? existing?.headers ?? [],
                        mocks: mocks ?? existing?.mocks ?? [],
                        revision: newRevision,
                        deletedAt: null,
                    },
                });
                break;
            }
            case 'request': {
                const existing = await tx.apiRequest.findUnique({ where: { id: rowId } });
                if (existing && existing.workspaceId !== workspaceId) {
                    throw new app_error_1.AppError('WORKSPACE_NOT_FOUND', 403);
                }
                if (!existing || existing.deletedAt) {
                    const max = this.entitlements.limit(ctx.account, 'requestsPerWorkspace');
                    const ok = await this.admitRow(tx, ctx, 'requestsPerWorkspace', max, () => tx.apiRequest.count({ where: { workspaceId, deletedAt: null } }));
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
                if (existing) {
                    await this.logConflict(tx, workspaceId, userId, 'request', existing);
                }
                await tx.apiRequest.upsert({
                    where: { id: rowId },
                    create: {
                        id: rowId,
                        workspaceId,
                        collectionId: data.collectionId ?? null,
                        name: data.name ?? 'Untitled',
                        method: data.method ?? 'GET',
                        url: data.url ?? '',
                        headers: data.headers ?? [],
                        queryParams: data.queryParams ?? [],
                        pathVariables: data.pathVariables ?? [],
                        bodyType: data.bodyType ?? 'none',
                        body: data.body ?? {},
                        auth: data.auth ?? { type: 'none' },
                        preRequestScript: data.preRequestScript ?? '',
                        postResponseScript: data.postResponseScript ?? '',
                        description: data.description ?? '',
                        examples: data.examples ?? [],
                        sortOrder: data.sortOrder ?? 0,
                        revision: newRevision,
                    },
                    update: {
                        collectionId: data.collectionId ?? null,
                        name: data.name ?? existing?.name ?? 'Untitled',
                        method: data.method ?? existing?.method ?? 'GET',
                        url: data.url ?? existing?.url ?? '',
                        headers: data.headers ?? existing?.headers ?? [],
                        queryParams: data.queryParams ?? existing?.queryParams ?? [],
                        pathVariables: data.pathVariables ?? existing?.pathVariables ?? [],
                        bodyType: data.bodyType ?? existing?.bodyType ?? 'none',
                        body: data.body ?? existing?.body ?? {},
                        auth: data.auth ?? existing?.auth ?? { type: 'none' },
                        preRequestScript: data.preRequestScript ?? existing?.preRequestScript ?? '',
                        postResponseScript: data.postResponseScript ?? existing?.postResponseScript ?? '',
                        description: data.description ?? existing?.description ?? '',
                        examples: data.examples ?? existing?.examples ?? [],
                        sortOrder: data.sortOrder ?? existing?.sortOrder ?? 0,
                        revision: newRevision,
                        deletedAt: null,
                    },
                });
                break;
            }
            case 'environment': {
                const existing = await tx.environment.findUnique({ where: { id: rowId } });
                if (existing && existing.workspaceId !== workspaceId) {
                    throw new app_error_1.AppError('WORKSPACE_NOT_FOUND', 403);
                }
                if (existing) {
                    await this.logConflict(tx, workspaceId, userId, 'environment', existing);
                }
                await tx.environment.upsert({
                    where: { id: rowId },
                    create: {
                        id: rowId,
                        workspaceId,
                        name: data.name ?? 'Environment',
                        sortOrder: data.sortOrder ?? 0,
                        variables: (0, scrub_variables_1.scrubVariables)(data.variables ?? []),
                        revision: newRevision,
                    },
                    update: {
                        name: data.name ?? existing?.name ?? 'Environment',
                        sortOrder: data.sortOrder ?? existing?.sortOrder ?? 0,
                        variables: (0, scrub_variables_1.scrubVariables)(data.variables ?? existing?.variables ?? []),
                        revision: newRevision,
                        deletedAt: null,
                    },
                });
                break;
            }
            case 'history': {
                // History is device-private and must not be stored server-side.
                // Older desktop builds still upload it: accept the change (so their
                // dirty flags clear) but drop the data.
                break;
            }
            default: {
                // F3-00: registry tables (globals, …).
                const desc = (0, registry_1.serverDescriptorFor)(table);
                if (!desc)
                    throw new app_error_1.AppError('VALIDATION_ERROR', 400, `Table ${table} is not synced by this server.`);
                if (desc.rowIdRule && !desc.rowIdRule(rowId, workspaceId)) {
                    throw new app_error_1.AppError('VALIDATION_ERROR', 400, `Invalid row id for ${table}.`);
                }
                const parsed = desc.parse.safeParse(data);
                if (!parsed.success) {
                    throw new app_error_1.AppError('VALIDATION_ERROR', 400, parsed.error.errors[0]?.message ?? 'Invalid input.');
                }
                const model = desc.model(tx);
                const existing = await model.findUnique({ where: { id: rowId } });
                if (existing && existing.workspaceId !== workspaceId) {
                    throw new app_error_1.AppError('WORKSPACE_NOT_FOUND', 403, 'Row belongs to another workspace.');
                }
                // R3: an overwrite by the row's last writer is not a conflict (every
                // autosave would otherwise copy up to 512 KB into conflict_log).
                if (existing && existing.updatedBy !== userId) {
                    await this.logConflict(tx, workspaceId, userId, table, this.withoutWriter(existing));
                }
                // A new (or un-deleted) row counts against the live-row cap: the plan
                // limit (F8-03), never above the technical cap of the descriptor.
                if (desc.planLimit && (!existing || existing.deletedAt)) {
                    const key = desc.planLimit;
                    const max = Math.min(this.entitlements.limit(ctx.account, key), desc.maxLivePerWorkspace?.max ?? Number.POSITIVE_INFINITY);
                    const ok = await this.admitRow(tx, ctx, key, max, () => model.count({ where: { workspaceId, deletedAt: null } }));
                    if (!ok) {
                        if (ctx.refusals) {
                            this.refuse(ctx, table, rowId, key, max);
                            return REFUSED;
                        }
                        // Older desktops: the F3 400 they handle (park this row, resend the rest).
                        throw new app_error_1.AppError('SYNC_ROW_LIMIT', 400, desc.maxLivePerWorkspace?.message(max), { table, rowId });
                    }
                }
                await model.upsert({
                    where: { id: rowId },
                    create: { id: rowId, workspaceId, ...desc.toData(parsed.data), revision: newRevision, updatedBy: userId },
                    update: { ...desc.toData(parsed.data, existing), revision: newRevision, deletedAt: null, updatedBy: userId },
                });
                break;
            }
        }
    }
    async deleteRow(tx, workspaceId, userId, table, rowId, newRevision, ctx) {
        // Soft delete + log conflict if there's prior state worth restoring.
        switch (table) {
            case 'collection': {
                const existing = await tx.collection.findUnique({ where: { id: rowId } });
                if (!existing || existing.workspaceId !== workspaceId)
                    return;
                await this.logConflict(tx, workspaceId, userId, 'collection', existing);
                await tx.collection.update({
                    where: { id: rowId },
                    data: { deletedAt: new Date(), revision: newRevision },
                });
                break;
            }
            case 'request': {
                const existing = await tx.apiRequest.findUnique({ where: { id: rowId } });
                if (!existing || existing.workspaceId !== workspaceId)
                    return;
                if (!existing.deletedAt)
                    this.releaseRow(ctx, 'requestsPerWorkspace');
                await this.logConflict(tx, workspaceId, userId, 'request', existing);
                await tx.apiRequest.update({
                    where: { id: rowId },
                    data: { deletedAt: new Date(), revision: newRevision },
                });
                break;
            }
            case 'environment': {
                const existing = await tx.environment.findUnique({ where: { id: rowId } });
                if (!existing || existing.workspaceId !== workspaceId)
                    return;
                await this.logConflict(tx, workspaceId, userId, 'environment', existing);
                await tx.environment.update({
                    where: { id: rowId },
                    data: { deletedAt: new Date(), revision: newRevision },
                });
                break;
            }
            case 'history': {
                const existing = await tx.historyEntry.findUnique({ where: { id: rowId } });
                if (!existing || existing.workspaceId !== workspaceId)
                    return;
                await tx.historyEntry.update({
                    where: { id: rowId },
                    data: { deletedAt: new Date(), revision: newRevision },
                });
                break;
            }
            default: {
                // F3-00: registry tables.
                const desc = (0, registry_1.serverDescriptorFor)(table);
                if (!desc)
                    throw new app_error_1.AppError('VALIDATION_ERROR', 400, `Table ${table} is not synced by this server.`);
                const model = desc.model(tx);
                const existing = await model.findUnique({ where: { id: rowId } });
                if (!existing || existing.workspaceId !== workspaceId)
                    return;
                if (desc.planLimit && !existing.deletedAt)
                    this.releaseRow(ctx, desc.planLimit);
                if (existing.updatedBy !== userId) {
                    await this.logConflict(tx, workspaceId, userId, table, this.withoutWriter(existing));
                }
                await model.update({
                    where: { id: rowId },
                    data: { deletedAt: new Date(), revision: newRevision, updatedBy: userId },
                });
                break;
            }
        }
    }
    /** Registry row as conflict previous state: the writer column is bookkeeping, not content. */
    withoutWriter(row) {
        const { updatedBy: _w, ...rest } = row;
        return rest;
    }
    async logConflict(tx, workspaceId, overwrittenBy, table, previousState) {
        await tx.conflictLog.create({
            data: {
                workspaceId,
                table,
                rowId: previousState.id,
                previousState: this.serializeForJson(previousState),
                overwrittenBy,
            },
        });
    }
    /**
     * Prisma row → plain JSON (drops BigInt revision, Date fields → ISO strings).
     */
    serializeForJson(obj) {
        return JSON.parse(JSON.stringify(obj, (_k, v) => {
            if (typeof v === 'bigint')
                return v.toString();
            return v;
        }));
    }
    collectionToChange(c, withMocks) {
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
    requestToChange(r) {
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
    environmentToChange(e) {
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
    historyToChange(h) {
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
    docToChange(table, row) {
        const revision = row.revision.toString();
        if (row.deletedAt)
            return { op: 'delete', table, rowId: row.id, revision };
        const desc = (0, registry_1.serverDescriptorFor)(table);
        return { op: 'upsert', table, rowId: row.id, revision, data: desc.toWire(row) };
    }
    /**
     * Convert a workspace UUID string to a stable bigint for pg_advisory_lock.
     * Uses Postgres hashtext() which returns int4, then casts via SQL.
     * Here we compute hashtext-equivalent in JS for the lock key.
     */
    workspaceLockKey(workspaceId) {
        // Simple djb2 hash → int32 range
        let hash = 5381;
        for (let i = 0; i < workspaceId.length; i++) {
            hash = ((hash << 5) + hash + workspaceId.charCodeAt(i)) | 0;
        }
        return hash;
    }
};
exports.SyncService = SyncService;
exports.SyncService = SyncService = SyncService_1 = __decorate([
    (0, common_1.Injectable)(),
    __param(1, (0, common_1.Optional)()),
    __metadata("design:paramtypes", [sync_stream_service_1.SyncStreamService,
        entitlement_service_1.EntitlementService])
], SyncService);
//# sourceMappingURL=sync.service.js.map