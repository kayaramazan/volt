// F5 backend tests: comments, @mentions, notifications, presence, plan gating,
// caps, retention and SSE. DB-backed: pnpm test:db.
import { describe, it, expect, beforeEach, afterAll } from 'vitest';
import { prisma, TeamRole, PlanTier, SubscriptionStatus } from '@volt/db';
import { randomUUID } from 'node:crypto';

import { CreateCommentInput, type Comment, type SseEvent } from '@volt/shared';
import { SyncService } from '../src/sync/sync.service';
import { SyncStreamService } from '../src/sync/sync-stream.service';
import { SyncController } from '../src/sync/sync.controller';
import { WorkspaceService } from '../src/workspace/workspace.service';
import { TeamService } from '../src/team/team.service';
import { MailService } from '../src/mail/mail.service';
import { CollabController } from '../src/collab/collab.controller';
import { CollabService } from '../src/collab/collab.service';
import { NotificationService } from '../src/notifications/notification.service';
import { NotificationsController } from '../src/notifications/notifications.controller';
import { AccountNotifier } from '../src/company/account-notifier';
import { Validate422 } from '../src/collab/validate422.pipe';
import { GlobalExceptionFilter } from '../src/common/filters/global-exception.filter';
import type { RequestUser } from '../src/common/decorators/current-user.decorator';
import { dbTestsEnabled } from './db-guard';

const DAY = 86_400_000;
const filter = new GlobalExceptionFilter() as unknown as { toResponse(e: unknown): { status: number; body: { error: { code: string } } } };
/** HTTP status and code the real exception filter answers with; null on success. */
const httpOf = (p: Promise<unknown>) =>
  p.then(
    () => null,
    (e) => {
      const r = filter.toResponse(e);
      return { status: r.status, code: r.body.error.code };
    },
  );

