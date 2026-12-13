// F6-04 published docs + F6 share flags (docs/decisions/F6.md): preview and
// publish rules, caps, redaction, the public page headers, downgrade and
// unpublish. DB-backed: only runs under `pnpm test:db`.
import { describe, it, expect, beforeEach, afterAll, beforeAll } from 'vitest';
import { Test } from '@nestjs/testing';
import type { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { prisma, PlanTier, SubscriptionStatus, TeamRole } from '@volt/db';
import { randomUUID } from 'node:crypto';

import { DocsService, SLUG_RE } from '../src/docs/docs.service';
import { DocsPublicController, DOCS_PAGE_CSP } from '../src/docs/docs.controller';
import { WorkspaceService } from '../src/workspace/workspace.service';
import { TeamService } from '../src/team/team.service';
import { MailService } from '../src/mail/mail.service';
import { AppError } from '../src/common/app.error';
import { FixedWindowLimiter } from '../src/common/rate-limit';
import type { RequestUser } from '../src/common/decorators/current-user.decorator';
import { dbTestsEnabled } from './db-guard';

const errOf = (p: Promise<unknown>) =>
  p.then(
    () => null,
    (e) => (e instanceof AppError ? { code: e.code as string, status: e.status, extra: e.extra } : { code: String((e as Error).message), status: 500, extra: undefined }),
  );

describe.skipIf(!dbTestsEnabled())('F6-04 published docs', () => {
  const workspaces = new WorkspaceService(new TeamService(MailService.disabled()));
  let docs: DocsService;

  let pro: RequestUser; // personal Pro account
  let free: RequestUser;
  let owner: RequestUser; // team OWNER (Business)
  let editor: RequestUser;
  let proWs: string;
  let freeWs: string;
  let teamWs: string;
  let teamId: string;

  const mkUser = async (name: string): Promise<RequestUser> => {
    const u = await prisma.user.create({ data: { email: `${name.toLowerCase()}@volt.test`, passwordHash: 'x', name } });
    return { id: u.id, email: u.email, name: u.name };
  };
  const sub = (over: Record<string, unknown>) => ({ plan: PlanTier.PRO, status: SubscriptionStatus.ACTIVE, billingCustomerId: 'c', billingSubscriptionId: `sub_${randomUUID()}`, everPaidAt: new Date(), ...over });
  const mkCol = async (workspaceId: string, name: string, parentId: string | null = null, description = '') => {
    const id = randomUUID();
    await prisma.collection.create({ data: { id, workspaceId, parentId, name, description, revision: 1n } });
    return id;
  };
  const mkReq = async (workspaceId: string, collectionId: string | null, data: Record<string, unknown> = {}) => {
    const id = randomUUID();
    await prisma.apiRequest.create({ data: { id, workspaceId, collectionId, name: 'R', method: 'GET', url: 'https://api.test/x', revision: 1n, ...data } as never });
    return id;
  };
  const publish = (u: RequestUser, workspaceId: string, collectionId: string, bodies = false) =>
    docs.publish(u.id, { workspaceId, collectionId, options: { bodies } });
  const preview = (u: RequestUser, workspaceId: string, collectionId: string, bodies = false) =>
    docs.preview(u.id, { workspaceId, collectionId, options: { bodies } });
  const stored = (collectionId: string) => prisma.publishedDoc.findFirstOrThrow({ where: { collectionId } });

  beforeEach(async () => {
    docs = new DocsService(workspaces); // fresh limiter per test
    await prisma.$executeRawUnsafe('TRUNCATE users, teams, workspaces, organizations, subscriptions, audit_log CASCADE');
    pro = await mkUser('Pro');
    free = await mkUser('Free');
    owner = await mkUser('Owner');
    editor = await mkUser('Editor');
    await prisma.subscription.create({ data: { userId: pro.id, ...sub({}) } as never });
    proWs = (await prisma.workspace.create({ data: { name: 'p', ownerUserId: pro.id } })).id;
    freeWs = (await prisma.workspace.create({ data: { name: 'f', ownerUserId: free.id } })).id;
    const t = await prisma.team.create({
      data: { name: 'Biz', ownerId: owner.id, members: { create: [{ userId: owner.id, role: TeamRole.OWNER }, { userId: editor.id, role: TeamRole.EDITOR }] } },
    });
    teamId = t.id;
    await prisma.subscription.create({ data: { teamId, ...sub({ plan: PlanTier.BUSINESS, seats: 10 }) } as never });
    teamWs = (await prisma.workspace.create({ data: { name: 'ws', ownerTeamId: teamId } })).id;
  });
  afterAll(async () => {
    await prisma.$disconnect();
  });

  describe('share flags in GET /api/workspaces', () => {
    it('reports what each plan allows, with no extra fields leaking', async () => {
      const p = await workspaces.list(pro.id);
      expect(p.personal[0]!.share).toEqual({ publish: true, folderAcl: false, forks: false });
      const f = await workspaces.list(free.id);
      expect(f.personal[0]!.share).toEqual({ publish: false, folderAcl: false, forks: false });
      const o = await workspaces.list(owner.id);
      expect(o.team[0]!.share).toEqual({ publish: true, folderAcl: true, forks: true });
    });

    it('a legacy team has no publishing and no folder permissions', async () => {
      await prisma.subscription.updateMany({ where: { teamId }, data: { plan: PlanTier.PRO } });
      const o = await workspaces.list(owner.id);
      expect(o.team[0]!.share).toEqual({ publish: false, folderAcl: false, forks: false });
    });
  });

  describe('rules', () => {
    it('Free cannot preview or publish (402); Pro and Business can', async () => {
      const c = await mkCol(freeWs, 'Docs');
      expect(await errOf(publish(free, freeWs, c))).toMatchObject({ code: 'PLAN_LIMIT_EXCEEDED', status: 402 });
      expect(await errOf(preview(free, freeWs, c))).toMatchObject({ code: 'PLAN_LIMIT_EXCEEDED', status: 402 });
      expect(await prisma.publishedDoc.count()).toBe(0);
      const pc = await mkCol(proWs, 'Docs');
      expect((await publish(pro, proWs, pc)).slug).toMatch(SLUG_RE);
      const tc = await mkCol(teamWs, 'Docs');
      expect((await publish(owner, teamWs, tc)).path).toMatch(/^\/d\/[A-Za-z0-9_-]{22}$/);
    });

    it('in a team workspace only the OWNER publishes, unpublishes and previews (an editor gets 403, a stranger 404)', async () => {
      const c = await mkCol(teamWs, 'Docs');
      expect(await errOf(publish(editor, teamWs, c))).toMatchObject({ code: 'TEAM_VIEWER_READ_ONLY', status: 403 });
      expect(await errOf(preview(editor, teamWs, c))).toMatchObject({ status: 403 });
      expect(await errOf(docs.unpublish(editor.id, teamWs, c))).toMatchObject({ status: 403 });
      expect(await errOf(publish(free, teamWs, c))).toMatchObject({ code: 'WORKSPACE_NOT_FOUND', status: 404 });
      await publish(owner, teamWs, c);
      expect(await errOf(docs.unpublish(editor.id, teamWs, c))).toMatchObject({ status: 403 });
      expect(await prisma.publishedDoc.count()).toBe(1);
      // any member may see the links
      expect((await docs.list(editor.id, teamWs)).items).toHaveLength(1);
      expect(await errOf(docs.list(free.id, teamWs))).toMatchObject({ status: 404 });
    });

    it('a read-only (lapsed) account cannot publish', async () => {
      await prisma.subscription.updateMany({ where: { teamId }, data: { plan: PlanTier.BUSINESS, status: SubscriptionStatus.CANCELED, graceUntil: new Date(Date.now() - 1000), currentPeriodEnd: new Date(Date.now() - 40 * 86_400_000) } });
      const c = await mkCol(teamWs, 'Docs');
      expect(await errOf(publish(owner, teamWs, c))).toMatchObject({ status: 403, code: 'PLAN_READ_ONLY' });
    });

    it('unknown and soft-deleted collections answer 404', async () => {
      expect(await errOf(publish(pro, proWs, randomUUID()))).toMatchObject({ code: 'ROW_NOT_FOUND', status: 404 });
      const c = await mkCol(proWs, 'Gone');
      await prisma.collection.update({ where: { id: c }, data: { deletedAt: new Date() } });
      expect(await errOf(publish(pro, proWs, c))).toMatchObject({ code: 'ROW_NOT_FOUND' });
      const other = await mkCol(freeWs, 'Other ws');
      expect(await errOf(publish(pro, proWs, other))).toMatchObject({ code: 'ROW_NOT_FOUND' });
    });

    it('republish keeps the slug and refreshes the snapshot; unpublish removes it and is idempotent', async () => {
      const c = await mkCol(proWs, 'Docs');
      await mkReq(proWs, c, { name: 'First' });
      const a = await publish(pro, proWs, c);
      expect((await stored(c)).html).toContain('First');
      await mkReq(proWs, c, { name: 'Second' });
      expect((await stored(c)).html).not.toContain('Second'); // snapshot: later edits are not live
      const b = await publish(pro, proWs, c);
      expect(b.slug).toBe(a.slug);
      expect((await stored(c)).html).toContain('Second');
      expect(await prisma.publishedDoc.count()).toBe(1);
      expect(await docs.unpublish(pro.id, proWs, c)).toEqual({ ok: true });
      expect(await docs.unpublish(pro.id, proWs, c)).toEqual({ ok: true });
      expect((await docs.list(pro.id, proWs)).items).toEqual([]);
    });

    it('Pro allows 5 pages per account across workspaces; republishing is free; unpublishing frees a slot', async () => {
      const ws2 = (await prisma.workspace.create({ data: { name: 'p2', ownerUserId: pro.id } })).id;
      const cols: Array<[string, string]> = [];
      for (let i = 0; i < 5; i++) {
        const w = i < 3 ? proWs : ws2;
        const c = await mkCol(w, `C${i}`);
        cols.push([w, c]);
        await publish(pro, w, c);
      }
      const extra = await mkCol(ws2, 'Sixth');
      const e = await errOf(publish(pro, ws2, extra));
      expect(e).toMatchObject({ code: 'PLAN_LIMIT_EXCEEDED', status: 402 });
      expect(e!.extra).toMatchObject({ details: { limit: 'publishedDocs', max: 5 } });
      await publish(pro, cols[0]![0], cols[0]![1]); // republish: no new slot
      await docs.unpublish(pro.id, cols[1]![0], cols[1]![1]);
      await publish(pro, ws2, extra);
      expect(await prisma.publishedDoc.count()).toBe(5);
    });

    it('is rate limited to 10 calls per minute per user', async () => {
      const c = await mkCol(proWs, 'Docs');
      for (let i = 0; i < 10; i++) await preview(pro, proWs, c);
      expect(await errOf(preview(pro, proWs, c))).toMatchObject({ code: 'RATE_LIMITED', status: 429 });
      expect(await errOf(publish(pro, proWs, c))).toMatchObject({ status: 429 });
    });

    it('audits publish and unpublish in a team workspace', async () => {
      const c = await mkCol(teamWs, 'Docs');
      await publish(owner, teamWs, c);
      await docs.unpublish(owner.id, teamWs, c);
      const actions = (await prisma.auditLogEntry.findMany({ where: { teamId } })).map((a) => a.action);
      expect(actions).toEqual(expect.arrayContaining(['DOCS_PUBLISHED', 'DOCS_UNPUBLISHED']));
    });

    it('workspace delete cascades to its pages', async () => {
      const c = await mkCol(proWs, 'Docs');
      await publish(pro, proWs, c);
      await prisma.workspace.delete({ where: { id: proWs } });
      expect(await prisma.publishedDoc.count()).toBe(0);
    });
  });

  describe('content', () => {
    it('publishes the subtree only: live rows of this collection and its subfolders', async () => {
      const root = await mkCol(proWs, 'API', null, 'Intro **text**');
      const sub1 = await mkCol(proWs, 'Users', root);
      const other = await mkCol(proWs, 'Elsewhere');
      await mkReq(proWs, root, { name: 'RootReq' });
      await mkReq(proWs, sub1, { name: 'SubReq' });
      await mkReq(proWs, other, { name: 'OtherReq' });
      await mkReq(proWs, root, { name: 'DeletedReq', deletedAt: new Date() });
      const p = await preview(pro, proWs, root);
      expect(p).toMatchObject({ title: 'API', requests: 2, folders: 2, bodies: false });
      await publish(pro, proWs, root);
      const html = (await stored(root)).html;
      expect(html).toContain('RootReq');
      expect(html).toContain('SubReq');
      expect(html).not.toContain('OtherReq');
      expect(html).not.toContain('DeletedReq');
      expect(html).toContain('<strong>text</strong>');
    });

    it('redacts secrets, drops variables, scripts and auth values, and returns the text for the desktop scan', async () => {
      const root = await mkCol(proWs, 'API');
      await prisma.collection.update({ where: { id: root }, data: { variables: [{ key: 'tok', value: 'COLVAR-SECRET', secret: false }], auth: { type: 'bearer', token: 'COLAUTH-SECRET' }, headers: [{ key: 'X-Folder', value: 'FOLDERHDR-SECRET', enabled: true }] } });
      await mkReq(proWs, root, {
        url: 'https://u:PASSWORD1@api.test/a?api_key=QUERYKEY1&page=2',
        headers: [{ id: '1', key: 'Authorization', value: 'Bearer HDRTOKEN1', enabled: true }, { id: '2', key: 'Accept', value: 'text/plain', enabled: true }],
        auth: { type: 'bearer', token: 'REQAUTH-SECRET' },
        preRequestScript: 'SCRIPT-SECRET',
        postResponseScript: 'SCRIPT-SECRET2',
      });
      const p = await preview(pro, proWs, root);
      expect(p.redactions).toBe(3);
      expect(p.text).toContain('Accept');
      await publish(pro, proWs, root);
      const html = (await stored(root)).html;
      for (const s of ['PASSWORD1', 'QUERYKEY1', 'HDRTOKEN1', 'REQAUTH-SECRET', 'COLAUTH-SECRET', 'COLVAR-SECRET', 'FOLDERHDR-SECRET', 'SCRIPT-SECRET']) {
        expect(html).not.toContain(s);
        expect(p.text).not.toContain(s);
      }
      expect(html).toContain('text/plain');
      expect(html).toContain('page=2');
    });

    it('bodies and examples are off by default and opt-in per publish', async () => {
      const root = await mkCol(proWs, 'API');
      await mkReq(proWs, root, {
        body: { type: 'raw', language: 'json', content: '{"BODYMARK":1}' },
        examples: [{ id: 'e', name: 'EXNAME', createdAt: 1, response: { statusCode: 200, bodyText: 'EXBODY' } }],
      });
      await publish(pro, proWs, root);
      let html = (await stored(root)).html;
      expect(html).not.toContain('BODYMARK');
      expect(html).not.toContain('EXBODY');
      expect((await docs.list(pro.id, proWs)).items[0]!.bodies).toBe(false);
      await publish(pro, proWs, root, true);
      html = (await stored(root)).html;
      expect(html).toContain('BODYMARK');
      expect(html).toContain('EXBODY');
      expect((await docs.list(pro.id, proWs)).items[0]!.bodies).toBe(true);
    });

    it('escapes hostile names and markdown from the workspace', async () => {
      const root = await mkCol(proWs, '<script>alert(1)</script>', null, '[x](javascript:alert(1)) <img src=x onerror=alert(2)>');
      await mkReq(proWs, root, { name: '<b onmouseover=1>n</b>', description: '<iframe src=//evil></iframe>' });
      await publish(pro, proWs, root);
      const html = (await stored(root)).html;
      expect(html).not.toMatch(/<script|<iframe|<img src=x|<b onmouseover|href="javascript:/i);
    });

    it('more than 2,000 requests or more than 2 MB of HTML is refused (422), nothing stored', async () => {
      const root = await mkCol(proWs, 'Big');
      await prisma.apiRequest.createMany({
        data: Array.from({ length: 2001 }, (_, i) => ({ id: randomUUID(), workspaceId: proWs, collectionId: root, name: `r${i}`, method: 'GET', url: 'u', revision: 1n })),
      });
      expect(await errOf(publish(pro, proWs, root))).toMatchObject({ code: 'DOCS_TOO_LARGE', status: 422 });
      expect(await errOf(preview(pro, proWs, root))).toMatchObject({ code: 'DOCS_TOO_LARGE' });
      const fat = await mkCol(proWs, 'Fat');
      for (let i = 0; i < 12; i++) await mkReq(proWs, fat, { name: `f${i}`, description: 'x'.repeat(190_000) });
      expect(await errOf(publish(pro, proWs, fat))).toMatchObject({ code: 'DOCS_TOO_LARGE', status: 422 });
      expect(await prisma.publishedDoc.count()).toBe(0);
    });
  });

  describe('GET /d/:slug', () => {
    let app: INestApplication;
    let url: string;
    let ctl: DocsPublicController;
    beforeAll(async () => {
      const mod = await Test.createTestingModule({ controllers: [DocsPublicController] }).compile();
      app = mod.createNestApplication({ logger: false });
      await app.listen(0, '127.0.0.1');
      url = await app.getUrl();
      ctl = mod.get(DocsPublicController);
    }, 60_000);
    afterAll(() => app.close());
    beforeEach(() => {
      ctl.limiter.reset('127.0.0.1');
    });

    const publishOne = async () => {
      const c = await mkCol(proWs, 'Public API');
      await mkReq(proWs, c, { name: 'Ping' });
      return { c, view: await publish(pro, proWs, c) };
    };

    it('serves the snapshot with the sandbox CSP, nosniff, no-referrer, noindex, short cache and an ETag; sets no cookie', async () => {
      const { view } = await publishOne();
      const res = await request(url).get(view.path);
      expect(res.status).toBe(200);
      expect(res.headers['content-type']).toContain('text/html');
      expect(res.headers['content-security-policy']).toBe(DOCS_PAGE_CSP);
      expect(res.headers['content-security-policy']).toContain('sandbox allow-popups allow-popups-to-escape-sandbox');
      expect(res.headers['x-content-type-options']).toBe('nosniff');
      expect(res.headers['referrer-policy']).toBe('no-referrer');
      expect(res.headers['x-robots-tag']).toBe('noindex, nofollow');
      expect(res.headers['cache-control']).toBe('public, max-age=60');
      expect(res.headers['etag']).toMatch(/^"\d+-[0-9a-z]+"$/);
      expect(res.headers['set-cookie']).toBeUndefined();
      expect(res.text).toContain('Public API');
      expect(res.text).toContain('Ping');
      expect(res.text).not.toMatch(/<script/);
    });

    it('answers 304 to a matching If-None-Match and a new ETag after a republish', async () => {
      const { c, view } = await publishOne();
      const first = await request(url).get(view.path);
      const etag = first.headers['etag']!;
      const hit = await request(url).get(view.path).set('If-None-Match', etag);
      expect(hit.status).toBe(304);
      expect(hit.headers['etag']).toBe(etag);
      await new Promise((r) => setTimeout(r, 5));
      await publish(pro, proWs, c);
      const after = await request(url).get(view.path).set('If-None-Match', etag);
      expect(after.status).toBe(200);
      expect(after.headers['etag']).not.toBe(etag);
    });

    it('serves the stylesheet from the same origin', async () => {
      const res = await request(url).get('/d/app.css');
      expect(res.status).toBe(200);
      expect(res.headers['content-type']).toContain('text/css');
      expect(res.text).not.toMatch(/@import|url\(http/);
    });

    it('answers the same 404 for malformed, unknown, unpublished and soft-deleted workspaces', async () => {
      const { c, view } = await publishOne();
      const bodies = new Set<string>();
      const check = async (path: string) => {
        const res = await request(url).get(path);
        expect(res.status).toBe(404);
        expect(res.headers['cache-control']).toBe('no-store');
        expect(res.headers['content-security-policy']).toBe(DOCS_PAGE_CSP);
        expect(res.headers['x-robots-tag']).toBe('noindex, nofollow');
        bodies.add(res.text);
      };
      await check('/d/short');
      await check(`/d/${'A'.repeat(22)}`);
      await prisma.workspace.update({ where: { id: proWs }, data: { deletedAt: new Date() } });
      await check(view.path);
      await prisma.workspace.update({ where: { id: proWs }, data: { deletedAt: null } });
      expect((await request(url).get(view.path)).status).toBe(200);
      await docs.unpublish(pro.id, proWs, c);
      await check(view.path);
      expect(bodies.size).toBe(1);
    });

    it('a downgrade below Pro takes the page offline (404) while the owner can still list and remove it', async () => {
      const { c, view } = await publishOne();
      await prisma.subscription.updateMany({ where: { userId: pro.id }, data: { plan: PlanTier.PRO, status: SubscriptionStatus.CANCELED, graceUntil: new Date(Date.now() - 1000), currentPeriodEnd: new Date(Date.now() - 40 * 86_400_000) } });
      ctl.planOk.delete(view.slug);
      expect((await request(url).get(view.path)).status).toBe(404);
      expect((await docs.list(pro.id, proWs)).items).toHaveLength(1);
      await docs.unpublish(pro.id, proWs, c);
      expect(await prisma.publishedDoc.count()).toBe(0);
    });

    it('the plan check is cached per slug (bounded) so a view needs no subscription query', async () => {
      const { view } = await publishOne();
      expect((await request(url).get(view.path)).status).toBe(200);
      expect(ctl.planOk.get(view.slug)).toBe(true);
      expect(ctl.planOk.size).toBeLessThanOrEqual(500);
    });

    it('rate limits per client address with 429', async () => {
      const { view } = await publishOne();
      ctl.limiter.reset('127.0.0.1');
      const small = new FixedWindowLimiter({ max: 3, windowMs: 60_000, maxKeys: 10 });
      (ctl as unknown as { limiter: FixedWindowLimiter }).limiter = small;
      for (let i = 0; i < 3; i++) expect((await request(url).get(view.path)).status).toBe(200);
      const res = await request(url).get(view.path);
      expect(res.status).toBe(429);
      expect(res.headers['cache-control']).toBe('no-store');
    });
  });
});
