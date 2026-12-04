import { Injectable } from '@nestjs/common';
import { prisma, type Prisma } from '@volt/db';
import {
  NOTIFICATION_KEEP,
  NOTIFICATION_PAGE_SIZE,
  NOTIFICATION_RETENTION_DAYS,
  NOTIFICATION_UNREAD_CAP,
  type CommentTable,
  type MarkReadInput,
  type NotificationInvite,
  type NotificationItem,
  type NotificationPage,
} from '@volt/shared';

import { renderExcerpt } from '../collab/mentions';

type Tx = Prisma.TransactionClient;
const DAY_MS = 86_400_000;
const INVITES_MAX = 20;
const PRUNE_BATCH = 500;

/**
 * F5-02: in-app notifications. Stored rows exist only for mentions and
 * comment replies; invites are read live from team_invites. Retention is
 * bounded and has no timer: the newest 500 per recipient are kept on every
 * insert, and rows older than 90 days go (500 at a time) on every list read.
 */
@Injectable()
export class NotificationService {
  /** Keep only the newest NOTIFICATION_KEEP rows of each user. */
  private async trim(tx: Tx, userIds: string[]): Promise<void> {
    if (userIds.length === 0) return;
    await tx.$executeRaw`
      DELETE FROM notifications WHERE id IN (
        SELECT id FROM (
          SELECT id, row_number() OVER (PARTITION BY user_id ORDER BY id DESC) AS rn
          FROM notifications WHERE user_id = ANY(${userIds}::uuid[])
        ) t WHERE t.rn > ${NOTIFICATION_KEEP}
      )`;
  }

  /**
   * Rows for one new comment, inside its transaction. Only current members of
   * the team are notified (a mention wins over a reply). Returns the user ids
   * that got a row (for the SSE `notify`).
   */
  async createFor(
    tx: Tx,
    a: { workspaceId: string; teamId: string; commentId: string; actorId: string; mentioned: string[]; commenters: string[] },
  ): Promise<string[]> {
    const wanted = [...new Set([...a.mentioned, ...a.commenters])];
    if (wanted.length === 0) return [];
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
    if (data.length === 0) return [];
    await tx.notification.createMany({ data, skipDuplicates: true });
    const ids = data.map((d) => d.userId);
    await this.trim(tx, ids);
    return ids;
  }

  /** An edit added mentions: new mention rows, or an existing reply row upgraded. */
  async addMentions(
    tx: Tx,
    a: { workspaceId: string; commentId: string; actorId: string; userIds: string[] },
  ): Promise<void> {
    if (a.userIds.length === 0) return;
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
  private visible(userId: string): Prisma.NotificationWhereInput {
    return { userId, workspace: { deletedAt: null, ownerTeam: { members: { some: { userId } } } } };
  }

  async list(user: { id: string; email: string; emailVerified?: boolean }, before?: string): Promise<NotificationPage> {
    // Bounded retention prune: at most 500 expired rows of this user per read.
    await prisma.$executeRaw`
      DELETE FROM notifications WHERE id IN (
        SELECT id FROM notifications
        WHERE user_id = ${user.id}::uuid AND created_at < ${new Date(Date.now() - NOTIFICATION_RETENTION_DAYS * DAY_MS)}
        LIMIT ${PRUNE_BATCH}
      )`;

    const rows = await prisma.notification.findMany({
      where: { ...this.visible(user.id), ...(before ? { id: { lt: BigInt(before) } } : {}) },
      orderBy: { id: 'desc' },
      take: NOTIFICATION_PAGE_SIZE + 1,
      include: {
        workspace: { select: { id: true, name: true } },
        comment: { select: { body: true, table: true, rowId: true, mentions: true } },
      },
    });
    const page = rows.slice(0, NOTIFICATION_PAGE_SIZE);
    const userIds = new Set<string>();
    for (const n of page) {
      if (n.actorId) userIds.add(n.actorId);
      for (const m of n.comment?.mentions ?? []) userIds.add(m);
    }
    const names = new Map(
      userIds.size === 0
        ? []
        : (await prisma.user.findMany({ where: { id: { in: [...userIds] } }, select: { id: true, name: true } })).map(
            (u) => [u.id, u.name] as const,
          ),
    );
    const items: NotificationItem[] = page.map((n) => {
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
          kind: 'docs_offline' as const,
          actor: null,
          table: 'collection' as const,
          rowId: n.subjectId ?? n.workspaceId,
          commentId: null,
          excerpt: n.subjectTitle ?? '',
        };
      }
      return {
        ...base,
        kind: n.kind === 'mention' ? ('mention' as const) : ('comment' as const),
        actor: n.actorId && names.has(n.actorId) ? { id: n.actorId, name: names.get(n.actorId)! } : null,
        table: n.comment.table as CommentTable,
        rowId: n.comment.rowId,
        commentId: n.commentId,
        excerpt: renderExcerpt(n.comment.body, names),
      };
    });
    return {
      items,
      invites: before ? [] : await this.invites(user),
      nextBefore: rows.length > NOTIFICATION_PAGE_SIZE ? items[items.length - 1]!.id : null,
    };
  }

  /** Pending, unexpired invites for the caller's verified email. No rows are stored. */
  private async invites(user: { email: string; emailVerified?: boolean }): Promise<NotificationInvite[]> {
    if (!user.emailVerified) return [];
    const rows = await prisma.teamInvite.findMany({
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
  async unreadCount(userId: string): Promise<{ count: number }> {
    const rows = await prisma.notification.findMany({
      where: { ...this.visible(userId), readAt: null },
      select: { id: true },
      take: NOTIFICATION_UNREAD_CAP,
    });
    return { count: rows.length };
  }

  async markRead(userId: string, input: MarkReadInput): Promise<{ updated: number }> {
    const res = await prisma.notification.updateMany({
      where: {
        userId,
        readAt: null,
        ...('all' in input ? {} : { id: { in: input.ids.map((i) => BigInt(i)) } }),
      },
      data: { readAt: new Date() },
    });
    return { updated: res.count };
  }
}
