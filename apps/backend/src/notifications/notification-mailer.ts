import { Injectable, Logger } from '@nestjs/common';
import { prisma } from '@volt/db';

import { renderExcerpt } from '../collab/mentions';
import { FixedWindowLimiter } from '../common/rate-limit';
import { MailService } from '../mail/mail.service';

/** Mails one person may get per hour; in-app notifications are not capped by this. */
export const NOTIFICATION_MAILS_PER_HOUR = 20;

/**
 * Mail for mention and reply notifications. Runs after the comment is
 * committed and never delays or fails the request. A person gets a mail only
 * when their address is verified, their switch is on, the notification is
 * still unread, and they are under the hourly cap.
 */
@Injectable()
export class NotificationMailer {
  private readonly log = new Logger('NotificationMailer');
  readonly perUser = new FixedWindowLimiter({ max: NOTIFICATION_MAILS_PER_HOUR, windowMs: 60 * 60 * 1000 });

  constructor(private readonly mail: MailService) {}

  /** Fire and forget. */
  commentNotified(commentId: string, userIds: string[]): void {
    if (!this.mail.configured || userIds.length === 0) return;
    void this.send(commentId, userIds).catch(() => this.log.warn('notification mail failed'));
  }

  /** Sends the mails and returns how many went out (awaited by tests). */
  async send(commentId: string, userIds: string[]): Promise<number> {
    if (!this.mail.configured || userIds.length === 0) return 0;
    const rows = await prisma.notification.findMany({
      where: {
        commentId,
        userId: { in: userIds },
        readAt: null,
        user: { active: true, emailNotifications: true, emailVerifiedAt: { not: null } },
      },
      select: {
        kind: true,
        actorId: true,
        user: { select: { id: true, email: true } },
        workspace: { select: { id: true, name: true } },
        comment: { select: { body: true, table: true, rowId: true, mentions: true } },
      },
    });
    const first = rows[0];
    if (!first?.comment) return 0;
    const comment = first.comment;

    const nameIds = [...new Set([...(first.actorId ? [first.actorId] : []), ...comment.mentions])];
    const people = nameIds.length
      ? await prisma.user.findMany({ where: { id: { in: nameIds } }, select: { id: true, name: true } })
      : [];
    const names = new Map(people.map((p) => [p.id.toLowerCase(), p.name]));
    const actorName = (first.actorId && names.get(first.actorId.toLowerCase())) || 'Someone';
    const excerpt = renderExcerpt(comment.body, names);
    const type = comment.table === 'request' ? 'r' : comment.table === 'collection' ? 'f' : null;
    const item = type ? { workspaceId: first.workspace.id, type: type as 'r' | 'f', id: comment.rowId } : null;

    let sent = 0;
    for (const n of rows) {
      if (!this.perUser.hit(n.user.id).allowed) continue;
      try {
        await this.mail.sendNotification({
          to: n.user.email,
          kind: n.kind === 'mention' ? 'mention' : 'comment',
          actorName,
          workspaceName: n.workspace.name,
          excerpt,
          item,
        });
        sent++;
      } catch (e) {
        this.mail.logFailure('notification', e);
      }
    }
    return sent;
  }
}
