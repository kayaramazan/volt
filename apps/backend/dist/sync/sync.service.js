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
const change_log_1 = require("./change-log");
const entitlement_service_1 = require("../entitlements/entitlement.service");
const folder_acl_1 = require("./folder-acl");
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
exports.SYNC_PUSH_TX_TIMEOUT_MS = 15_000;
let SyncService = SyncService_1 = class SyncService {
    streams;
    logger = new common_1.Logger(SyncService_1.name);
    async push(userId, workspaceId, baseRevision, changes, opts = {}) {
        const result = await db_1.prisma.$transaction(async (tx) => {
            // Acquire advisory lock — serializes concurrent pushes for this workspace.
            // pg_advisory_xact_lock auto-releases at end of transaction.
            await tx.$executeRaw `SELECT pg_advisory_xact_lock(${this.workspaceLockKey(workspaceId)})`;
            return this.pushLocked(tx, userId, workspaceId, BigInt(baseRevision), changes, opts);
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
    /** Tell open desktops of a workspace that it moved (after the writing transaction committed). */
    announce(workspaceId, revision) {
        this.streams.broadcastChange(workspaceId, revision);
    }
    /**
     * The body of a push, for a transaction that already holds the workspace's
     * advisory lock (`push` takes it; F6-03 merge takes both locks itself and
     * calls this for the target). Writes the rows, the change log and the new
     * workspace revision; the caller commits and broadcasts.
     */
    async pushLocked(tx, userId, workspaceId, baseRev, changes, opts = {}) {
        // Re-read currentRevision under lock — this is the authoritative value.
        const workspace = await tx.workspace.findUniqueOrThrow({
            where: { id: workspaceId },
            select: { currentRevision: true },
        });
        // F8-04: a lapsed account's over-cap workspace takes no writes. Checked
        // before the revision so a read-only client does not loop on 409s.
        const { account, ws } = await this.entitlements.forWorkspace(tx, workspaceId);
        await this.entitlements.assertWritable(tx, account, ws);
        const ctx = {
            account,
            refusals: !!opts.refusals,
            refused: [],
            live: new Map(),
            entries: [],
            restore: !!opts.restore,
            acl: ws.ownerTeamId ? await this.loadAcl(tx, ws.ownerTeamId, workspaceId, userId) : null,
        };
        if (workspace.currentRevision !== baseRev) {
            throw new app_error_1.AppError('REVISION_CONFLICT', 409, 'Your workspace is out of date. Pull latest changes first.', {
                workspaceId,
                baseRevision: baseRev.toString(),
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
        // F4-01: change log in the same transaction, then a bounded prune of
        // entries past the plan's retention (no timer).
        await (0, change_log_1.writeChangeEntries)(tx, workspaceId, userId, ctx.entries);
        await (0, change_log_1.pruneChangeLog)(tx, workspaceId, (0, change_log_1.retentionCutoff)(this.entitlements.changeHistoryDays(account)));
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
        // F6-02: `editors` of pulled folders (partial index; only rules are read).
        // Present only when a rule exists: an absent value means "no rule".
        const editors = new Map();
        if (withMocks && collections.length > 0) {
            const rows = await db_1.prisma.$queryRaw `
        SELECT id::text AS id, editors::text[] AS editors FROM collections
        WHERE workspace_id = ${workspaceId}::uuid AND editors IS NOT NULL AND revision > ${since}`;
            for (const r of rows)
                editors.set(r.id, r.editors);
        }
        // F4: last writer of each row (one users query for the whole pull).
        const writers = [];
        const meta = (ch, row) => {
            const r = row;
            if (r.updatedAt instanceof Date)
                ch.updatedAt = r.updatedAt.toISOString();
            writers.push([ch, typeof r.updatedBy === 'string' ? r.updatedBy : null]);
            return ch;
        };
        // Merge by revision asc into a single ordered stream.
        const fetched = [
            ...collections.map((c) => meta(this.collectionToChange(c, withMocks, editors), c)),
            ...requests.map((r) => meta(this.requestToChange(r), r)),
            ...environments.map((e) => meta(this.environmentToChange(e), e)),
            ...history.map((h) => this.historyToChange(h)),
            ...(await docsP).flatMap((rows, i) => rows.map((row) => meta(this.docToChange(registry[i].table, row), row))),
        ].sort((a, b) => {
            const ar = BigInt(a.revision);
            const br = BigInt(b.revision);
            return ar < br ? -1 : ar > br ? 1 : 0;
        });
        const actors = await this.actors(writers.map(([, id]) => id));
        for (const [ch, id] of writers)
            ch.updatedBy = id ? actors.get(id) : null;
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
    /**
     * F4: names of authors, one query. A missing user (account deleted, no FK)
     * reads as "Deleted user".
     */
    async actors(ids) {
        const want = [...new Set([...ids].filter((x) => !!x))];
        const out = new Map();
        if (want.length === 0)
            return out;
        const users = await db_1.prisma.user.findMany({ where: { id: { in: want } }, select: { id: true, name: true } });
        for (const u of users)
            out.set(u.id, { id: u.id, name: u.name });
        for (const id of want)
            if (!out.has(id))
                out.set(id, { id, name: shared_1.DELETED_USER_NAME, deleted: true });
        return out;
    }
    /** Old conflict rows (F4: no new writes). `author` is null for a deleted account. */
    async listConflicts(workspaceId) {
        const rows = await db_1.prisma.conflictLog.findMany({
            where: { workspaceId },
            orderBy: { overwrittenAt: 'desc' },
            take: 100,
        });
        const users = await db_1.prisma.user.findMany({
            where: { id: { in: [...new Set(rows.map((r) => r.overwrittenBy).filter((x) => !!x))] } },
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
    async findConflict(conflictId) {
        const conflict = await db_1.prisma.conflictLog.findUnique({ where: { id: conflictId } });
        if (!conflict)
            throw new app_error_1.AppError('WORKSPACE_NOT_FOUND', 404);
        return conflict;
    }
    /**
     * Restore an overwritten row by reapplying its previous state as a new
     * change (F4-03: through restoreRow, so it writes an `op=restore` history
     * entry). The caller must have authorized EDITOR on `conflict.workspaceId`
     * (see findConflict).
     */
    async restoreConflict(userId, conflict) {
        return this.restoreRow(userId, conflict.workspaceId, conflict.table, conflict.rowId, conflict.previousState);
    }
    /**
     * F4-03: write `data` to a row as a synthetic upsert through push() (plan
     * checks included: 403 PLAN_READ_ONLY, 402 when the row is refused). The
     * caller authorized EDITOR on `workspaceId`. A concurrent push answers 409
     * REVISION_CONFLICT (retry).
     */
    async restoreRow(userId, workspaceId, table, rowId, data, baseRevision) {
        const change = { op: 'upsert', table, rowId, data };
        // `baseRevision`: the revision `data` was built against (history restore,
        // F4 review M1); a push since then answers 409. Without it (conflict
        // restore) the current revision is used: apply now.
        const base = baseRevision ??
            (await db_1.prisma.workspace.findUniqueOrThrow({
                where: { id: workspaceId },
                select: { currentRevision: true },
            })).currentRevision.toString();
        const out = await this.push(userId, workspaceId, base, [change], {
            refusals: true,
            restore: true,
        });
        // A row the plan refused was not restored at all: say so (a collection
        // whose mocks were refused is restored without the extra mocks).
        const refused = out.refused?.[0];
        if (refused && out.applied.length === 0) {
            if (refused.limit === shared_1.FOLDER_READ_ONLY_LIMIT)
                throw new app_error_1.AppError('FOLDER_READ_ONLY', 403);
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
    /** F6-02: folder rules for a pusher who is not the workspace OWNER (OWNER always passes). */
    async loadAcl(tx, teamId, workspaceId, userId) {
        const acl = await folder_acl_1.FolderAcl.load(tx, workspaceId, userId);
        if (!acl)
            return null;
        const m = await tx.teamMember.findFirst({ where: { teamId, userId }, select: { role: true } });
        return m?.role === 'OWNER' ? null : acl;
    }
    /**
     * F6-02: a write to a folder the pusher may not edit. A new desktop gets the
     * row back with the server's copy (`current`, or `deleted`); an older one is
     * acknowledged silently (the row stays on that device, like the plan path).
     */
    async refuseFolder(tx, ctx, table, rowId, existing) {
        if (!ctx.refusals) {
            // Older desktop: the F3 400 it handles (parks this row, resends the rest).
            throw new app_error_1.AppError('SYNC_ROW_LIMIT', 400, 'You can view this folder but not edit it.', { table, rowId });
        }
        const entry = { table, rowId, limit: shared_1.FOLDER_READ_ONLY_LIMIT, max: 0, plan: ctx.account.eff.limits };
        if (!existing || existing.deletedAt) {
            entry.deleted = true;
        }
        else if (table === 'request') {
            entry.current = this.requestToChange(existing).data;
        }
        else {
            const ed = await this.editorsOf([rowId], tx);
            entry.current = this.collectionToChange(existing, true, ed).data;
        }
        if (entry.current && existing) {
            const e = existing;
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
    async editorsOf(ids, db = db_1.prisma) {
        if (ids.length === 0)
            return new Map();
        const rows = await db.$queryRaw `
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
    async setFolderAccess(userId, workspaceId, teamId, collectionId, editors) {
        const out = await db_1.prisma.$transaction(async (tx) => {
            await tx.$executeRaw `SELECT pg_advisory_xact_lock(${this.workspaceLockKey(workspaceId)})`;
            const ws = await tx.workspace.findUniqueOrThrow({
                where: { id: workspaceId },
                select: { currentRevision: true },
            });
            const { account, ws: ref } = await this.entitlements.forWorkspace(tx, workspaceId);
            await this.entitlements.assertWritable(tx, account, ref);
            const col = await tx.collection.findUnique({ where: { id: collectionId }, select: { workspaceId: true, deletedAt: true } });
            if (!col || col.workspaceId !== workspaceId || col.deletedAt)
                throw new app_error_1.AppError('ROW_NOT_FOUND', 404);
            let next = null;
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
            if (same)
                return { revision: ws.currentRevision, editors: next, moved: false };
            const rev = ws.currentRevision + 1n;
            await tx.$executeRaw `
        UPDATE collections
        SET editors = ${next === null ? db_1.Prisma.sql `NULL` : db_1.Prisma.sql `${next}::uuid[]`},
            revision = ${rev}, updated_by = ${userId}::uuid, updated_at = now()
        WHERE id = ${collectionId}::uuid`;
            await (0, change_log_1.writeChangeEntries)(tx, workspaceId, userId, [
                { table: 'collection', rowId: collectionId, revision: rev, op: 'update', fields: ['editors'], before: { editors: before }, omitted: [], flipped: [] },
            ]);
            await tx.workspace.update({ where: { id: workspaceId }, data: { currentRevision: rev } });
            return { revision: rev, editors: next, moved: true };
        }, { timeout: exports.SYNC_PUSH_TX_TIMEOUT_MS });
        if (out.moved)
            this.streams.broadcastChange(workspaceId, out.revision);
        return { collectionId, editors: out.editors, newRevision: out.revision.toString() };
    }
    async upsertRow(tx, workspaceId, userId, table, rowId, data, newRevision, ctx) {
        switch (table) {
            case 'collection': {
                const existing = await tx.collection.findUnique({ where: { id: rowId } });
                if (existing && existing.workspaceId !== workspaceId) {
                    throw new app_error_1.AppError('WORKSPACE_NOT_FOUND', 403, 'Row belongs to another workspace.');
                }
                // F6-02: own chain (rename, edit, undelete) plus the new parent's chain
                // on create or move. `editors` is never part of `cols`: always kept.
                if (ctx.acl) {
                    const newParent = data.parentId ?? null;
                    const moved = !existing || existing.parentId !== newParent;
                    if (!(existing ? ctx.acl.canEdit(rowId) : true) || (moved && !ctx.acl.canEdit(newParent))) {
                        return this.refuseFolder(tx, ctx, 'collection', rowId, existing);
                    }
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
                // Absent fields keep the stored value (defaults for a new row).
                const cols = {
                    parentId: data.parentId ?? null,
                    name: data.name ?? existing?.name ?? 'Untitled',
                    description: data.description ?? existing?.description ?? '',
                    sortOrder: data.sortOrder ?? existing?.sortOrder ?? 0,
                    variables: (0, scrub_variables_1.scrubVariables)(data.variables ?? existing?.variables ?? []),
                    auth: data.auth ?? existing?.auth ?? { type: 'inherit' },
                    headers: data.headers ?? existing?.headers ?? [],
                    mocks: mocks ?? existing?.mocks ?? [],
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
                    throw new app_error_1.AppError('WORKSPACE_NOT_FOUND', 403);
                }
                // F6-02: the folder the request is in now and the one it moves to.
                if (ctx.acl &&
                    !(ctx.acl.canEdit(data.collectionId ?? null) && (!existing || ctx.acl.canEdit(existing.collectionId)))) {
                    return this.refuseFolder(tx, ctx, 'request', rowId, existing);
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
                const cols = {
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
                    throw new app_error_1.AppError('WORKSPACE_NOT_FOUND', 403);
                }
                const cols = {
                    name: data.name ?? existing?.name ?? 'Environment',
                    sortOrder: data.sortOrder ?? existing?.sortOrder ?? 0,
                    variables: (0, scrub_variables_1.scrubVariables)(data.variables ?? existing?.variables ?? []),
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
                const cols = desc.toData(parsed.data, existing);
                await model.upsert({
                    where: { id: rowId },
                    create: { id: rowId, workspaceId, ...cols, revision: newRevision, updatedBy: userId },
                    update: { ...cols, revision: newRevision, deletedAt: null, updatedBy: userId },
                });
                this.track(ctx, table, rowId, newRevision, existing, cols);
                break;
            }
        }
    }
    async deleteRow(tx, workspaceId, userId, table, rowId, newRevision, ctx) {
        // Soft delete; the change log records it (content stays restorable).
        switch (table) {
            case 'collection': {
                const existing = await tx.collection.findUnique({ where: { id: rowId } });
                if (!existing || existing.workspaceId !== workspaceId)
                    return;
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
                if (!existing || existing.workspaceId !== workspaceId)
                    return;
                if (ctx.acl && !ctx.acl.canEdit(existing.collectionId)) {
                    return this.refuseFolder(tx, ctx, 'request', rowId, existing);
                }
                if (!existing.deletedAt)
                    this.releaseRow(ctx, 'requestsPerWorkspace');
                this.trackDelete(ctx, 'request', rowId, newRevision, existing);
                await tx.apiRequest.update({
                    where: { id: rowId },
                    data: { deletedAt: new Date(), revision: newRevision, updatedBy: userId },
                });
                break;
            }
            case 'environment': {
                const existing = await tx.environment.findUnique({ where: { id: rowId } });
                if (!existing || existing.workspaceId !== workspaceId)
                    return;
                this.trackDelete(ctx, 'environment', rowId, newRevision, existing);
                await tx.environment.update({
                    where: { id: rowId },
                    data: { deletedAt: new Date(), revision: newRevision, updatedBy: userId },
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
                this.trackDelete(ctx, table, rowId, newRevision, existing);
                await model.update({
                    where: { id: rowId },
                    data: { deletedAt: new Date(), revision: newRevision, updatedBy: userId },
                });
                break;
            }
        }
    }
    /** F4-01: note the change-log entry of an upsert (nothing when no field changed). */
    track(ctx, table, rowId, revision, existing, written) {
        const e = (0, change_log_1.entryFor)(table, existing, written, {
            restore: ctx.restore,
        });
        if (e)
            ctx.entries.push({ ...e, rowId, revision });
    }
    trackDelete(ctx, table, rowId, revision, existing) {
        const e = (0, change_log_1.deleteEntryFor)(table, existing);
        if (e)
            ctx.entries.push({ ...e, rowId, revision });
    }
    collectionToChange(c, withMocks, editors) {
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