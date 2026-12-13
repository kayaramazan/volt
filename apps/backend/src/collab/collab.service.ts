import { Injectable, Optional } from '@nestjs/common';
import { prisma } from '@volt/db';
import {
  COMMENT_MAX_PER_ROW,
  COMMENT_PAGE_SIZE,
  type Comment,
  type CommentPage,
  type CommentTable,
  type CommentUser,
  type CreateCommentInput,
  type ListCommentsInput,
} from '@volt/shared';

import { AppError } from '../common/app.error';
import { FixedWindowLimiter } from '../common/rate-limit';
import { EntitlementService } from '../entitlements/entitlement.service';
import { SyncStreamService } from '../sync/sync-stream.service';
import { WorkspaceService } from '../workspace/workspace.service';
import { NotificationService } from '../notifications/notification.service';
import { NotificationMailer } from '../notifications/notification-mailer';
import { CollabGate } from './collab-gate';
import { extractMentionIds } from './mentions';

const CURSOR_RE = /^(\d{10,16})\.([0-9a-fA-F-]{36})$/;
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const EARLIER_COMMENTERS_MAX = 20;
const MEMBERS_MAX = 500;

type CommentRow = {
  id: string;
  authorId: string | null;
  body: string;
  mentions: string[];
  createdAt: Date;
  editedAt: Date | null;
};

/**
 * F5-01: comments on requests and collections. Comments never enter the sync
 * push or pull. Callers are authorized here (load first, then check the
 * comment's own workspace); no cache and no timer, the only state is two
 * bounded limiter maps.
 */
@Injectable()
export class CollabService {
  /** 20 per minute and 300 per hour per user, bounded by maxKeys. */
  readonly perMinute = new FixedWindowLimiter({ max: 20, windowMs: 60_000, maxKeys: 5_000 });
  readonly perHour = new FixedWindowLimiter({ max: 300, windowMs: 3_600_000, maxKeys: 5_000 });

  private readonly gate: CollabGate;

  constructor(
    workspaces: WorkspaceService,
    private readonly streams: SyncStreamService,
    private readonly notifications: NotificationService,
    @Optional() entitlements?: EntitlementService,
    /** Mail for mentions and replies; absent in tests that don't need it. */
    @Optional() private readonly mailer?: NotificationMailer,
  ) {
    this.gate = new CollabGate(workspaces, entitlements ?? new EntitlementService());
  }

  /** Both windows must allow; a refusal does not burn the other window. */
  private rateLimit(userId: string): void {
    if (this.perMinute.isLimited(userId) || this.perHour.isLimited(userId)) throw new AppError('RATE_LIMITED', 429);
    this.perMinute.hit(userId);
    this.perHour.hit(userId);
  }

  /** The target must be a live row of this workspace. */
  private async assertLiveRow(workspaceId: string, table: CommentTable, rowId: string): Promise<void> {
    const where = { id: rowId, workspaceId, deletedAt: null };
    const found =
      table === 'request'
        ? await prisma.apiRequest.findFirst({ where, select: { id: true } })
        : await prisma.collection.findFirst({ where, select: { id: true } });
    if (!found) throw new AppError('ROW_NOT_FOUND', 404);
  }

  private async users(ids: Iterable<string | null>): Promise<Map<string, CommentUser>> {
    const list = [...new Set([...ids].filter((x): x is string => !!x))];
    if (list.length === 0) return new Map();
    const rows = await prisma.user.findMany({ where: { id: { in: list } }, select: { id: true, name: true } });
    return new Map(rows.map((u) => [u.id, u]));
  }

