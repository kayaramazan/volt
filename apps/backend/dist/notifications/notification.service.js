"use strict";
var __decorate = (this && this.__decorate) || function (decorators, target, key, desc) {
    var c = arguments.length, r = c < 3 ? target : desc === null ? desc = Object.getOwnPropertyDescriptor(target, key) : desc, d;
    if (typeof Reflect === "object" && typeof Reflect.decorate === "function") r = Reflect.decorate(decorators, target, key, desc);
    else for (var i = decorators.length - 1; i >= 0; i--) if (d = decorators[i]) r = (c < 3 ? d(r) : c > 3 ? d(target, key, r) : d(target, key)) || r;
    return c > 3 && r && Object.defineProperty(target, key, r), r;
};
Object.defineProperty(exports, "__esModule", { value: true });
exports.NotificationService = void 0;
const common_1 = require("@nestjs/common");
const db_1 = require("@volt/db");
const shared_1 = require("@volt/shared");
const mentions_1 = require("../collab/mentions");
const DAY_MS = 86_400_000;
const INVITES_MAX = 20;
const PRUNE_BATCH = 500;
/**
 * F5-02: in-app notifications. Stored rows exist only for mentions and
 * comment replies; invites are read live from team_invites. Retention is
 * bounded and has no timer: the newest 500 per recipient are kept on every
 * insert, and rows older than 90 days go (500 at a time) on every list read.
 */
