// Email phase: password-changed notices, mention / reply mails and their
// rules (switch, verified address, unread, hourly cap). DB-backed (pnpm test:db).
import { describe, it, expect, beforeEach, afterAll } from 'vitest';
import { prisma, TeamRole, PlanTier, SubscriptionStatus } from '@volt/db';
import argon2 from 'argon2';
import { randomUUID } from 'node:crypto';
import type { Comment } from '@volt/shared';

import { AuthService } from '../src/auth/auth.service';
import { CollabController } from '../src/collab/collab.controller';
import { CollabService } from '../src/collab/collab.service';
import { AccountNotifier } from '../src/company/account-notifier';
import { MailService, smtpHostOf } from '../src/mail/mail.service';
import { notificationMail, passwordChangedMail } from '../src/mail/mail.templates';
import type { MailMessage, MailTransport } from '../src/mail/mail.transport';
import { NotificationMailer, NOTIFICATION_MAILS_PER_HOUR } from '../src/notifications/notification-mailer';
import { NotificationService } from '../src/notifications/notification.service';
import { SyncStreamService } from '../src/sync/sync-stream.service';
import { TeamService } from '../src/team/team.service';
import { UserService } from '../src/user/user.service';
import { WorkspaceService } from '../src/workspace/workspace.service';
import type { RequestUser } from '../src/common/decorators/current-user.decorator';
import { dbTestsEnabled } from './db-guard';

class Capture implements MailTransport {
  sent: MailMessage[] = [];
  async send(m: MailMessage) {
    this.sent.push(m);
  }
}
const flush = () => new Promise((r) => setTimeout(r, 150));
const PUBLIC = 'https://api.volt.test';

describe('mail templates and settings (no database)', () => {
  it('shows only the SMTP host, never the credentials', () => {
    expect(smtpHostOf('smtps://user:s3cret@mail.example.com:465')).toBe('mail.example.com:465');
    expect(smtpHostOf('smtp://mail.example.com')).toBe('mail.example.com');
    expect(smtpHostOf(undefined)).toBeNull();
  });

  it('escapes names and comment text in the notification mail', () => {
    const m = notificationMail({
      kind: 'mention',
      actorName: '<b>Eve</b>',
      workspaceName: 'W&S',
      excerpt: '<script>x</script>',
      link: 'https://api.volt.test/l#item/a/r/b',
    });
    expect(m.html).not.toContain('<script>');
    expect(m.html).toContain('&lt;b&gt;Eve&lt;/b&gt;');
    expect(m.subject).toBe('<b>Eve</b> mentioned you in W&S');
    expect(m.text).toContain('Open it: https://api.volt.test/l#item/a/r/b');
  });

  it('keeps a subject on one line', () => {
    const m = notificationMail({ kind: 'comment', actorName: 'A\r\nBcc: x@y.z', workspaceName: 'W', excerpt: 'e', link: null });
    expect(m.subject).not.toMatch(/[\r\n]/);
    expect(m.text).not.toContain('Open it');
  });

  it('says how the password was changed', () => {
    expect(passwordChangedMail({ how: 'reset' }).text).toContain('reset with a link');
    expect(passwordChangedMail({ how: 'changed' }).text).toContain('just changed');
  });
});

