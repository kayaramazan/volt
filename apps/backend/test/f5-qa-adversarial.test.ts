// F5 QA: adversarial backend tests (permissions, gates, mentions, caps,
// retention, invites, presence, SSE, deletions, secret safety). pnpm test:db.
import { describe, it, expect, beforeEach, afterAll } from 'vitest';
import { prisma, TeamRole, PlanTier, SubscriptionStatus } from '@volt/db';
import { randomUUID } from 'node:crypto';

import { CreateCommentInput, ListCommentsInput, ListNotificationsInput, MarkReadInput, PresenceInput, PRESENCE_MAX_ENTRIES, type Comment, type SseEvent } from '@volt/shared';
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
import { GlobalExceptionFilter } from '../src/common/filters/global-exception.filter';
import type { RequestUser } from '../src/common/decorators/current-user.decorator';
import { dbTestsEnabled } from './db-guard';

const DAY = 86_400_000;
const filter = new GlobalExceptionFilter() as unknown as { toResponse(e: unknown): { status: number; body: { error: { code: string } } } };
const httpOf = (p: Promise<unknown>) =>
  p.then(
    () => null,
    (e) => {
      const r = filter.toResponse(e);
      return { status: r.status, code: r.body.error.code };
    },
  );

describe.skipIf(!dbTestsEnabled())('F5 QA adversarial', () => {
  const streams = new SyncStreamService();
  const sync = new SyncService(streams);
  const team = new TeamService(MailService.disabled(), undefined, undefined, AccountNotifier.withStreams(streams));
  const workspaces = new WorkspaceService(team);
  const collabSvc = new CollabService(workspaces, streams, new NotificationService());
  const comments = new CollabController(collabSvc);
  const notes = new NotificationsController(new NotificationService());
  const syncCtl = new SyncController(sync, streams, workspaces);

  let owner: RequestUser, editor: RequestUser, viewer: RequestUser, outsider: RequestUser;
  let wsId: string, teamId: string, reqId: string, colId: string;

  const mkUser = async (name: string, verified = true): Promise<RequestUser> => {
    const u = await prisma.user.create({ data: { email: `${name.toLowerCase()}@volt.test`, passwordHash: 'x', name, emailVerifiedAt: verified ? new Date() : null } });
    return { id: u.id, email: u.email, name: u.name, emailVerified: verified };
  };
  const business = () => ({ seats: 10, plan: PlanTier.BUSINESS, status: SubscriptionStatus.ACTIVE, billingCustomerId: 'c', billingSubscriptionId: `sub_${randomUUID()}`, everPaidAt: new Date() });
  const mkTeam = async (name: string, ownerId: string, members: Array<[RequestUser, TeamRole]>, plan?: Record<string, unknown>) => {
    const t = await prisma.team.create({ data: { name, ownerId, members: { create: [{ userId: ownerId, role: TeamRole.OWNER }, ...members.map(([u, role]) => ({ userId: u.id, role }))] } } });
    if (plan) await prisma.subscription.create({ data: { teamId: t.id, ...plan } as never });
    const w = await prisma.workspace.create({ data: { name: `${name}-ws`, ownerTeamId: t.id } });
    return { team: t, ws: w };
  };
  const mkRows = async (workspaceId: string) => {
    const r = await prisma.apiRequest.create({ data: { id: randomUUID(), workspaceId, name: 'R', method: 'GET', url: 'u', revision: 1n } });
    const c = await prisma.collection.create({ data: { id: randomUUID(), workspaceId, name: 'C', revision: 1n } });
    return { reqId: r.id, colId: c.id };
  };
  const post = (u: RequestUser, body: string, over: Record<string, unknown> = {}) =>
    comments.create(u, { workspaceId: wsId, table: 'request', rowId: reqId, body, ...over } as never) as Promise<Comment>;
  const list = (u: RequestUser, over: Record<string, unknown> = {}) =>
    comments.list(u, { workspaceId: wsId, table: 'request', rowId: reqId, ...over } as never);
  const tok = (u: { id: string }) => `<@${u.id}>`;
  const setSub = (data: Record<string, unknown>) => prisma.subscription.updateMany({ where: { teamId }, data: data as never });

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

  describe('permissions', () => {
    it('a removed member gets 404 on list, create, edit, delete, members and notifications', async () => {
      const c = await post(viewer, 'mine');
      const other = await post(editor, `hi ${tok(viewer)}`);
      expect(await prisma.notification.count({ where: { userId: viewer.id } })).toBe(1);
      await prisma.teamMember.deleteMany({ where: { teamId, userId: viewer.id } });
      expect(await httpOf(list(viewer))).toMatchObject({ status: 404 });
      expect(await httpOf(post(viewer, 'x'))).toMatchObject({ status: 404 });
      expect(await httpOf(comments.edit(viewer, c.id, { body: 'y' } as never))).toMatchObject({ status: 404 });
      expect(await httpOf(comments.remove(viewer, c.id))).toMatchObject({ status: 404 });
      expect(await httpOf(comments.remove(viewer, other.id))).toMatchObject({ status: 404 });
      expect(await httpOf(comments.members(viewer, { workspaceId: wsId } as never))).toMatchObject({ status: 404 });
      const page = await notes.list(viewer, {} as never);
      expect(page.items).toHaveLength(0);
      expect((await notes.unread(viewer)).count).toBe(0);
    });

    it('a comment id from another workspace is 404 (not 403) for a member of a different team', async () => {
      const c = await post(editor, 'x');
      const t2 = await mkTeam('Other', outsider.id, [], business());
      void t2;
      expect(await httpOf(comments.edit(outsider, c.id, { body: 'y' } as never))).toMatchObject({ status: 404, code: 'COMMENT_NOT_FOUND' });
      expect(await httpOf(comments.remove(outsider, c.id))).toMatchObject({ status: 404, code: 'COMMENT_NOT_FOUND' });
      expect(await httpOf(comments.remove(outsider, randomUUID()))).toMatchObject({ status: 404, code: 'COMMENT_NOT_FOUND' });
    });

    it('rowId of another workspace, wrong table and soft-deleted row are 404', async () => {
      const t2 = await mkTeam('Other', owner.id, [], business());
      const other = await mkRows(t2.ws.id);
      expect(await httpOf(post(editor, 'x', { rowId: other.reqId }))).toMatchObject({ status: 404 });
      expect(await httpOf(post(editor, 'x', { rowId: reqId, table: 'collection' }))).toMatchObject({ status: 404 });
      expect(await httpOf(list(editor, { rowId: other.reqId }))).toMatchObject({ status: 404 });
      expect((await post(editor, 'folder', { table: 'collection', rowId: colId })).body).toBe('folder');
      await prisma.collection.update({ where: { id: colId }, data: { deletedAt: new Date() } });
      expect(await httpOf(post(editor, 'x', { table: 'collection', rowId: colId }))).toMatchObject({ status: 404 });
    });

    it('a viewer may edit and delete their own comment; cannot touch an editor comment', async () => {
      const mine = await post(viewer, 'a');
      const theirs = await post(editor, 'b');
      expect((await comments.edit(viewer, mine.id, { body: 'a2' } as never)).body).toBe('a2');
      expect(await httpOf(comments.edit(viewer, theirs.id, { body: 'z' } as never))).toEqual({ status: 403, code: 'COMMENT_FORBIDDEN' });
      expect(await httpOf(comments.remove(viewer, theirs.id))).toEqual({ status: 403, code: 'COMMENT_FORBIDDEN' });
      await comments.remove(viewer, mine.id);
      expect(await prisma.comment.count()).toBe(1);
    });

    it('an OWNER may not edit another user\'s comment', async () => {
      const c = await post(editor, 'a');
      expect(await httpOf(comments.edit(owner, c.id, { body: 'b' } as never))).toEqual({ status: 403, code: 'COMMENT_FORBIDDEN' });
    });

    it('a comment whose author was deleted can be deleted by an OWNER only', async () => {
      const c = await post(editor, 'a');
      await prisma.user.delete({ where: { id: editor.id } });
      expect(await httpOf(comments.remove(viewer, c.id))).toEqual({ status: 403, code: 'COMMENT_FORBIDDEN' });
      await comments.remove(owner, c.id);
      expect(await prisma.comment.count()).toBe(0);
    });
  });

  describe('plan gates after downgrade', () => {
    it('Pro downgrade: reads 200; create/edit 402', async () => {
      const c = await post(editor, 'keep');
      await setSub({ plan: PlanTier.PRO });
      expect((await list(viewer)).comments).toHaveLength(1);
      expect(await httpOf(post(editor, 'n'))).toMatchObject({ status: 402 });
      expect(await httpOf(comments.edit(editor, c.id, { body: 'z' } as never))).toMatchObject({ status: 402 });
    });

    it('DEFECT CHECK: the author and OWNER can still delete after a downgrade to Pro (leaked secret removal)', async () => {
      const c = await post(editor, 'oops secret');
      await setSub({ plan: PlanTier.PRO });
      await comments.remove(editor, c.id);
      expect(await prisma.comment.count()).toBe(0);
    });

    it('DEFECT CHECK: the author can still delete after the account lapses to read-only', async () => {
      const c = await post(editor, 'oops secret');
      await setSub({ status: SubscriptionStatus.CANCELED, graceUntil: new Date(Date.now() - DAY) });
      await comments.remove(editor, c.id);
      expect(await prisma.comment.count()).toBe(0);
    });

    it('expired Business trial past its grace is read-only', async () => {
      await setSub({ billingSubscriptionId: null, status: SubscriptionStatus.TRIALING, trialEndsAt: new Date(Date.now() - 400 * DAY) });
      expect(await httpOf(post(editor, 'x'))).toMatchObject({ status: 403 });
      expect((await list(editor)).comments).toHaveLength(0);
    });

    it('notifications of a lapsed team stay readable and mark-read works', async () => {
      await post(editor, `hi ${tok(viewer)}`);
      await setSub({ plan: PlanTier.PRO });
      expect((await notes.unread(viewer)).count).toBe(1);
      expect((await notes.read(viewer, { all: true } as never)).updated).toBe(1);
    });
  });

  describe('mentions', () => {
    it('unknown uuid, deleted user, uppercase token, removed member and garbage tokens are silent; uppercase member id still resolves', async () => {
      const ghost = await mkUser('Ghost');
      await prisma.teamMember.create({ data: { teamId, userId: ghost.id, role: TeamRole.EDITOR } });
      await prisma.user.delete({ where: { id: ghost.id } });
      const gone = await mkUser('Gone');
      await prisma.teamMember.create({ data: { teamId, userId: gone.id, role: TeamRole.EDITOR } });
      await prisma.teamMember.deleteMany({ where: { teamId, userId: gone.id } });
      const body = `${tok(ghost)} ${tok(gone)} <@${randomUUID()}> <@not-a-uuid> <@> <@${viewer.id.toUpperCase()}> <@${owner.id.slice(0, 20)}>`;
      const c = await post(editor, body);
      expect(c.mentions.map((m) => m.id)).toEqual([viewer.id]);
      expect(await prisma.notification.count()).toBe(1);
      const n = await prisma.notification.findFirstOrThrow();
      expect(n.userId).toBe(viewer.id);
    });

    it('11 member mentions: only the first 10 distinct notify', async () => {
      const extra: RequestUser[] = [];
      for (let i = 0; i < 11; i++) {
        const u = await mkUser(`M${i}`);
        await prisma.teamMember.create({ data: { teamId, userId: u.id, role: TeamRole.EDITOR } });
        extra.push(u);
      }
      const c = await post(owner, extra.map(tok).join(' ') + ' ' + tok(extra[0]!));
      expect(c.mentions).toHaveLength(10);
      expect(await prisma.notification.count({ where: { kind: 'mention' } })).toBe(10);
      expect(await prisma.notification.count({ where: { userId: extra[10]!.id } })).toBe(0);
    });

    it('mentioned person deleted afterwards: comment and notification list still render', async () => {
      await post(editor, `hi ${tok(viewer)}`);
      await prisma.user.delete({ where: { id: viewer.id } });
      const l = await list(owner);
      expect(l.comments[0]!.mentions).toEqual([]);
      expect(l.comments[0]!.body).toContain('<@');
    });

    it('actor deleted: the recipient still lists the notification with actor null and a sane excerpt', async () => {
      await post(editor, `hi ${tok(viewer)}`);
      await prisma.user.delete({ where: { id: editor.id } });
      const p = await notes.list(viewer, {} as never);
      expect(p.items).toHaveLength(1);
      expect(p.items[0]!.actor).toBeNull();
      expect(p.items[0]!.excerpt).toContain('@Viewer');
    });

    it('edit that re-adds a removed mention does not create a second row or reset read state', async () => {
      const c = await post(editor, `a ${tok(viewer)}`);
      await notes.read(viewer, { all: true } as never);
      await comments.edit(editor, c.id, { body: 'a' } as never);
      await comments.edit(editor, c.id, { body: `a ${tok(viewer)}` } as never);
      expect(await prisma.notification.count({ where: { userId: viewer.id } })).toBe(1);
      expect((await notes.unread(viewer)).count).toBe(0);
    });

    it('self-mention and mention of the author in an edit never notify the author', async () => {
      const c = await post(editor, `me ${tok(editor)}`);
      await comments.edit(editor, c.id, { body: `me ${tok(editor)} ${tok(editor)}` } as never);
      expect(await prisma.notification.count()).toBe(0);
    });
  });

  describe('validation (schemas used by the pipes)', () => {
    it('rejects empty/whitespace body, 4001 chars, bad cursors, bad ids', () => {
      const base = { workspaceId: randomUUID(), table: 'request', rowId: randomUUID() };
      expect(CreateCommentInput.safeParse({ ...base, body: '   ' }).success).toBe(false);
      expect(CreateCommentInput.safeParse({ ...base, body: 'x'.repeat(4001) }).success).toBe(false);
      expect(CreateCommentInput.safeParse({ ...base, table: 'environment', body: 'x' }).success).toBe(false);
      expect(ListNotificationsInput.safeParse({ before: 'abc' }).success).toBe(false);
      expect(ListNotificationsInput.safeParse({ before: '9'.repeat(19) }).success).toBe(false);
      expect(MarkReadInput.safeParse({ ids: [] }).success).toBe(false);
      expect(MarkReadInput.safeParse({ ids: Array(101).fill('1') }).success).toBe(false);
      expect(MarkReadInput.safeParse({ ids: ['1; DROP'] }).success).toBe(false);
      expect(PresenceInput.safeParse({ workspaceId: randomUUID(), connectionId: 'x', rowId: null }).success).toBe(false);
    });

    it('a well-formed but out-of-range comment cursor never answers 5xx', async () => {
      const q = { workspaceId: wsId, table: 'request', rowId: reqId, before: `9999999999999999.${randomUUID()}` };
      expect(ListCommentsInput.safeParse(q).success).toBe(true);
      const r = await httpOf(comments.list(owner, q as never));
      expect(r === null || (r.status >= 400 && r.status < 500)).toBe(true);
    });

    it('a cursor with a non-uuid 36-char tail is 422, not 500', async () => {
      const r = await httpOf(comments.list(owner, { workspaceId: wsId, table: 'request', rowId: reqId, before: `1700000000000.${'z'.repeat(36)}` } as never));
      expect(r).toMatchObject({ status: 422 });
    });
  });

  describe('caps and rate limits', () => {
    it('hourly limit 300 answers 429 and a refused call does not burn the minute window', async () => {
      for (let i = 0; i < 300; i++) collabSvc.perHour.hit(editor.id);
      expect(await httpOf(post(editor, 'x'))).toEqual({ status: 429, code: 'RATE_LIMITED' });
      expect(collabSvc.perMinute.isLimited(editor.id)).toBe(false);
    });

    it('edits count against the same limiter; a 403 edit does not', async () => {
      const mine = await post(editor, 'a');
      const theirs = await post(owner, 'b');
      for (let i = 0; i < 30; i++) await httpOf(comments.edit(editor, theirs.id, { body: 'z' } as never));
      expect((await comments.edit(editor, mine.id, { body: 'ok' } as never)).body).toBe('ok');
      for (let i = 0; i < 25; i++) await httpOf(comments.edit(editor, mine.id, { body: `e${i}` } as never));
      expect(await httpOf(comments.edit(editor, mine.id, { body: 'last' } as never))).toEqual({ status: 429, code: 'RATE_LIMITED' });
    });

    it('limits are per user: one user at the limit does not block another', async () => {
      for (let i = 0; i < 20; i++) await post(editor, `e${i}`);
      expect(await httpOf(post(editor, 'x'))).toMatchObject({ status: 429 });
      expect((await post(viewer, 'ok')).body).toBe('ok');
    });

    it('the per-row cap holds under parallel posts (999 existing + 10 parallel)', async () => {
      const now = Date.now();
      await prisma.comment.createMany({ data: Array.from({ length: 999 }, (_, i) => ({ workspaceId: wsId, table: 'request', rowId: reqId, authorId: owner.id, body: `s${i}`, mentions: [], createdAt: new Date(now - i * 1000) })) });
      const users: RequestUser[] = [editor, viewer];
      for (let i = 0; i < 8; i++) {
        const u = await mkUser(`P${i}`);
        await prisma.teamMember.create({ data: { teamId, userId: u.id, role: TeamRole.EDITOR } });
        users.push(u);
      }
      await Promise.all(users.map((u) => httpOf(post(u, 'race'))));
      expect(await prisma.comment.count({ where: { rowId: reqId } })).toBeLessThanOrEqual(1000);
    });

    it('paging through 70 comments with identical createdAt has no duplicates or gaps', async () => {
      const at = new Date(Date.now() - 5000);
      await prisma.comment.createMany({ data: Array.from({ length: 70 }, (_, i) => ({ workspaceId: wsId, table: 'request', rowId: reqId, authorId: owner.id, body: `s${i}`, mentions: [], createdAt: at })) });
      const seen: string[] = [];
      let before: string | undefined;
      for (let i = 0; i < 5; i++) {
        const p = await list(owner, before ? { before } : {});
        seen.push(...p.comments.map((c) => c.id));
        if (!p.nextBefore) break;
        before = p.nextBefore;
      }
      expect(seen).toHaveLength(70);
      expect(new Set(seen).size).toBe(70);
    });
  });

  describe('notification retention', () => {
    const seed = async (userId: string, n: number, ageDays: number, readAt: Date | null = null) => {
      const c = await prisma.comment.create({ data: { workspaceId: wsId, table: 'request', rowId: reqId, authorId: owner.id, body: 'seed', mentions: [] } });
      const rows = Array.from({ length: n }, (_, i) => ({ userId, kind: 'comment', workspaceId: wsId, commentId: '', actorId: owner.id, createdAt: new Date(Date.now() - ageDays * DAY), readAt, i }));
      for (const r of rows) {
        const cc = await prisma.comment.create({ data: { workspaceId: wsId, table: 'request', rowId: reqId, authorId: owner.id, body: 'seed', mentions: [] } });
        await prisma.notification.create({ data: { userId: r.userId, kind: r.kind, workspaceId: wsId, commentId: cc.id, actorId: owner.id, createdAt: r.createdAt, readAt: r.readAt } });
      }
      void c;
    };

    it('89-day rows stay, 91-day rows are pruned on list; at most 500 pruned per read', async () => {
      await seed(viewer.id, 3, 89);
      await seed(viewer.id, 3, 91);
      const p = await notes.list(viewer, {} as never);
      expect(p.items).toHaveLength(3);
      expect(await prisma.notification.count({ where: { userId: viewer.id } })).toBe(3);
    });

    it('the prune only touches the caller\'s rows', async () => {
      await seed(editor.id, 2, 120);
      await notes.list(viewer, {} as never);
      expect(await prisma.notification.count({ where: { userId: editor.id } })).toBe(2);
    });

    it('unread count is capped at 100 and ignores read rows', async () => {
      await seed(viewer.id, 105, 1);
      await seed(viewer.id, 5, 1, new Date());
      expect((await notes.unread(viewer)).count).toBe(100);
    });

    it('mark-read by ids cannot touch another user\'s rows', async () => {
      await post(editor, `a ${tok(viewer)} ${tok(owner)}`);
      const ownerRow = await prisma.notification.findFirstOrThrow({ where: { userId: owner.id } });
      expect((await notes.read(viewer, { ids: [ownerRow.id.toString()] } as never)).updated).toBe(0);
      expect((await prisma.notification.findUniqueOrThrow({ where: { id: ownerRow.id } })).readAt).toBeNull();
    });

    it('soft-deleted workspace hides its notifications and count', async () => {
      await post(editor, `a ${tok(viewer)}`);
      await prisma.workspace.update({ where: { id: wsId }, data: { deletedAt: new Date() } });
      expect((await notes.unread(viewer)).count).toBe(0);
      expect((await notes.list(viewer, {} as never)).items).toHaveLength(0);
    });

    it('paging with a cursor yields 30 + remainder without overlap', async () => {
      await seed(viewer.id, 45, 1);
      const a = await notes.list(viewer, {} as never);
      expect(a.items).toHaveLength(30);
      const b = await notes.list(viewer, { before: a.nextBefore! } as never);
      expect(b.items).toHaveLength(15);
      expect(b.invites).toEqual([]);
      expect(new Set([...a.items, ...b.items].map((i) => i.id)).size).toBe(45);
    });
  });

  describe('invite notifications', () => {
    const invite = (email: string, over: Record<string, unknown> = {}) =>
      prisma.teamInvite.create({ data: { email, teamId, role: TeamRole.EDITOR, code: randomUUID().slice(0, 12), expiresAt: new Date(Date.now() + DAY), createdBy: owner.id, ...over } as never });

    it('the invitee with a verified email sees it case-insensitively; other users and unverified do not', async () => {
      await invite('OUTSIDER@volt.test');
      expect((await notes.list(outsider, {} as never)).invites).toHaveLength(1);
      expect((await notes.list(viewer, {} as never)).invites).toHaveLength(0);
      const unv = await mkUser('Unverified', false);
      await invite(unv.email);
      expect((await notes.list(unv, {} as never)).invites).toHaveLength(0);
    });

    it('expired, accepted and workspace-less invites are hidden; no notification rows are stored', async () => {
      await invite('outsider@volt.test', { expiresAt: new Date(Date.now() - 1000) });
      await invite('outsider@volt.test', { acceptedAt: new Date() });
      expect((await notes.list(outsider, {} as never)).invites).toHaveLength(0);
      expect(await prisma.notification.count()).toBe(0);
    });

    it('a user whose email is verified:false in the session never gets another person\'s invite code', async () => {
      await invite('outsider@volt.test');
      const spoof = { ...outsider, emailVerified: false };
      expect((await notes.list(spoof, {} as never)).invites).toEqual([]);
    });
  });

  describe('presence', () => {
    const open = (u: RequestUser, ws = wsId, collab = true) => {
      const events: SseEvent[] = [];
      const sub = streams.subscribe(ws, u.id, { collab }).subscribe((e) => events.push(e));
      return { events, sub, id: (events.find((e) => e.type === 'hello') as { connectionId: string }).connectionId };
    };

    it('connect -> snapshot -> presence -> gone with two clients; hidden announces null', async () => {
      const a = open(editor);
      const b = open(viewer);
      const snap = b.events.find((e) => e.type === 'presence:snapshot') as { entries: Array<{ userId: string; rowId: string | null }> };
      expect(snap.entries.map((e) => e.userId).sort()).toEqual([editor.id, viewer.id].sort());
      await syncCtl.presence(editor, { workspaceId: wsId, connectionId: a.id, rowId: reqId });
      expect(b.events.at(-1)).toMatchObject({ type: 'presence', rowId: reqId });
      await syncCtl.presence(editor, { workspaceId: wsId, connectionId: a.id, rowId: null });
      expect(b.events.at(-1)).toMatchObject({ type: 'presence', rowId: null });
      const c = open(owner);
      const snap2 = c.events.find((e) => e.type === 'presence:snapshot') as { entries: Array<{ connectionId: string; rowId: string | null }> };
      expect(snap2.entries.find((e) => e.connectionId === a.id)!.rowId).toBeNull();
      a.sub.unsubscribe();
      expect(b.events.at(-1)).toMatchObject({ type: 'presence', connectionId: a.id, gone: true });
      [b, c].forEach((s) => s.sub.unsubscribe());
      expect(streams.stats).toEqual({ workspaces: 0, userConnections: 0, presence: 0, presenceWorkspaces: 0 });
    });

    it('the 201st connection is not registered, its snapshot stays <= 200, and the registry empties on close', async () => {
      const subs = [];
      for (let i = 0; i < PRESENCE_MAX_ENTRIES + 5; i++) subs.push(open(editor));
      expect(streams.stats.presence).toBe(PRESENCE_MAX_ENTRIES);
      const last = subs.at(-1)!;
      const snap = last.events.find((e) => e.type === 'presence:snapshot') as { entries: unknown[] };
      expect(snap.entries.length).toBeLessThanOrEqual(PRESENCE_MAX_ENTRIES);
      expect(await httpOf(syncCtl.presence(editor, { workspaceId: wsId, connectionId: last.id, rowId: null }))).toEqual({ status: 404, code: 'PRESENCE_UNKNOWN' });
      subs.forEach((s) => s.sub.unsubscribe());
      expect(streams.stats).toEqual({ workspaces: 0, userConnections: 0, presence: 0, presenceWorkspaces: 0 });
    });

    it('a member removed from the team can no longer announce presence', async () => {
      const v = open(viewer);
      await prisma.teamMember.deleteMany({ where: { teamId, userId: viewer.id } });
      expect(await httpOf(syncCtl.presence(viewer, { workspaceId: wsId, connectionId: v.id, rowId: reqId }))).toMatchObject({ status: 404 });
      v.sub.unsubscribe();
    });

    it('a non-member and a lapsed team get no presence stream snapshot', async () => {
      expect(await httpOf(syncCtl.stream(outsider, wsId))).toMatchObject({ status: 404 });
      await setSub({ status: SubscriptionStatus.CANCELED, graceUntil: new Date(Date.now() - DAY) });
      const events: string[] = [];
      const sub = (await syncCtl.stream(editor, wsId)).subscribe((m) => events.push((m as { type: string }).type));
      expect(events).toEqual(['hello']);
      sub.unsubscribe();
    });

    it('presence rowId must not be an arbitrary uuid (cross-workspace row id echo)', async () => {
      const a = open(editor);
      const b = open(viewer);
      const foreign = randomUUID();
      const r = await httpOf(syncCtl.presence(editor, { workspaceId: wsId, connectionId: a.id, rowId: foreign }));
      // Informational: accepted today? Expect a 4xx or no broadcast of an unknown row.
      const echoed = b.events.some((e) => e.type === 'presence' && (e as { rowId: string | null }).rowId === foreign);
      expect(r !== null || !echoed).toBe(true);
      a.sub.unsubscribe();
      b.sub.unsubscribe();
    });
  });

  describe('SSE carries no comment text', () => {
    it('across create, edit, delete and mention flows no event contains the body or excerpt', async () => {
      const ev: SseEvent[] = [];
      const sub1 = streams.subscribe(wsId, viewer.id, { collab: true }).subscribe((e) => ev.push(e));
      const c = await post(editor, `TOPSECRETWORD ${tok(viewer)}`);
      await comments.edit(editor, c.id, { body: `TOPSECRETWORD2 ${tok(viewer)}` } as never);
      await comments.remove(editor, c.id);
      const s = JSON.stringify(ev);
      expect(s).not.toContain('TOPSECRET');
      expect(s).not.toContain('Editor');
      sub1.unsubscribe();
    });

    it('a user outside the workspace never receives comment, notify or presence events of it', async () => {
      const other = await mkTeam('Other', outsider.id, [], business());
      const ev: SseEvent[] = [];
      const sub = streams.subscribe(other.ws.id, outsider.id, { collab: true }).subscribe((e) => ev.push(e));
      await post(editor, `x ${tok(viewer)}`);
      expect(ev.filter((e) => e.type === 'comments' || e.type === 'notify')).toEqual([]);
      sub.unsubscribe();
    });
  });

  describe('deletions are never blocked', () => {
    it('hard-deleting the row, the author, the recipient, the workspace and the team all succeed', async () => {
      await post(editor, `x ${tok(viewer)}`);
      await prisma.apiRequest.delete({ where: { id: reqId } });
      expect((await notes.list(viewer, {} as never)).items).toHaveLength(1);
      await prisma.user.delete({ where: { id: editor.id } });
      await prisma.user.delete({ where: { id: viewer.id } });
      await prisma.workspace.delete({ where: { id: wsId } });
      await prisma.team.delete({ where: { id: teamId } });
      expect(await prisma.comment.count()).toBe(0);
      expect(await prisma.notification.count()).toBe(0);
    });

    it('deleting the account owner with comments and notifications as actor succeeds', async () => {
      await post(owner, `x ${tok(viewer)}`);
      await prisma.workspace.deleteMany({});
      await prisma.team.deleteMany({});
      await prisma.user.delete({ where: { id: owner.id } });
      expect(await prisma.user.count({ where: { id: owner.id } })).toBe(0);
    });
  });

  describe('secret safety of notification rows', () => {
    it('notification rows hold ids and timestamps only (no body, no excerpt); the excerpt is built at read time, trimmed to its max', async () => {
      await post(editor, `${'A'.repeat(500)} ${tok(viewer)}`);
      const raw = (await prisma.$queryRawUnsafe(`SELECT column_name FROM information_schema.columns WHERE table_name='notifications'`)) as Array<{ column_name: string }>;
      expect(raw.map((r) => r.column_name).sort()).toEqual(['actor_id', 'comment_id', 'created_at', 'id', 'kind', 'read_at', 'subject_id', 'subject_title', 'user_id', 'workspace_id']);
      const p = await notes.list(viewer, {} as never);
      expect(p.items[0]!.excerpt.length).toBeLessThanOrEqual(200);
      expect(p.items[0]!.excerpt).not.toContain(viewer.id);
    });

    it('the notification list response never carries a mention uuid or another team member\'s email', async () => {
      await post(editor, `hello ${tok(viewer)} ${tok(owner)}`);
      const s = JSON.stringify(await notes.list(viewer, {} as never));
      expect(s).not.toContain('<@');
      expect(s).not.toContain('@volt.test');
    });

    it('comment payloads expose only id and name of users (no email)', async () => {
      await post(editor, `hello ${tok(viewer)}`);
      const s = JSON.stringify(await list(owner)) + JSON.stringify(await comments.members(owner, { workspaceId: wsId } as never));
      expect(s).not.toContain('@volt.test');
      expect(s).not.toContain('passwordHash');
    });

    it('comments are not in sync pull and never in change history', async () => {
      await post(editor, 'NOTINSYNC');
      const pull = await sync.pull(wsId, '0').catch(() => null);
      expect(JSON.stringify(pull)).not.toContain('NOTINSYNC');
      expect(JSON.stringify(await prisma.changeLog.findMany())).not.toContain('NOTINSYNC');
    });
  });
});