let NotificationService = class NotificationService {
    /** Keep only the newest NOTIFICATION_KEEP rows of each user. */
    async trim(tx, userIds) {
        if (userIds.length === 0)
            return;
        await tx.$executeRaw `
      DELETE FROM notifications WHERE id IN (
        SELECT id FROM (
          SELECT id, row_number() OVER (PARTITION BY user_id ORDER BY id DESC) AS rn
          FROM notifications WHERE user_id = ANY(${userIds}::uuid[])
        ) t WHERE t.rn > ${shared_1.NOTIFICATION_KEEP}
      )`;
    }
    /**
     * Rows for one new comment, inside its transaction. Only current members of
     * the team are notified (a mention wins over a reply). Returns the user ids
     * that got a row (for the SSE `notify`).
     */
    async createFor(tx, a) {
        const wanted = [...new Set([...a.mentioned, ...a.commenters])];
        if (wanted.length === 0)
            return [];
        const members = await tx.teamMember.findMany({
            where: { teamId: a.teamId, userId: { in: wanted } },
            select: { userId: true },
        });
        const ok = new Set(members.map((m) => m.userId));
        const mention = a.mentioned.filter((id) => ok.has(id));
        const reply = a.commenters.filter((id) => ok.has(id) && !mention.includes(id));
        const data = [
            ...mention.map((userId) => ({ userId, kind: 'mention' })),
            ...reply.map((userId) => ({ userId, kind: 'comment' })),
        ].map((r) => ({ ...r, workspaceId: a.workspaceId, commentId: a.commentId, actorId: a.actorId }));
        if (data.length === 0)
            return [];
        await tx.notification.createMany({ data, skipDuplicates: true });
        const ids = data.map((d) => d.userId);
        await this.trim(tx, ids);
        return ids;
    }
    /** An edit added mentions: new mention rows, or an existing reply row upgraded. */
    async addMentions(tx, a) {
        if (a.userIds.length === 0)
            return;
        await tx.notification.createMany({
            data: a.userIds.map((userId) => ({
                userId,
                kind: 'mention',
                workspaceId: a.workspaceId,
                commentId: a.commentId,
                actorId: a.actorId,
            })),
            skipDuplicates: true,
        });
        await tx.notification.updateMany({
            where: { commentId: a.commentId, userId: { in: a.userIds }, kind: 'comment' },
            data: { kind: 'mention' },
        });
        await this.trim(tx, a.userIds);
    }
    /** Only workspaces the user is still a member of (no excerpt leak after removal). */
    visible(userId) {
        return { userId, workspace: { deletedAt: null, ownerTeam: { members: { some: { userId } } } } };
    }
    async list(user, before) {
        // Bounded retention prune: at most 500 expired rows of this user per read.
        await db_1.prisma.$executeRaw `
      DELETE FROM notifications WHERE id IN (
        SELECT id FROM notifications
        WHERE user_id = ${user.id}::uuid AND created_at < ${new Date(Date.now() - shared_1.NOTIFICATION_RETENTION_DAYS * DAY_MS)}
        LIMIT ${PRUNE_BATCH}
      )`;
        const rows = await db_1.prisma.notification.findMany({
            where: { ...this.visible(user.id), ...(before ? { id: { lt: BigInt(before) } } : {}) },
            orderBy: { id: 'desc' },
            take: shared_1.NOTIFICATION_PAGE_SIZE + 1,
            include: {
                workspace: { select: { id: true, name: true } },
                comment: { select: { body: true, table: true, rowId: true, mentions: true } },
            },
        });
        const page = rows.slice(0, shared_1.NOTIFICATION_PAGE_SIZE);
        const userIds = new Set();
        for (const n of page) {
            if (n.actorId)
                userIds.add(n.actorId);
            for (const m of n.comment?.mentions ?? [])
                userIds.add(m);
        }
        const names = new Map(userIds.size === 0
            ? []
            : (await db_1.prisma.user.findMany({ where: { id: { in: [...userIds] } }, select: { id: true, name: true } })).map((u) => [u.id, u.name]));
        const items = page.map((n) => {
            const base = {
                id: n.id.toString(),
                workspace: n.workspace,
                createdAt: n.createdAt.toISOString(),
                readAt: n.readAt ? n.readAt.toISOString() : null,
            };
            if (!n.comment) {
                // F6b-00 docs_offline: no comment, no actor.
                return {
                    ...base,
                    kind: 'docs_offline',
                    actor: null,
                    table: 'collection',
                    rowId: n.subjectId ?? n.workspaceId,
                    commentId: null,
                    excerpt: n.subjectTitle ?? '',
                };
            }
            return {
                ...base,
                kind: n.kind === 'mention' ? 'mention' : 'comment',
                actor: n.actorId && names.has(n.actorId) ? { id: n.actorId, name: names.get(n.actorId) } : null,
                table: n.comment.table,
                rowId: n.comment.rowId,
                commentId: n.commentId,
                excerpt: (0, mentions_1.renderExcerpt)(n.comment.body, names),
            };
        });
        return {
            items,
            invites: before ? [] : await this.invites(user),
            nextBefore: rows.length > shared_1.NOTIFICATION_PAGE_SIZE ? items[items.length - 1].id : null,
        };
    }
    /** Pending, unexpired invites for the caller's verified email. No rows are stored. */
    async invites(user) {
        if (!user.emailVerified)
            return [];
        const rows = await db_1.prisma.teamInvite.findMany({
            where: {
                email: { equals: user.email, mode: 'insensitive' },
                acceptedAt: null,
                expiresAt: { gt: new Date() },
                teamId: { not: null },
            },
            orderBy: { createdAt: 'desc' },
            take: INVITES_MAX,
            select: {
                id: true,
                role: true,
                code: true,
                expiresAt: true,
                team: { select: { name: true } },
                creator: { select: { name: true } },
            },
        });
        return rows.map((r) => ({
            id: r.id,
            teamName: r.team?.name ?? '',
            inviterName: r.creator?.name ?? null,
            role: r.role,
            expiresAt: r.expiresAt.toISOString(),
            code: r.code,
        }));
    }
    /** Unread rows, capped at 100 (a bounded read, not a full count). */
    async unreadCount(userId) {
        const rows = await db_1.prisma.notification.findMany({
            where: { ...this.visible(userId), readAt: null },
            select: { id: true },
            take: shared_1.NOTIFICATION_UNREAD_CAP,
        });
        return { count: rows.length };
    }
    async markRead(userId, input) {
        const res = await db_1.prisma.notification.updateMany({
            where: {
                userId,
                readAt: null,
                ...('all' in input ? {} : { id: { in: input.ids.map((i) => BigInt(i)) } }),
            },
            data: { readAt: new Date() },
        });
        return { updated: res.count };
    }
};
exports.NotificationService = NotificationService;
exports.NotificationService = NotificationService = __decorate([
    (0, common_1.Injectable)()
], NotificationService);
//# sourceMappingURL=notification.service.js.map