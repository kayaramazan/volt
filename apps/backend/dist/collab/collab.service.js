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
exports.CollabService = void 0;
const common_1 = require("@nestjs/common");
const db_1 = require("@volt/db");
const shared_1 = require("@volt/shared");
const app_error_1 = require("../common/app.error");
const rate_limit_1 = require("../common/rate-limit");
const entitlement_service_1 = require("../entitlements/entitlement.service");
const sync_stream_service_1 = require("../sync/sync-stream.service");
const workspace_service_1 = require("../workspace/workspace.service");
const notification_service_1 = require("../notifications/notification.service");
const collab_gate_1 = require("./collab-gate");
const mentions_1 = require("./mentions");
const CURSOR_RE = /^(\d{10,16})\.([0-9a-fA-F-]{36})$/;
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const EARLIER_COMMENTERS_MAX = 20;
const MEMBERS_MAX = 500;
/**
 * F5-01: comments on requests and collections. Comments never enter the sync
 * push or pull. Callers are authorized here (load first, then check the
 * comment's own workspace); no cache and no timer, the only state is two
 * bounded limiter maps.
 */
let CollabService = class CollabService {
    streams;
    notifications;
    /** 20 per minute and 300 per hour per user, bounded by maxKeys. */
    perMinute = new rate_limit_1.FixedWindowLimiter({ max: 20, windowMs: 60_000, maxKeys: 5_000 });
    perHour = new rate_limit_1.FixedWindowLimiter({ max: 300, windowMs: 3_600_000, maxKeys: 5_000 });
    gate;
    constructor(workspaces, streams, notifications, entitlements) {
        this.streams = streams;
        this.notifications = notifications;
        this.gate = new collab_gate_1.CollabGate(workspaces, entitlements ?? new entitlement_service_1.EntitlementService());
    }
    /** Both windows must allow; a refusal does not burn the other window. */
    rateLimit(userId) {
        if (this.perMinute.isLimited(userId) || this.perHour.isLimited(userId))
            throw new app_error_1.AppError('RATE_LIMITED', 429);
        this.perMinute.hit(userId);
        this.perHour.hit(userId);
    }
    /** The target must be a live row of this workspace. */
    async assertLiveRow(workspaceId, table, rowId) {
        const where = { id: rowId, workspaceId, deletedAt: null };
        const found = table === 'request'
            ? await db_1.prisma.apiRequest.findFirst({ where, select: { id: true } })
            : await db_1.prisma.collection.findFirst({ where, select: { id: true } });
        if (!found)
            throw new app_error_1.AppError('ROW_NOT_FOUND', 404);
    }
    async users(ids) {
        const list = [...new Set([...ids].filter((x) => !!x))];
        if (list.length === 0)
            return new Map();
        const rows = await db_1.prisma.user.findMany({ where: { id: { in: list } }, select: { id: true, name: true } });
        return new Map(rows.map((u) => [u.id, u]));
    }
    toComment(row, users) {
        return {
            id: row.id,
            author: row.authorId ? users.get(row.authorId) ?? null : null,
            body: row.body,
            mentions: row.mentions.flatMap((id) => {
                const u = users.get(id);
                return u ? [u] : [];
            }),
            createdAt: row.createdAt.toISOString(),
            editedAt: row.editedAt ? row.editedAt.toISOString() : null,
        };
    }
    /** Mentioned ids that are current members of the workspace's team. */
    async resolveMentions(teamId, body) {
        const ids = (0, mentions_1.extractMentionIds)(body);
        if (ids.length === 0)
            return [];
        const members = await db_1.prisma.teamMember.findMany({
            where: { teamId, userId: { in: ids } },
            select: { userId: true },
        });
        const ok = new Set(members.map((m) => m.userId));
        return ids.filter((id) => ok.has(id));
    }
    async list(userId, q) {
        await this.gate.read(userId, q.workspaceId);
        await this.assertLiveRow(q.workspaceId, q.table, q.rowId);
        let cursor = null;
        if (q.before) {
            const m = CURSOR_RE.exec(q.before);
            if (!m)
                throw new app_error_1.AppError('VALIDATION_ERROR', 422);
            const at = new Date(Number(m[1]));
            if (Number.isNaN(at.getTime()) || !UUID_RE.test(m[2]))
                throw new app_error_1.AppError('VALIDATION_ERROR', 422);
            cursor = { at, id: m[2].toLowerCase() };
        }
        const rows = await db_1.prisma.comment.findMany({
            where: {
                workspaceId: q.workspaceId,
                table: q.table,
                rowId: q.rowId,
                ...(cursor
                    ? { OR: [{ createdAt: { lt: cursor.at } }, { createdAt: cursor.at, id: { lt: cursor.id } }] }
                    : {}),
            },
            orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
            take: shared_1.COMMENT_PAGE_SIZE + 1,
        });
        const page = rows.slice(0, shared_1.COMMENT_PAGE_SIZE);
        const users = await this.users(page.flatMap((c) => [c.authorId, ...c.mentions]));
        const last = page[page.length - 1];
        return {
            comments: page.map((c) => this.toComment(c, users)),
            nextBefore: rows.length > shared_1.COMMENT_PAGE_SIZE && last ? `${last.createdAt.getTime()}.${last.id}` : null,
        };
    }
    async members(userId, workspaceId) {
        const { workspace } = await this.gate.read(userId, workspaceId);
        const rows = await db_1.prisma.teamMember.findMany({
            where: { teamId: workspace.ownerTeamId },
            select: { user: { select: { id: true, name: true } } },
            orderBy: { joinedAt: 'asc' },
            take: MEMBERS_MAX,
        });
        return rows.map((r) => r.user);
    }
    async create(userId, input) {
        const { workspace } = await this.gate.write(userId, input.workspaceId);
        await this.assertLiveRow(input.workspaceId, input.table, input.rowId);
        this.rateLimit(userId);
        const where = { workspaceId: input.workspaceId, table: input.table, rowId: input.rowId };
        if ((await db_1.prisma.comment.count({ where })) >= shared_1.COMMENT_MAX_PER_ROW) {
            throw new app_error_1.AppError('COMMENT_LIMIT', 422);
        }
        const mentions = await this.resolveMentions(workspace.ownerTeamId, input.body);
        const { row, recipients } = await db_1.prisma.$transaction(async (tx) => {
            // Serialise posts on one row so the per-row cap holds under concurrency;
            // the count above is only a cheap early exit.
            await tx.$executeRaw `SELECT pg_advisory_xact_lock(hashtext(${`comments:${input.workspaceId}:${input.table}:${input.rowId}`}::text))`;
            if ((await tx.comment.count({ where })) >= shared_1.COMMENT_MAX_PER_ROW) {
                throw new app_error_1.AppError('COMMENT_LIMIT', 422);
            }
            // Earlier commenters on this row (distinct, most recent first), taken
            // before the new row exists so the author never appears.
            const earlier = await tx.comment.groupBy({
                by: ['authorId'],
                where: { ...where, authorId: { not: null } },
                _max: { createdAt: true },
                orderBy: { _max: { createdAt: 'desc' } },
                take: EARLIER_COMMENTERS_MAX + 1,
            });
            const created = await tx.comment.create({ data: { ...where, authorId: userId, body: input.body, mentions } });
            const mentioned = mentions.filter((id) => id !== userId);
            const commenters = earlier
                .map((e) => e.authorId)
                .filter((id) => id !== userId && !mentions.includes(id))
                .slice(0, EARLIER_COMMENTERS_MAX);
            const recipients = await this.notifications.createFor(tx, {
                workspaceId: input.workspaceId,
                teamId: workspace.ownerTeamId,
                commentId: created.id,
                actorId: userId,
                mentioned,
                commenters,
            });
            return { row: created, recipients };
        });
        this.streams.broadcastComments(input.workspaceId, input.table, input.rowId);
        this.streams.notifyUsers(recipients);
        const users = await this.users([row.authorId, ...row.mentions]);
        return this.toComment(row, users);
    }
    /** Load first, authorize against the comment's own workspace (unknown id and no access both 404). */
    async load(commentId) {
        const c = await db_1.prisma.comment.findUnique({ where: { id: commentId } });
        if (!c)
            throw new app_error_1.AppError('COMMENT_NOT_FOUND', 404);
        return c;
    }
    /** Write access to the comment's workspace; no access at all answers like an unknown comment. */
    async authorize(userId, workspaceId, opts = {}) {
        try {
            // Deleting is never blocked by plan: read access only (no 402/403 plan gate).
            return opts.plan === false ? await this.gate.read(userId, workspaceId) : await this.gate.write(userId, workspaceId);
        }
        catch (e) {
            if (e instanceof app_error_1.AppError && e.code === 'WORKSPACE_NOT_FOUND')
                throw new app_error_1.AppError('COMMENT_NOT_FOUND', 404);
            throw e;
        }
    }
    async edit(userId, commentId, body) {
        const c = await this.load(commentId);
        const { workspace } = await this.authorize(userId, c.workspaceId);
        if (c.authorId !== userId)
            throw new app_error_1.AppError('COMMENT_FORBIDDEN', 403, 'Only the author can edit a comment.');
        this.rateLimit(userId);
        const mentions = await this.resolveMentions(workspace.ownerTeamId, body);
        const added = mentions.filter((id) => !c.mentions.includes(id) && id !== userId);
        const row = await db_1.prisma.$transaction(async (tx) => {
            const updated = await tx.comment.update({
                where: { id: c.id },
                data: { body, mentions, editedAt: new Date() },
            });
            await this.notifications.addMentions(tx, {
                workspaceId: c.workspaceId,
                commentId: c.id,
                actorId: userId,
                userIds: added,
            });
            return updated;
        });
        this.streams.broadcastComments(c.workspaceId, c.table, c.rowId);
        this.streams.notifyUsers(added);
        const users = await this.users([row.authorId, ...row.mentions]);
        return this.toComment(row, users);
    }
    async remove(userId, commentId) {
        const c = await this.load(commentId);
        const { role } = await this.authorize(userId, c.workspaceId, { plan: false });
        if (c.authorId !== userId && role !== 'OWNER') {
            throw new app_error_1.AppError('COMMENT_FORBIDDEN', 403, 'Only the author or a workspace owner can delete a comment.');
        }
        await db_1.prisma.comment.deleteMany({ where: { id: c.id } });
        this.streams.broadcastComments(c.workspaceId, c.table, c.rowId);
    }
};
exports.CollabService = CollabService;
exports.CollabService = CollabService = __decorate([
    (0, common_1.Injectable)(),
    __param(3, (0, common_1.Optional)()),
    __metadata("design:paramtypes", [workspace_service_1.WorkspaceService,
        sync_stream_service_1.SyncStreamService,
        notification_service_1.NotificationService,
        entitlement_service_1.EntitlementService])
], CollabService);
//# sourceMappingURL=collab.service.js.map