describe.skipIf(!dbTestsEnabled())('F5 collaboration', () => {
  const streams = new SyncStreamService();
  const sync = new SyncService(streams);
  const team = new TeamService(MailService.disabled(), undefined, undefined, AccountNotifier.withStreams(streams));
  const workspaces = new WorkspaceService(team);
  const comments = new CollabController(new CollabService(workspaces, streams, new NotificationService()));
  const notes = new NotificationsController(new NotificationService());
  const syncCtl = new SyncController(sync, streams, workspaces);

  let owner: RequestUser;
  let editor: RequestUser;
  let viewer: RequestUser;
  let outsider: RequestUser;
  let wsId: string;
  let teamId: string;
  let reqId: string;
  let colId: string;

  const mkUser = async (name: string, verified = true): Promise<RequestUser> => {
    const u = await prisma.user.create({
      data: { email: `${name.toLowerCase()}@volt.test`, passwordHash: 'x', name, emailVerifiedAt: verified ? new Date() : null },
    });
    return { id: u.id, email: u.email, name: u.name, emailVerified: verified };
  };
  const mkTeam = async (name: string, ownerId: string, members: Array<[RequestUser, TeamRole]>, plan?: Record<string, unknown>) => {
    const t = await prisma.team.create({
      data: { name, ownerId, members: { create: [{ userId: ownerId, role: TeamRole.OWNER }, ...members.map(([u, role]) => ({ userId: u.id, role }))] } },
    });
    if (plan) await prisma.subscription.create({ data: { teamId: t.id, ...plan } as never });
    const w = await prisma.workspace.create({ data: { name: `${name}-ws`, ownerTeamId: t.id } });
    return { team: t, ws: w };
  };
  const mkRows = async (workspaceId: string) => {
    const r = await prisma.apiRequest.create({ data: { id: randomUUID(), workspaceId, name: 'R', method: 'GET', url: 'u', revision: 1n } });
    const c = await prisma.collection.create({ data: { id: randomUUID(), workspaceId, name: 'C', revision: 1n } });
    return { reqId: r.id, colId: c.id };
  };
  const business = () => ({ seats: 10, plan: PlanTier.BUSINESS, status: SubscriptionStatus.ACTIVE, billingCustomerId: 'c', billingSubscriptionId: `sub_${randomUUID()}`, everPaidAt: new Date() });
  const post = (u: RequestUser, body: string, over: Record<string, unknown> = {}) =>
    comments.create(u, { workspaceId: wsId, table: 'request', rowId: reqId, body, ...over } as never) as Promise<Comment>;
  const list = (u: RequestUser, over: Record<string, unknown> = {}) =>
    comments.list(u, { workspaceId: wsId, table: 'request', rowId: reqId, ...over } as never);
  const unread = (u: RequestUser) => notes.unread(u).then((r) => r.count);
  const tok = (u: RequestUser) => `<@${u.id}>`;

  beforeEach(async () => {
    await prisma.$executeRawUnsafe('TRUNCATE users, teams, workspaces, organizations, subscriptions, comments, notifications CASCADE');
    owner = await mkUser('Owner');
    editor = await mkUser('Editor');
    viewer = await mkUser('Viewer');
    outsider = await mkUser('Outsider');
    const t = await mkTeam('Biz', owner.id, [[editor, TeamRole.EDITOR], [viewer, TeamRole.VIEWER]], business());
    teamId = t.team.id;
    wsId = t.ws.id;
    ({ reqId, colId } = await mkRows(wsId));
  });

  afterAll(async () => {
    await prisma.$disconnect();
  });

  describe('plan gating', () => {
    it.each([
      ['FREE team', undefined],
      ['PRO team', { plan: PlanTier.PRO, status: SubscriptionStatus.ACTIVE, billingCustomerId: 'c', billingSubscriptionId: `sub_${randomUUID()}` }],
    ])('%s: writes answer 402, reads stay 200', async (_n, plan) => {
      const t = await mkTeam(`T-${_n}`, owner.id, [[editor, TeamRole.EDITOR]], plan);
      const rows = await mkRows(t.ws.id);
      const input = { workspaceId: t.ws.id, table: 'request', rowId: rows.reqId, body: 'hi' } as never;
      const e = await httpOf(comments.create(editor, input));
      expect(e).toEqual({ status: 402, code: 'PLAN_LIMIT_EXCEEDED' });
      expect(await comments.list(editor, { workspaceId: t.ws.id, table: 'request', rowId: rows.reqId } as never)).toEqual({ comments: [], nextBefore: null });
      expect(await comments.members(editor, { workspaceId: t.ws.id })).toHaveLength(2);
    });

    it('legacy team plans answer 402', async () => {
      const t = await mkTeam('legacy', owner.id, [[editor, TeamRole.EDITOR]], { plan: PlanTier.PRO, status: SubscriptionStatus.ACTIVE, billingCustomerId: 'c' });
      const rows = await mkRows(t.ws.id);
      expect(await httpOf(comments.create(owner, { workspaceId: t.ws.id, table: 'request', rowId: rows.reqId, body: 'x' } as never))).toMatchObject({ status: 402 });
    });

    it('Business trial and grace allow writes', async () => {
      await prisma.subscription.updateMany({ where: { teamId }, data: { billingSubscriptionId: null, status: SubscriptionStatus.TRIALING, trialEndsAt: new Date(Date.now() + DAY) } });
      expect((await post(editor, 'trial')).body).toBe('trial');
      await prisma.subscription.updateMany({ where: { teamId }, data: { status: SubscriptionStatus.CANCELED, trialEndsAt: null, graceUntil: new Date(Date.now() + DAY) } });
      expect((await post(editor, 'grace')).body).toBe('grace');
    });

    it('a lapsed Business team is read-only: writes 403 PLAN_READ_ONLY, reads 200', async () => {
      await post(editor, 'before');
      await prisma.subscription.updateMany({ where: { teamId }, data: { status: SubscriptionStatus.CANCELED, graceUntil: new Date(Date.now() - DAY) } });
      expect(await httpOf(post(editor, 'after'))).toEqual({ status: 403, code: 'PLAN_READ_ONLY' });
      expect((await list(editor)).comments).toHaveLength(1);
      const w = (await workspaces.list(owner.id)).team.find((x) => x.id === wsId)!;
      expect(w.collab).toBe(false);
    });

    it('a personal workspace answers 404', async () => {
      const pw = await prisma.workspace.create({ data: { name: 'p', ownerUserId: owner.id } });
      const rows = await mkRows(pw.id);
      const input = { workspaceId: pw.id, table: 'request', rowId: rows.reqId } as never;
      expect(await httpOf(comments.list(owner, input))).toMatchObject({ status: 404 });
      expect(await httpOf(comments.create(owner, { ...(input as object), body: 'x' } as never))).toMatchObject({ status: 404 });
    });

    it('GET /workspaces carries collab per team workspace', async () => {
      const free = await mkTeam('Free', owner.id, []);
      const l = await workspaces.list(owner.id);
      expect(l.team.find((w) => w.id === wsId)!.collab).toBe(true);
      expect(l.team.find((w) => w.id === free.ws.id)!.collab).toBe(false);
    });
  });

  describe('roles and targets', () => {
    it('viewer reads and comments; non-member is 404 everywhere', async () => {
      const c = await post(viewer, 'viewer says hi');
      expect(c.author).toEqual({ id: viewer.id, name: 'Viewer' });
      expect((await list(viewer)).comments).toHaveLength(1);
      expect(await httpOf(list(outsider))).toMatchObject({ status: 404 });
      expect(await httpOf(post(outsider, 'x'))).toMatchObject({ status: 404 });
      expect(await httpOf(comments.members(outsider, { workspaceId: wsId }))).toMatchObject({ status: 404 });
      expect(await httpOf(comments.edit(outsider, c.id, { body: 'x' }))).toEqual({ status: 404, code: 'COMMENT_NOT_FOUND' });
      expect(await httpOf(comments.remove(outsider, c.id))).toEqual({ status: 404, code: 'COMMENT_NOT_FOUND' });
    });

    it('only the author edits; the author or an OWNER deletes; editors cannot touch others', async () => {
      const c = await post(viewer, 'mine');
      expect(await httpOf(comments.edit(editor, c.id, { body: 'hijack' }))).toEqual({ status: 403, code: 'COMMENT_FORBIDDEN' });
      expect(await httpOf(comments.edit(owner, c.id, { body: 'hijack' }))).toEqual({ status: 403, code: 'COMMENT_FORBIDDEN' });
      expect(await httpOf(comments.remove(editor, c.id))).toEqual({ status: 403, code: 'COMMENT_FORBIDDEN' });
      const edited = await comments.edit(viewer, c.id, { body: 'fixed' });
      expect(edited.body).toBe('fixed');
      expect(edited.editedAt).not.toBeNull();
      await comments.remove(owner, c.id);
      expect((await list(owner)).comments).toHaveLength(0);
      const d = await post(editor, 'own');
      await comments.remove(editor, d.id);
      expect(await httpOf(comments.remove(editor, d.id))).toEqual({ status: 404, code: 'COMMENT_NOT_FOUND' });
    });

    it('after a downgrade or on PLAN_READ_ONLY the author and an OWNER can still delete; edit and create stay blocked', async () => {
      const mine = await post(editor, 'mine');
      const theirs = await post(viewer, 'theirs');
      await prisma.subscription.updateMany({ where: { teamId }, data: { status: SubscriptionStatus.CANCELED, graceUntil: new Date(Date.now() - DAY) } });
      expect(await httpOf(comments.edit(editor, mine.id, { body: 'x' }))).toEqual({ status: 403, code: 'PLAN_READ_ONLY' });
      expect(await httpOf(post(editor, 'new'))).toEqual({ status: 403, code: 'PLAN_READ_ONLY' });
      expect(await httpOf(comments.remove(editor, theirs.id))).toEqual({ status: 403, code: 'COMMENT_FORBIDDEN' });
      await comments.remove(editor, mine.id);
      await comments.remove(owner, theirs.id);
      expect((await list(owner)).comments).toHaveLength(0);
      // plain downgrade (feature off, writable): FREE plan
      await prisma.subscription.deleteMany({ where: { teamId } });
      const c = await prisma.comment.create({ data: { workspaceId: wsId, table: 'request', rowId: reqId, authorId: editor.id, body: 'old' } });
      expect(await httpOf(comments.edit(editor, c.id, { body: 'x' }))).toEqual({ status: 402, code: 'PLAN_LIMIT_EXCEEDED' });
      await comments.remove(editor, c.id);
      expect(await prisma.comment.count()).toBe(0);
    });

    it('the target must be a live row of the same workspace', async () => {
      await prisma.apiRequest.update({ where: { id: reqId }, data: { deletedAt: new Date() } });
      expect(await httpOf(post(editor, 'x'))).toEqual({ status: 404, code: 'ROW_NOT_FOUND' });
      expect(await httpOf(list(editor))).toEqual({ status: 404, code: 'ROW_NOT_FOUND' });
      const other = await mkTeam('Other', owner.id, [], business());
      const o = await mkRows(other.ws.id);
      expect(await httpOf(post(owner, 'x', { rowId: o.reqId }))).toEqual({ status: 404, code: 'ROW_NOT_FOUND' });
      expect((await post(editor, 'folder', { table: 'collection', rowId: colId })).body).toBe('folder');
    });

    it('a restored row brings its comments back (no FK, hard comments survive soft delete)', async () => {
      await post(editor, 'keep me');
      await prisma.apiRequest.update({ where: { id: reqId }, data: { deletedAt: new Date() } });
      await prisma.apiRequest.update({ where: { id: reqId }, data: { deletedAt: null } });
      expect((await list(editor)).comments).toHaveLength(1);
    });
  });

  describe('paging, caps, rate limits', () => {
    it('pages 30 at a time, newest first, with a stable cursor', async () => {
      const base = Date.now() - 100_000;
      await prisma.comment.createMany({
        data: Array.from({ length: 65 }, (_, i) => ({ workspaceId: wsId, table: 'request', rowId: reqId, authorId: editor.id, body: `c${i}`, createdAt: new Date(base + i * 1000) })),
      });
      const p1 = await list(viewer);
      expect(p1.comments).toHaveLength(30);
      expect(p1.comments[0]!.body).toBe('c64');
      const p2 = await list(viewer, { before: p1.nextBefore });
      expect(p2.comments[0]!.body).toBe('c34');
      const p3 = await list(viewer, { before: p2.nextBefore });
      expect(p3.comments).toHaveLength(5);
      expect(p3.nextBefore).toBeNull();
    });

    it('rejects a 4,001 char body (422) and accepts 4,000', async () => {
      expect(await httpOf(Promise.resolve().then(() => new Validate422(CreateCommentInput).transform({ workspaceId: wsId, table: 'request', rowId: reqId, body: 'a'.repeat(4001) })))).toMatchObject({ status: 422 });
      expect((await post(editor, 'a'.repeat(4000))).body).toHaveLength(4000);
    });

    it('the 1,001st comment on a row answers 422 COMMENT_LIMIT', async () => {
      await prisma.comment.createMany({ data: Array.from({ length: 1000 }, () => ({ workspaceId: wsId, table: 'request', rowId: reqId, authorId: editor.id, body: 'x' })) });
      expect(await httpOf(post(editor, 'one too many'))).toEqual({ status: 422, code: 'COMMENT_LIMIT' });
      expect((await post(editor, 'other row', { table: 'collection', rowId: colId })).body).toBe('other row');
    });

    it('the 21st comment within a minute answers 429, per user', async () => {
      for (let i = 0; i < 20; i++) await post(editor, `c${i}`);
      expect(await httpOf(post(editor, 'c21'))).toEqual({ status: 429, code: 'RATE_LIMITED' });
      expect((await post(owner, 'unaffected')).body).toBe('unaffected');
    });
  });

  describe('mentions and notifications', () => {
    it('mentions notify members only; self, outsiders and duplicates are silent', async () => {
      const pendingInvitee = await mkUser('Invitee');
      await prisma.teamInvite.create({ data: { teamId, email: pendingInvitee.email, code: randomUUID(), createdBy: owner.id, expiresAt: new Date(Date.now() + DAY) } });
      const c = await post(editor, `hey ${tok(viewer)} ${tok(viewer)} ${tok(editor)} ${tok(outsider)} ${tok(pendingInvitee)}`);
      expect(c.mentions.map((m) => m.id).sort()).toEqual([viewer.id, editor.id].sort());
      expect(await unread(viewer)).toBe(1);
      expect(await unread(editor)).toBe(0);
      expect(await unread(outsider)).toBe(0);
      expect(await unread(pendingInvitee)).toBe(0);
      const page = await notes.list(viewer, {});
      expect(page.items[0]).toMatchObject({ kind: 'mention', actor: { id: editor.id }, workspace: { id: wsId }, table: 'request', rowId: reqId, commentId: c.id });
      expect(page.items[0]!.excerpt).toBe('hey @Viewer @Viewer @Editor @unknown @unknown');
    });

    it('more than 10 distinct mentions are trimmed to 10', async () => {
      const extra = await Promise.all(Array.from({ length: 12 }, (_, i) => mkUser(`M${i}`)));
      await prisma.teamMember.createMany({ data: extra.map((u) => ({ teamId, userId: u.id, role: TeamRole.VIEWER })) });
      const c = await post(owner, extra.map(tok).join(' '));
      expect(c.mentions).toHaveLength(10);
    });

    it('earlier commenters are notified of replies (max 20); the author and mentioned get one row', async () => {
      await post(editor, 'first');
      await post(viewer, 'second');
      await post(owner, `third ${tok(editor)}`);
      // editor: a reply row for `second` and one mention row for `third` (not also a reply)
      expect(await unread(editor)).toBe(2);
      expect((await notes.list(editor, {})).items.map((i) => i.kind)).toEqual(['mention', 'comment']);
      expect(await unread(viewer)).toBe(1); // reply
      expect((await notes.list(viewer, {})).items.map((i) => i.kind)).toEqual(['comment']);
      expect(await unread(owner)).toBe(0);
    });

    it('an edit notifies only newly added mentions', async () => {
      const c = await post(editor, `hi ${tok(viewer)}`);
      expect(await unread(viewer)).toBe(1);
      await comments.edit(editor, c.id, { body: `hi ${tok(viewer)} and ${tok(owner)}` });
      expect(await unread(viewer)).toBe(1);
      expect(await unread(owner)).toBe(1);
      await comments.edit(editor, c.id, { body: `hi ${tok(viewer)} and ${tok(owner)} again` });
      expect(await unread(owner)).toBe(1);
    });

    it('mark read by ids and all; foreign ids are ignored', async () => {
      await post(editor, `a ${tok(viewer)}`);
      await post(editor, `b ${tok(viewer)}`);
      await post(editor, `c ${tok(owner)}`);
      const items = (await notes.list(viewer, {})).items;
      expect(items).toHaveLength(2);
      const ownerItems = (await notes.list(owner, {})).items;
      expect((await notes.read(viewer, { ids: [ownerItems[0]!.id] })).updated).toBe(0);
      expect(await unread(owner)).toBe(1);
      expect((await notes.read(viewer, { ids: [items[0]!.id] })).updated).toBe(1);
      expect(await unread(viewer)).toBe(1);
      expect((await notes.read(viewer, { all: true })).updated).toBe(1);
      expect(await unread(viewer)).toBe(0);
      expect(await unread(owner)).toBe(1);
    });

    it('a removed member no longer sees that workspace\'s items or count', async () => {
      await post(editor, `x ${tok(viewer)}`);
      expect(await unread(viewer)).toBe(1);
      await prisma.teamMember.deleteMany({ where: { teamId, userId: viewer.id } });
      expect(await unread(viewer)).toBe(0);
      expect((await notes.list(viewer, {})).items).toHaveLength(0);
    });

    it('pending invites appear for the verified email and vanish on accept, revoke and expiry', async () => {
      const inv = await mkUser('Guest');
      const mk = () => prisma.teamInvite.create({ data: { teamId, email: inv.email, code: randomUUID(), createdBy: owner.id, expiresAt: new Date(Date.now() + DAY) } });
      const a = await mk();
      const first = await notes.list(inv, {});
      expect(first.invites).toMatchObject([{ id: a.id, teamName: 'Biz', inviterName: 'Owner', role: 'EDITOR' }]);
      expect((await notes.list({ ...inv, emailVerified: false }, {})).invites).toEqual([]);
      await prisma.teamInvite.update({ where: { id: a.id }, data: { acceptedAt: new Date() } });
      expect((await notes.list(inv, {})).invites).toHaveLength(0);
      const b = await mk();
      await prisma.teamInvite.delete({ where: { id: b.id } });
      expect((await notes.list(inv, {})).invites).toHaveLength(0);
      const c = await mk();
      await prisma.teamInvite.update({ where: { id: c.id }, data: { expiresAt: new Date(Date.now() - 1000) } });
      expect((await notes.list(inv, {})).invites).toHaveLength(0);
    });

    it('invite create and resend send `notify` to the invitee\'s open streams', async () => {
      const inv = await mkUser('Guest');
      const got: string[] = [];
      const sub = streams.subscribe(wsId, inv.id).subscribe((e) => got.push(e.type));
      await team.invite(owner.id, teamId, inv.email);
      expect(got.filter((t) => t === 'notify')).toHaveLength(1);
      sub.unsubscribe();
    });

    it('retention keeps the newest 500 per user on insert', async () => {
      // (userId, commentId) is unique: seed 505 distinct comments.
      await prisma.comment.createMany({ data: Array.from({ length: 505 }, (_, i) => ({ workspaceId: wsId, table: 'collection', rowId: colId, authorId: editor.id, body: `s${i}` })) });
      const cs = await prisma.comment.findMany({ where: { table: 'collection' }, select: { id: true } });
      await prisma.notification.createMany({ data: cs.map((c) => ({ userId: viewer.id, kind: 'comment', workspaceId: wsId, commentId: c.id })) });
      expect(await prisma.notification.count({ where: { userId: viewer.id } })).toBeGreaterThan(500);
      await post(owner, `fresh ${tok(viewer)}`);
      expect(await prisma.notification.count({ where: { userId: viewer.id } })).toBe(500);
      expect((await notes.list(viewer, {})).items[0]!.excerpt).toBe('fresh @Viewer');
    });

    it('list prunes rows older than 90 days, at most 500 per read', async () => {
      const cs = await prisma.comment.createManyAndReturn({ data: Array.from({ length: 520 }, (_, i) => ({ workspaceId: wsId, table: 'collection', rowId: colId, authorId: editor.id, body: `o${i}` })), select: { id: true } });
      await prisma.notification.createMany({ data: cs.map((c) => ({ userId: viewer.id, kind: 'comment', workspaceId: wsId, commentId: c.id, createdAt: new Date(Date.now() - 91 * DAY) })) });
      await notes.list(viewer, {});
      expect(await prisma.notification.count({ where: { userId: viewer.id } })).toBe(20);
      await notes.list(viewer, {});
      expect(await prisma.notification.count({ where: { userId: viewer.id } })).toBe(0);
    });

    it('lists pages of 30 with a cursor', async () => {
      const cs = await prisma.comment.createManyAndReturn({ data: Array.from({ length: 35 }, (_, i) => ({ workspaceId: wsId, table: 'request', rowId: reqId, authorId: editor.id, body: `n${i}` })), select: { id: true } });
      await prisma.notification.createMany({ data: cs.map((c) => ({ userId: viewer.id, kind: 'comment', workspaceId: wsId, commentId: c.id })) });
      const p1 = await notes.list(viewer, {});
      expect(p1.items).toHaveLength(30);
      const p2 = await notes.list(viewer, { before: p1.nextBefore! });
      expect(p2.items).toHaveLength(5);
      expect(p2.nextBefore).toBeNull();
      expect(p2.invites).toEqual([]);
    });
  });

  describe('deletes', () => {
    it('deleting a comment removes its notifications; deleting a user keeps comments as "Deleted user"', async () => {
      const c = await post(editor, `x ${tok(viewer)}`);
      expect(await prisma.notification.count()).toBe(1);
      await prisma.user.delete({ where: { id: editor.id } });
      const p = await list(viewer);
      expect(p.comments[0]).toMatchObject({ id: c.id, author: null });
      await comments.remove(owner, c.id);
      expect(await prisma.notification.count()).toBe(0);
    });

    it('deleting a notified user, a workspace and a team with comments all succeed', async () => {
      await post(editor, `x ${tok(viewer)} ${tok(owner)}`);
      await prisma.user.delete({ where: { id: viewer.id } });
      await prisma.workspace.delete({ where: { id: wsId } });
      expect(await prisma.comment.count()).toBe(0);
      expect(await prisma.notification.count()).toBe(0);
      // A team with comments and notifications deletes too (workspaces cascade).
      const t = await mkTeam('T2', owner.id, [[editor, TeamRole.EDITOR]], business());
      const rows = await mkRows(t.ws.id);
      await comments.create(owner, { workspaceId: t.ws.id, table: 'request', rowId: rows.reqId, body: `y ${tok(editor)}` } as never);
      expect(await prisma.notification.count()).toBe(1);
      await prisma.team.delete({ where: { id: t.team.id } });
      expect(await prisma.comment.count()).toBe(0);
      expect(await prisma.notification.count()).toBe(0);
    });
  });

  describe('SSE and presence (two clients)', () => {
    const open = (u: RequestUser) => {
      const events: SseEvent[] = [];
      const sub = streams.subscribe(wsId, u.id, { collab: true }).subscribe((e) => events.push(e));
      return { events, sub, id: (events.find((e) => e.type === 'hello') as { connectionId: string }).connectionId };
    };

    it('stream events carry ids only; the recipient gets one notify per open stream; no timers, empty maps after close', async () => {
      const a = open(editor);
      const b1 = open(viewer);
      const b2 = open(viewer);
      const body = `secret text ${tok(viewer)}`;
      await post(editor, body);
      expect(JSON.stringify(a.events)).not.toContain('secret text');
      expect(JSON.stringify(b1.events)).not.toContain('secret text');
      expect(b1.events.filter((e) => e.type === 'notify')).toHaveLength(1);
      expect(b2.events.filter((e) => e.type === 'notify')).toHaveLength(1);
      expect(a.events.filter((e) => e.type === 'notify')).toHaveLength(0);
      expect(b1.events.find((e) => e.type === 'comments')).toEqual({ type: 'comments', workspaceId: wsId, table: 'request', rowId: reqId });
      [a, b1, b2].forEach((s) => s.sub.unsubscribe());
      expect(streams.stats).toEqual({ workspaces: 0, userConnections: 0, presence: 0, presenceWorkspaces: 0 });
    });

    it('A opens a request, B sees it; switching, hide and close clear it; limits and ownership apply', async () => {
      const a = open(editor);
      const b = open(viewer);
      const presence = (rowId: string | null, conn = a.id, u = editor, ws = wsId) =>
        syncCtl.presence(u, { workspaceId: ws, connectionId: conn, rowId });
      await presence(reqId);
      expect(b.events.at(-1)).toMatchObject({ type: 'presence', connectionId: a.id, userId: editor.id, rowId: reqId });
      await presence(colId);
      expect(b.events.at(-1)).toMatchObject({ rowId: colId });
      await presence(null);
      expect(b.events.at(-1)).toMatchObject({ rowId: null });
      // someone else's connection, an unknown one
      expect(await httpOf(presence(reqId, a.id, viewer))).toEqual({ status: 404, code: 'PRESENCE_UNKNOWN' });
      expect(await httpOf(presence(reqId, randomUUID()))).toEqual({ status: 404, code: 'PRESENCE_UNKNOWN' });
      expect(await httpOf(presence(reqId, a.id, outsider))).toMatchObject({ status: 404 });
      // 60/min per connection
      for (let i = 0; i < 57; i++) await presence(reqId);
      expect(await httpOf(presence(reqId))).toEqual({ status: 429, code: 'RATE_LIMITED' });
      // reconnect re-announces: a new hello and a snapshot with the survivors
      a.sub.unsubscribe();
      expect(b.events.at(-1)).toMatchObject({ type: 'presence', connectionId: a.id, gone: true });
      const a2 = open(editor);
      expect(a2.id).not.toBe(a.id);
      const snap = a2.events.find((e) => e.type === 'presence:snapshot') as { entries: Array<{ userId: string }> };
      expect(snap.entries.map((x) => x.userId)).toContain(viewer.id);
      a2.sub.unsubscribe();
      b.sub.unsubscribe();
    });

    it('presence needs Business: a FREE team answers 402 and its stream sends no snapshot', async () => {
      const t = await mkTeam('Free', owner.id, [[editor, TeamRole.EDITOR]]);
      const events: string[] = [];
      const obs = await syncCtl.stream(editor, t.ws.id);
      const sub = obs.subscribe((m) => events.push((m as { type: string }).type));
      expect(events).toEqual(['hello']);
      const hello = streams.stats;
      expect(hello.presence).toBe(0);
      sub.unsubscribe();
      expect(await httpOf(syncCtl.presence(editor, { workspaceId: t.ws.id, connectionId: randomUUID(), rowId: null }))).toEqual({ status: 402, code: 'PLAN_LIMIT_EXCEEDED' });
    });

    it('removing a member (or leaving) closes their streams of the team workspaces and sends presence gone', async () => {
      const watcher = open(editor);
      const mine = open(viewer);
      let ended = false;
      const sub = streams.subscribe(wsId, viewer.id, { collab: true }).subscribe({ complete: () => (ended = true) });
      await syncCtl.presence(viewer, { workspaceId: wsId, connectionId: mine.id, rowId: reqId });
      await team.removeMember(owner.id, teamId, viewer.id);
      expect(ended).toBe(true);
      expect(streams.stats.userConnections).toBe(1); // only the watcher
      expect(watcher.events.filter((e) => e.type === 'presence' && (e as { gone?: boolean }).gone && (e as { userId: string }).userId === viewer.id)).toHaveLength(2);
      expect(streams.stats.presence).toBe(1);
      // the removed user cannot reopen it and gets no further events
      expect(await httpOf(syncCtl.stream(viewer, wsId))).toMatchObject({ status: 404 });
      // leaving works the same
      const mine2 = open(editor);
      await team.removeMember(editor.id, teamId, editor.id);
      expect(streams.stats.userConnections).toBe(0);
      void mine2;
      sub.unsubscribe();
      watcher.sub.unsubscribe();
      mine.sub.unsubscribe();
    });

    it('a viewer may announce presence; a personal workspace answers 404', async () => {
      const v = open(viewer);
      await syncCtl.presence(viewer, { workspaceId: wsId, connectionId: v.id, rowId: reqId });
      v.sub.unsubscribe();
      const pw = await prisma.workspace.create({ data: { name: 'p', ownerUserId: owner.id } });
      expect(await httpOf(syncCtl.presence(owner, { workspaceId: pw.id, connectionId: randomUUID(), rowId: null }))).toMatchObject({ status: 404 });
    });

    it('presence of an unknown row is announced as no row', async () => {
      const a = open(editor);
      const b = open(viewer);
      await syncCtl.presence(editor, { workspaceId: wsId, connectionId: a.id, rowId: randomUUID() });
      expect(b.events.at(-1)).toMatchObject({ type: 'presence', rowId: null });
      a.sub.unsubscribe();
      b.sub.unsubscribe();
    });

    it('comments never enter the sync pull or push payload', async () => {
      await post(editor, 'not in sync');
      const pulled = await sync.pull(wsId, '0');
      expect(JSON.stringify(pulled)).not.toContain('not in sync');
      expect(Object.keys(pulled)).not.toContain('comments');
    });
  });
});