describe.skipIf(!dbTestsEnabled())('email notices', () => {
  let smtp: Capture;
  let mail: MailService;
  let auth: AuthService;
  let mailer: NotificationMailer;
  let comments: CollabController;
  let owner: RequestUser, editor: RequestUser, viewer: RequestUser;
  let wsId: string, reqId: string;

  const mkUser = async (name: string, over: Record<string, unknown> = {}): Promise<RequestUser> => {
    const u = await prisma.user.create({
      data: { email: `${name.toLowerCase()}@volt.test`, passwordHash: 'x', name, emailVerifiedAt: new Date(), ...over },
    });
    return { id: u.id, email: u.email, name: u.name, emailVerified: true };
  };
  const post = (u: RequestUser, body: string) =>
    comments.create(u, { workspaceId: wsId, table: 'request', rowId: reqId, body } as never) as Promise<Comment>;
  const to = () => smtp.sent.map((m) => m.to).sort();

  beforeEach(async () => {
    await prisma.$executeRawUnsafe('TRUNCATE users, teams, workspaces, organizations, subscriptions, comments, notifications CASCADE');
    smtp = new Capture();
    mail = new MailService({ configured: true, publicUrl: PUBLIC, production: true }, smtp);
    auth = new AuthService(mail);
    mailer = new NotificationMailer(mail);
    const streams = new SyncStreamService();
    const team = new TeamService(MailService.disabled(), undefined, undefined, AccountNotifier.withStreams(streams));
    comments = new CollabController(new CollabService(new WorkspaceService(team), streams, new NotificationService(), undefined, mailer));

    owner = await mkUser('Owner');
    editor = await mkUser('Editor');
    viewer = await mkUser('Viewer');
    const t = await prisma.team.create({
      data: {
        name: 'Biz',
        ownerId: owner.id,
        members: { create: [{ userId: owner.id, role: TeamRole.OWNER }, { userId: editor.id, role: TeamRole.EDITOR }, { userId: viewer.id, role: TeamRole.VIEWER }] },
      },
    });
    await prisma.subscription.create({
      data: { teamId: t.id, seats: 10, plan: PlanTier.BUSINESS, status: SubscriptionStatus.ACTIVE, billingCustomerId: 'c', billingSubscriptionId: `sub_${randomUUID()}`, everPaidAt: new Date() } as never,
    });
    wsId = (await prisma.workspace.create({ data: { name: 'Biz-ws', ownerTeamId: t.id } })).id;
    reqId = (await prisma.apiRequest.create({ data: { id: randomUUID(), workspaceId: wsId, name: 'R', method: 'GET', url: 'u', revision: 1n } })).id;
  });

  afterAll(async () => {
    await prisma.$disconnect();
  });

  describe('password changed', () => {
    it('mails the owner after a change', async () => {
      const u = await prisma.user.create({ data: { email: 'pw@volt.test', name: 'Pw', passwordHash: await argon2.hash('old-password') } });
      await auth.changePassword(u.id, { currentPassword: 'old-password', newPassword: 'new-password' });
      await flush();
      expect(smtp.sent).toHaveLength(1);
      expect(smtp.sent[0]!.to).toBe('pw@volt.test');
      expect(smtp.sent[0]!.subject).toBe('Your Chita password was changed');
      expect(smtp.sent[0]!.text).not.toContain('new-password');
    });

    it('mails nothing when the current password is wrong', async () => {
      const u = await prisma.user.create({ data: { email: 'pw@volt.test', name: 'Pw', passwordHash: await argon2.hash('old-password') } });
      await expect(auth.changePassword(u.id, { currentPassword: 'nope', newPassword: 'new-password' })).rejects.toThrow();
      await flush();
      expect(smtp.sent).toHaveLength(0);
    });

    it('mails the owner after a reset', async () => {
      await prisma.user.create({ data: { email: 'pw@volt.test', name: 'Pw', passwordHash: 'x' } });
      await auth.issuePasswordReset('pw@volt.test');
      const link = smtp.sent.at(-1)!.link!;
      await auth.resetPassword({ token: link.slice(link.lastIndexOf('/') + 1), password: 'brand-new-pw' }, '1.1.1.1');
      await flush();
      expect(smtp.sent.map((m) => m.subject)).toEqual(['Reset your Chita password', 'Your Chita password was changed']);
    });

    it('stays silent without SMTP', async () => {
      const off = new AuthService(MailService.disabled());
      const u = await prisma.user.create({ data: { email: 'pw@volt.test', name: 'Pw', passwordHash: await argon2.hash('old-password') } });
      await off.changePassword(u.id, { currentPassword: 'old-password', newPassword: 'new-password' });
      await flush();
      expect(smtp.sent).toHaveLength(0);
    });
  });

  describe('mentions and replies', () => {
    it('mails a mentioned member with the excerpt and a link to the request', async () => {
      await post(owner, `hey <@${editor.id}> look`);
      await flush();
      expect(to()).toEqual(['editor@volt.test']);
      const m = smtp.sent[0]!;
      expect(m.subject).toBe('Owner mentioned you in Biz-ws');
      expect(m.text).toContain('hey @Editor look');
      expect(m.text).toContain(`${PUBLIC}/l#item/${wsId}/r/${reqId}`);
    });

    it('mails earlier commenters about a reply, never the author', async () => {
      await post(editor, 'first');
      await flush();
      expect(smtp.sent).toHaveLength(0);
      await post(owner, 'second');
      await flush();
      expect(to()).toEqual(['editor@volt.test']);
      expect(smtp.sent[0]!.subject).toBe('Owner replied to a thread you commented on in Biz-ws');
    });

    it('respects the switch', async () => {
      await new UserService().updateProfile(editor.id, { emailNotifications: false });
      await post(owner, `<@${editor.id}> <@${viewer.id}>`);
      await flush();
      expect(to()).toEqual(['viewer@volt.test']);
      // The in-app notification is still there.
      expect(await prisma.notification.count({ where: { userId: editor.id } })).toBe(1);
    });

    it('skips an unverified address and a disabled account', async () => {
      await prisma.user.update({ where: { id: editor.id }, data: { emailVerifiedAt: null } });
      await prisma.user.update({ where: { id: viewer.id }, data: { active: false } });
      await post(owner, `<@${editor.id}> <@${viewer.id}>`);
      await flush();
      expect(smtp.sent).toHaveLength(0);
    });

    it('skips a notification that was already read', async () => {
      const c = await post(owner, `<@${editor.id}>`);
      await flush();
      smtp.sent = [];
      await prisma.notification.updateMany({ where: { userId: editor.id }, data: { readAt: new Date() } });
      expect(await mailer.send(c.id, [editor.id])).toBe(0);
      expect(smtp.sent).toHaveLength(0);
    });

    it('mails a mention added by an edit', async () => {
      const c = await post(owner, 'no one yet');
      await comments.edit(owner, c.id, { body: `now <@${viewer.id}>` } as never);
      await flush();
      expect(to()).toEqual(['viewer@volt.test']);
    });

    it('caps mails per person per hour', async () => {
      const c = await post(owner, `<@${editor.id}>`);
      await flush();
      for (let i = 0; i < NOTIFICATION_MAILS_PER_HOUR + 5; i++) await mailer.send(c.id, [editor.id]);
      expect(smtp.sent).toHaveLength(NOTIFICATION_MAILS_PER_HOUR);
    });

    it('a failing mail server never fails the comment', async () => {
      const broken = new MailService({ configured: true, publicUrl: PUBLIC, production: true }, { send: async () => { throw new Error('smtp down'); } });
      const streams = new SyncStreamService();
      const team = new TeamService(MailService.disabled(), undefined, undefined, AccountNotifier.withStreams(streams));
      const ctl = new CollabController(new CollabService(new WorkspaceService(team), streams, new NotificationService(), undefined, new NotificationMailer(broken)));
      const c = (await ctl.create(owner, { workspaceId: wsId, table: 'request', rowId: reqId, body: `<@${editor.id}>` } as never)) as Comment;
      await flush();
      expect(c.id).toBeTruthy();
    });
  });

  it('the profile reports and stores the switch', async () => {
    expect((await auth.me(editor.id, null)).emailNotifications).toBe(true);
    await new UserService().updateProfile(editor.id, { emailNotifications: false });
    expect((await auth.me(editor.id, null)).emailNotifications).toBe(false);
    // A name-only update leaves it alone.
    await new UserService().updateProfile(editor.id, { name: 'Ed' });
    expect((await auth.me(editor.id, null)).emailNotifications).toBe(false);
  });
});
