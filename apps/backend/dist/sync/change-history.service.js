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
exports.ChangeHistoryService = void 0;
const common_1 = require("@nestjs/common");
const db_1 = require("@volt/db");
const shared_1 = require("@volt/shared");
const app_error_1 = require("../common/app.error");
const entitlement_service_1 = require("../entitlements/entitlement.service");
const change_log_1 = require("./change-log");
const sync_service_1 = require("./sync.service");
/** Current row of a history table (full row; `select` keeps list reads small). */
function rowDelegate(db, table) {
    const d = {
        collection: db.collection,
        request: db.apiRequest,
        environment: db.environment,
        globals: db.workspaceGlobals,
        chain_board: db.chainBoard,
    }[table];
    return d;
}
const entrySelect = { revision: true, op: true, fields: true, omitted: true, actorId: true, at: true };
/**
 * F4-02/F4-03: change history reads and restore. Callers authorize first
 * (VIEWER to read, EDITOR to restore). Retention comes from EntitlementService
 * at query time; each read also runs one bounded prune. No cache, no timer.
 */
let ChangeHistoryService = class ChangeHistoryService {
    sync;
    entitlements;
    constructor(sync, entitlements) {
        this.sync = sync;
        this.entitlements = entitlements ?? new entitlement_service_1.EntitlementService();
    }
    /** Retention of the workspace's account, with a bounded prune of what fell out. */
    async window(workspaceId) {
        const { account } = await this.entitlements.forWorkspace(db_1.prisma, workspaceId);
        const days = this.entitlements.changeHistoryDays(account);
        const cutoff = (0, change_log_1.retentionCutoff)(days);
        await (0, change_log_1.pruneChangeLog)(db_1.prisma, workspaceId, cutoff);
        return { account, days, cutoff };
    }
    async currentRow(workspaceId, table, rowId, select) {
        const row = await rowDelegate(db_1.prisma, table).findUnique({
            where: { id: rowId },
            ...(select ? { select: { ...select, workspaceId: true } } : {}),
        });
        return row && row.workspaceId === workspaceId ? row : null;
    }
    toEntry(e, actors) {
        return {
            revision: e.revision.toString(),
            op: e.op,
            fields: e.fields,
            omitted: e.omitted,
            actor: e.actorId ? actors.get(e.actorId) ?? null : null,
            at: e.at.toISOString(),
        };
    }
    /** One page (50, newest first, cursor = revision). No field values. */
    async list(workspaceId, table, rowId, cursor) {
        const { account, days, cutoff } = await this.window(workspaceId);
        const [row, rows] = await Promise.all([
            this.currentRow(workspaceId, table, rowId, { updatedBy: true, updatedAt: true }),
            db_1.prisma.changeLog.findMany({
                where: {
                    workspaceId,
                    rowId,
                    table,
                    at: { gte: cutoff },
                    ...(cursor ? { revision: { lt: BigInt(cursor) } } : {}),
                },
                orderBy: { revision: 'desc' },
                take: shared_1.HISTORY_PAGE_SIZE + 1,
                select: entrySelect,
            }),
        ]);
        const page = rows.slice(0, shared_1.HISTORY_PAGE_SIZE);
        const lastBy = row?.updatedBy ?? null;
        const actors = await this.sync.actors([lastBy, ...page.map((e) => e.actorId)]);
        return {
            lastEditedBy: lastBy ? actors.get(lastBy) : null,
            lastEditedAt: row?.updatedAt instanceof Date ? row.updatedAt.toISOString() : null,
            retentionDays: days,
            plan: account.eff.plan,
            accountKind: account.kind,
            entries: page.map((e) => this.toEntry(e, actors)),
            nextCursor: rows.length > shared_1.HISTORY_PAGE_SIZE ? page[page.length - 1].revision.toString() : null,
        };
    }
    /**
     * Values of `fields` right after revision `asOf`: for each field, the
     * `before` of the first later entry that changed it, else the current row.
     * One indexed query. `unavailable`: the needed value is not stored.
     */
    async valuesAt(workspaceId, table, rowId, asOf, fields, current) {
        const later = fields.length
            ? await db_1.prisma.$queryRaw `
          SELECT DISTINCT ON (f) f AS field, coalesce(jsonb_exists(before, f), false) AS has, before -> f AS value
          FROM change_log, unnest(fields) AS f
          WHERE workspace_id = ${workspaceId}::uuid AND row_id = ${rowId}::uuid AND "table" = ${table}
            AND revision > ${asOf} AND f = ANY(${[...fields]}::text[])
          ORDER BY f, revision ASC`
            : [];
        const byField = new Map(later.map((l) => [l.field, l]));
        const values = {};
        const unavailable = [];
        for (const f of fields) {
            const l = byField.get(f);
            if (!l)
                values[f] = current[f] ?? null;
            else if (l.has)
                values[f] = l.value ?? null;
            else
                unavailable.push(f);
        }
        return { values, unavailable };
    }
    /** Before/after values of one entry (its fields; all content for create/delete). */
    async entry(workspaceId, table, rowId, revision, full = false) {
        const { cutoff } = await this.window(workspaceId);
        const e = await db_1.prisma.changeLog.findFirst({
            where: { workspaceId, rowId, table, revision: BigInt(revision), at: { gte: cutoff } },
        });
        const current = e ? await this.currentRow(workspaceId, table, rowId) : null;
        if (!e || !current)
            throw new app_error_1.AppError('HISTORY_NOT_FOUND', 404);
        const content = change_log_1.CONTENT_FIELDS[table];
        const op = e.op;
        const stored = (e.before ?? null);
        let before = null;
        let after = null;
        const unavailable = new Set(e.omitted);
        if (op === 'delete') {
            // A delete leaves the content as it was: "before" = the state at that revision.
            const at = await this.valuesAt(workspaceId, table, rowId, e.revision, content, current);
            before = at.values;
            at.unavailable.forEach((f) => unavailable.add(f));
        }
        else {
            const fields = op === 'create' && stored === null ? content : e.fields;
            const at = await this.valuesAt(workspaceId, table, rowId, e.revision, fields, current);
            after = at.values;
            at.unavailable.forEach((f) => unavailable.add(f));
            if (stored !== null) {
                before = {};
                for (const f of e.fields)
                    if (f in stored)
                        before[f] = stored[f];
            }
        }
        const truncated = [];
        if (!full) {
            for (const [side, obj] of [['before', before], ['after', after]]) {
                if (!obj)
                    continue;
                for (const [k, v] of Object.entries(obj)) {
                    const text = JSON.stringify(v ?? null);
                    if (Buffer.byteLength(text, 'utf8') <= shared_1.HISTORY_FIELD_PREVIEW_BYTES)
                        continue;
                    obj[k] = Buffer.from(text, 'utf8').subarray(0, shared_1.HISTORY_FIELD_PREVIEW_BYTES).toString('utf8');
                    truncated.push(`${side}.${k}`);
                }
            }
        }
        const actors = await this.sync.actors([e.actorId]);
        return { entry: this.toEntry(e, actors), before, after, truncated, unavailable: [...unavailable] };
    }
    /**
     * F4-03: restore the row's content as of `asOf` (folder and position stay
     * as they are; a deleted row comes back). Writes an `op=restore` entry.
     */
    async restore(userId, workspaceId, table, rowId, asOf, expectedRevision) {
        // F4 review M1: the base revision is captured before the row is read and
        // rebuilt, so a push that lands in between makes the restore's own push
        // answer 409 REVISION_CONFLICT instead of overwriting that edit with stale
        // values (and makes the expectedRevision check atomic with the write).
        const { currentRevision: baseRevision } = await db_1.prisma.workspace.findUniqueOrThrow({
            where: { id: workspaceId },
            select: { currentRevision: true },
        });
        const { cutoff } = await this.window(workspaceId);
        const current = await this.currentRow(workspaceId, table, rowId);
        if (!current)
            throw new app_error_1.AppError('HISTORY_NOT_FOUND', 404);
        if (expectedRevision !== undefined && current.revision.toString() !== expectedRevision) {
            throw new app_error_1.AppError('HISTORY_STALE', 409, undefined, { revision: current.revision.toString() });
        }
        // The window must reach back to asOf: the oldest kept entry may be undone
        // (asOf = its revision - 1), nothing older; a fresh create cannot be undone.
        const at = BigInt(asOf);
        const oldest = await db_1.prisma.changeLog.findFirst({
            where: { workspaceId, rowId, table, at: { gte: cutoff } },
            orderBy: { revision: 'asc' },
            select: { revision: true, op: true, before: true },
        });
        const freshCreate = oldest?.op === 'create' && oldest.before === null;
        if (!oldest || at < oldest.revision - 1n || (freshCreate && at < oldest.revision)) {
            throw new app_error_1.AppError('HISTORY_UNAVAILABLE', 422);
        }
        const position = new Set(change_log_1.POSITION_FIELDS[table]);
        const fields = change_log_1.CONTENT_FIELDS[table].filter((f) => !position.has(f));
        const { values, unavailable } = await this.valuesAt(workspaceId, table, rowId, at, fields, current);
        if (unavailable.length) {
            throw new app_error_1.AppError('HISTORY_UNAVAILABLE', 422, undefined, { fields: unavailable });
        }
        const data = { ...values };
        // Never un-secret a variable: a key secret now stays secret (value local).
        if ('variables' in data)
            data.variables = (0, change_log_1.keepSecrets)(data.variables, current.variables);
        for (const f of position)
            data[f] = current[f] ?? null;
        return this.sync.restoreRow(userId, workspaceId, table, rowId, data, baseRevision.toString());
    }
};
exports.ChangeHistoryService = ChangeHistoryService;
exports.ChangeHistoryService = ChangeHistoryService = __decorate([
    (0, common_1.Injectable)(),
    __param(1, (0, common_1.Optional)()),
    __metadata("design:paramtypes", [sync_service_1.SyncService,
        entitlement_service_1.EntitlementService])
], ChangeHistoryService);
//# sourceMappingURL=change-history.service.js.map