  private toComment(row: CommentRow, users: Map<string, CommentUser>): Comment {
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
  private async resolveMentions(teamId: string, body: string): Promise<string[]> {
    const ids = extractMentionIds(body);
    if (ids.length === 0) return [];
    const members = await prisma.teamMember.findMany({
      where: { teamId, userId: { in: ids } },
      select: { userId: true },
    });
    const ok = new Set(members.map((m) => m.userId));
    return ids.filter((id) => ok.has(id));
  }

  async list(userId: string, q: ListCommentsInput): Promise<CommentPage> {
    await this.gate.read(userId, q.workspaceId);
    await this.assertLiveRow(q.workspaceId, q.table, q.rowId);
    let cursor: { at: Date; id: string } | null = null;
    if (q.before) {
      const m = CURSOR_RE.exec(q.before);
      if (!m) throw new AppError('VALIDATION_ERROR', 422);
      const at = new Date(Number(m[1]));
      if (Number.isNaN(at.getTime()) || !UUID_RE.test(m[2]!)) throw new AppError('VALIDATION_ERROR', 422);
      cursor = { at, id: m[2]!.toLowerCase() };
    }
    const rows = await prisma.comment.findMany({
      where: {
        workspaceId: q.workspaceId,
        table: q.table,
        rowId: q.rowId,
        ...(cursor
          ? { OR: [{ createdAt: { lt: cursor.at } }, { createdAt: cursor.at, id: { lt: cursor.id } }] }
          : {}),
      },
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      take: COMMENT_PAGE_SIZE + 1,
    });
    const page = rows.slice(0, COMMENT_PAGE_SIZE);
    const users = await this.users(page.flatMap((c) => [c.authorId, ...c.mentions]));
    const last = page[page.length - 1];
    return {
      comments: page.map((c) => this.toComment(c, users)),
      nextBefore: rows.length > COMMENT_PAGE_SIZE && last ? `${last.createdAt.getTime()}.${last.id}` : null,
    };
  }

  async members(userId: string, workspaceId: string): Promise<CommentUser[]> {
    const { workspace } = await this.gate.read(userId, workspaceId);
    const rows = await prisma.teamMember.findMany({
      where: { teamId: workspace.ownerTeamId },
      select: { user: { select: { id: true, name: true } } },
      orderBy: { joinedAt: 'asc' },
      take: MEMBERS_MAX,
    });
    return rows.map((r) => r.user);
  }

  async create(userId: string, input: CreateCommentInput): Promise<Comment> {
    const { workspace } = await this.gate.write(userId, input.workspaceId);
    await this.assertLiveRow(input.workspaceId, input.table, input.rowId);
    this.rateLimit(userId);
    const where = { workspaceId: input.workspaceId, table: input.table, rowId: input.rowId };
    if ((await prisma.comment.count({ where })) >= COMMENT_MAX_PER_ROW) {
      throw new AppError('COMMENT_LIMIT', 422);
    }
    const mentions = await this.resolveMentions(workspace.ownerTeamId, input.body);

    const { row, recipients } = await prisma.$transaction(async (tx) => {
      // Serialise posts on one row so the per-row cap holds under concurrency;
      // the count above is only a cheap early exit.
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`comments:${input.workspaceId}:${input.table}:${input.rowId}`}::text))`;
      if ((await tx.comment.count({ where })) >= COMMENT_MAX_PER_ROW) {
        throw new AppError('COMMENT_LIMIT', 422);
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
        .map((e) => e.authorId!)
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
    this.mailer?.commentNotified(row.id, recipients);
    const users = await this.users([row.authorId, ...row.mentions]);
    return this.toComment(row, users);
  }

  /** Load first, authorize against the comment's own workspace (unknown id and no access both 404). */
  private async load(commentId: string) {
    const c = await prisma.comment.findUnique({ where: { id: commentId } });
    if (!c) throw new AppError('COMMENT_NOT_FOUND', 404);
    return c;
  }

  /** Write access to the comment's workspace; no access at all answers like an unknown comment. */
  private async authorize(userId: string, workspaceId: string, opts: { plan?: boolean } = {}) {
    try {
      // Deleting is never blocked by plan: read access only (no 402/403 plan gate).
      return opts.plan === false ? await this.gate.read(userId, workspaceId) : await this.gate.write(userId, workspaceId);
    } catch (e) {
      if (e instanceof AppError && e.code === 'WORKSPACE_NOT_FOUND') throw new AppError('COMMENT_NOT_FOUND', 404);
      throw e;
    }
  }

  async edit(userId: string, commentId: string, body: string): Promise<Comment> {
    const c = await this.load(commentId);
    const { workspace } = await this.authorize(userId, c.workspaceId);
    if (c.authorId !== userId) throw new AppError('COMMENT_FORBIDDEN', 403, 'Only the author can edit a comment.');
    this.rateLimit(userId);
    const mentions = await this.resolveMentions(workspace.ownerTeamId, body);
    const added = mentions.filter((id) => !c.mentions.includes(id) && id !== userId);

    const row = await prisma.$transaction(async (tx) => {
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

    this.streams.broadcastComments(c.workspaceId, c.table as CommentTable, c.rowId);
    this.streams.notifyUsers(added);
    this.mailer?.commentNotified(c.id, added);
    const users = await this.users([row.authorId, ...row.mentions]);
    return this.toComment(row, users);
  }

  async remove(userId: string, commentId: string): Promise<void> {
    const c = await this.load(commentId);
    const { role } = await this.authorize(userId, c.workspaceId, { plan: false });
    if (c.authorId !== userId && role !== 'OWNER') {
      throw new AppError('COMMENT_FORBIDDEN', 403, 'Only the author or a workspace owner can delete a comment.');
    }
    await prisma.comment.deleteMany({ where: { id: c.id } });
    this.streams.broadcastComments(c.workspaceId, c.table as CommentTable, c.rowId);
  }
}
