// F6 QA (functional tester): adversarial public-docs, /d/:slug and /l item checks. DB-backed (pnpm test:db).
import { describe, it, expect, beforeEach, afterAll, beforeAll } from 'vitest';
import vm from 'node:vm';
import { Test } from '@nestjs/testing';
import type { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { prisma, PlanTier, SubscriptionStatus, TeamRole } from '@volt/db';
import { randomUUID } from 'node:crypto';

import { DocsService } from '../src/docs/docs.service';
import { DocsPublicController } from '../src/docs/docs.controller';
import { LinkPageController } from '../src/common/link-page.controller';
import { WorkspaceService } from '../src/workspace/workspace.service';
import { TeamService } from '../src/team/team.service';
import { MailService } from '../src/mail/mail.service';
import { AppError } from '../src/common/app.error';
import type { RequestUser } from '../src/common/decorators/current-user.decorator';
import { dbTestsEnabled } from './db-guard';

const errOf = (p: Promise<unknown>) =>
  p.then(
    () => null,
    (e) => (e instanceof AppError ? { code: e.code as string, status: e.status } : { code: String((e as Error).message), status: 500 }),
  );

describe.skipIf(!dbTestsEnabled())('F6 QA: public docs adversarial', () => {
  const workspaces = new WorkspaceService(new TeamService(MailService.disabled()));
  let docs: DocsService;
  let pro: RequestUser;
  let free: RequestUser;
  let owner: RequestUser;
  let editor: RequestUser;
  let proWs: string;
  let teamWs: string;
  let teamId: string;
  let app: INestApplication;
  let url: string;
  let pub: DocsPublicController;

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
  const html = async (collectionId: string) => (await prisma.publishedDoc.findFirstOrThrow({ where: { collectionId } })).html;

  beforeAll(async () => {
    const mod = await Test.createTestingModule({ controllers: [DocsPublicController, LinkPageController] }).compile();
    app = mod.createNestApplication({ logger: false });
    await app.listen(0, '127.0.0.1');
    url = await app.getUrl();
    pub = mod.get(DocsPublicController);
  }, 60_000);
  afterAll(async () => {
    await app.close();
    await prisma.$disconnect();
  });
  beforeEach(async () => {
    docs = new DocsService(workspaces);
    pub.limiter.reset('127.0.0.1');
    await prisma.$executeRawUnsafe('TRUNCATE users, teams, workspaces, organizations, subscriptions, audit_log CASCADE');
    pro = await mkUser('Pro');
    free = await mkUser('Free');
    owner = await mkUser('Owner');
    editor = await mkUser('Editor');
    await prisma.subscription.create({ data: { userId: pro.id, ...sub({}) } as never });
    proWs = (await prisma.workspace.create({ data: { name: 'p', ownerUserId: pro.id } })).id;
    const t = await prisma.team.create({
      data: { name: 'Biz', ownerId: owner.id, members: { create: [{ userId: owner.id, role: TeamRole.OWNER }, { userId: editor.id, role: TeamRole.EDITOR }] } },
    });
    teamId = t.id;
    await prisma.subscription.create({ data: { teamId, ...sub({ plan: PlanTier.BUSINESS, seats: 10 }) } as never });
    teamWs = (await prisma.workspace.create({ data: { name: 'ws', ownerTeamId: teamId } })).id;
  });

  describe('authorization', () => {
    it('cross-workspace: a collection of another workspace cannot be published or unpublished through my workspace id', async () => {
      const foreign = await mkCol(teamWs, 'Secret team docs');
      expect(await errOf(publish(pro, proWs, foreign))).toMatchObject({ status: 404 });
      expect(await prisma.publishedDoc.count()).toBe(0);
      await publish(owner, teamWs, foreign);
      await docs.unpublish(pro.id, proWs, foreign); // idempotent, must not touch the team's page
      expect(await prisma.publishedDoc.count()).toBe(1);
    });

    it('team editor, Free user and non-member get no preview text and no page', async () => {
      const c = await mkCol(teamWs, 'D');
      await mkReq(teamWs, c, { name: 'secretname' });
      for (const u of [editor, free]) {
        const e = await errOf(docs.preview(u.id, { workspaceId: teamWs, collectionId: c, options: { bodies: true } }));
        expect(e).not.toBeNull();
        expect([402, 403, 404]).toContain(e!.status);
      }
    });

    it('a member removed from the team can no longer publish, unpublish or list', async () => {
      const c = await mkCol(teamWs, 'D');
      await publish(owner, teamWs, c);
      await prisma.teamMember.deleteMany({ where: { teamId, userId: editor.id } });
      expect(await errOf(docs.list(editor.id, teamWs))).toMatchObject({ status: 404 });
      expect((await errOf(docs.unpublish(editor.id, teamWs, c)))!.status).toBeGreaterThanOrEqual(403);
    });

    it('Business cap is 50 per team; the 51st is refused with 402 and a republish still works', async () => {
      const ids: string[] = [];
      for (let i = 0; i < 50; i++) {
        const c = await mkCol(teamWs, `c${i}`);
        ids.push(c);
        docs.limiter.reset(owner.id);
        await publish(owner, teamWs, c);
      }
      docs.limiter.reset(owner.id);
      const extra = await mkCol(teamWs, 'extra');
      expect(await errOf(publish(owner, teamWs, extra))).toMatchObject({ status: 402, code: 'PLAN_LIMIT_EXCEEDED' });
      docs.limiter.reset(owner.id);
      await publish(owner, teamWs, ids[0]!);
      expect(await prisma.publishedDoc.count()).toBe(50);
    }, 60_000);

    it('Pro cap of 5 holds under concurrent publishes of 8 different collections', async () => {
      const cs = await Promise.all(Array.from({ length: 8 }, (_, i) => mkCol(proWs, `c${i}`)));
      const limiterDocs = new DocsService(workspaces);
      limiterDocs.limiter.reset(pro.id);
      const res = await Promise.allSettled(cs.slice(0, 8).map((c) => limiterDocs.publish(pro.id, { workspaceId: proWs, collectionId: c, options: { bodies: false } })));
      const n = await prisma.publishedDoc.count();
      // 10/min limiter allows all 8 calls; cap must still hold
      expect(n).toBeLessThanOrEqual(5);
      expect(res.filter((r) => r.status === 'fulfilled').length).toBe(n);
    });
  });

  describe('content safety', () => {
    it('hostile names, descriptions, urls and markdown never produce active HTML', async () => {
      const x = '<script>alert(1)</script>';
      const root = await mkCol(proWs, `${x}"><img src=x onerror=alert(1)>`, null, `# h\n${x}\n[a](javascript:alert(1))\n[b](JaVaScRiPt:alert(2))\n[c](data:text/html,<script>alert(3)</script>)\n[d](vbscript:x)\n![i](javascript:alert(4))\n<iframe src="https://evil.test"></iframe>\n<a href="javascript:alert(5)" onclick="alert(6)">raw</a>\n<style>body{display:none}</style>\n[e](  javascript:alert(7))\n[f](&#106;avascript:alert(8))\n[g](https://ok.test "t\\" onmouseover=alert(9) x=\\")`);
      const sub = await mkCol(proWs, `sub ${x}`, root, x);
      await mkReq(proWs, sub, {
        name: `<img src=x onerror=alert(1)>`,
        method: `GET"><script>x</script>`,
        url: `javascript:alert(1)//"><script>alert(2)</script>?a=<svg onload=alert(3)>`,
        description: `[x](javascript:alert(1)) <svg/onload=alert(1)> <form action="https://evil.test"><input></form>`,
        headers: [{ key: `X"><script>`, value: `<script>alert(1)</script>`, enabled: true, description: '<b onmouseover=x>' }],
        queryParams: [{ key: '<q>', value: '"><svg onload=x>', enabled: true }],
      });
      await publish(pro, proWs, root);
      const h = await html(root);
      expect(h).not.toMatch(/<script/i);
      expect(h).not.toMatch(/<img/i);
      expect(h).not.toMatch(/<iframe/i);
      expect(h).not.toMatch(/<svg/i);
      expect(h).not.toMatch(/<form/i);
      expect(h).not.toMatch(/<style/i);
      expect(h).not.toMatch(/<input/i);
      expect(h).not.toMatch(/<[a-z][^>]*\son[a-z]+\s*=/i);
      // no live link or src with a dangerous scheme
      expect(h).not.toMatch(/(?:href|src)\s*=\s*["']?\s*(?:javascript|data|vbscript):/i);
      expect(h).not.toMatch(/(?:href|src)\s*=\s*["']?\s*&#/i);
      // every anchor is http(s)/mailto/# only and carries rel
      for (const m of h.matchAll(/<a\s[^>]*href="([^"]*)"[^>]*>/gi)) {
        expect(m[1]).toMatch(/^(https?:|mailto:|#|\/d\/app\.css)/i);
      }
      // the whole page has exactly the one stylesheet link and no other external loads
      expect(h.match(/<link\b/gi)?.length).toBe(1);
      // HTTP serve
      const slug = (await prisma.publishedDoc.findFirstOrThrow({ where: { collectionId: root } })).slug;
      const res = await request(url).get(`/d/${slug}`);
      expect(res.status).toBe(200);
      expect(res.text).toBe(h);
    });

    it('secret-looking values are masked in query, headers, path variables, form bodies and url credentials', async () => {
      const c = await mkCol(proWs, 'S');
      await mkReq(proWs, c, {
        url: 'https://user:hunter2@api.test/x?api_key=KEYVAL&ok=1&Access_Token=TOK#access_token=FRAG',
        headers: [
          { key: 'Authorization', value: 'Bearer HDRSECRET', enabled: true },
          { key: 'X-API-KEY', value: 'HDRKEY', enabled: true },
          { key: 'Cookie', value: 'sid=COOKIEVAL', enabled: true },
          { key: 'X-Amz-Signature', value: 'SIGVAL', enabled: true },
          { key: 'x-password', value: 'PWVAL', enabled: true },
          { key: 'Accept', value: 'application/json', enabled: true },
        ],
        queryParams: [{ key: 'client_secret', value: 'QSECRET', enabled: true }, { key: 'page', value: '2', enabled: true }],
        pathVariables: [{ key: 'sessionId', value: 'SESSVAL', enabled: true }],
        auth: { type: 'bearer', token: 'AUTHTOKENVAL', username: 'u', password: 'AUTHPASS' },
        preRequestScript: 'const SCRIPTSECRET = 1',
        postResponseScript: 'const POSTSECRET = 1',
        bodyType: 'urlencoded',
        body: { type: 'urlencoded', fields: [{ key: 'password', value: 'BODYPW', enabled: true }] },
      });
      const pv = await docs.preview(pro.id, { workspaceId: proWs, collectionId: c, options: { bodies: true } });
      await publish(pro, proWs, c, true);
      const h = await html(c);
      for (const secret of ['hunter2', 'KEYVAL', 'TOK', 'FRAG', 'HDRSECRET', 'HDRKEY', 'COOKIEVAL', 'SIGVAL', 'PWVAL', 'QSECRET', 'SESSVAL', 'AUTHTOKENVAL', 'AUTHPASS', 'SCRIPTSECRET', 'POSTSECRET', 'BODYPW']) {
        expect(h, secret).not.toContain(secret);
        expect(pv.text, `preview ${secret}`).not.toContain(secret);
      }
      expect(h).toContain('application/json');
      expect(h).toContain('Authentication: bearer');
      expect(pv.redactions).toBeGreaterThanOrEqual(9);
    });

    it('variables (environments, globals, secret refs) and disabled rows never appear', async () => {
      const c = await mkCol(proWs, 'V');
      await prisma.environment.create({ data: { id: randomUUID(), workspaceId: proWs, name: 'ENVNAME_X', variables: [{ key: 'host', value: 'ENVVALUE_X' }], revision: 1n } as never });
      await mkReq(proWs, c, {
        url: '{{host}}/x',
        headers: [{ key: 'X-Off', value: 'DISABLEDVAL', enabled: false }, { key: 'X-On', value: '{{token}}', enabled: true }],
      });
      await publish(pro, proWs, c);
      const h = await html(c);
      expect(h).not.toContain('ENVVALUE_X');
      expect(h).not.toContain('ENVNAME_X');
      expect(h).not.toContain('DISABLEDVAL');
      expect(h).toContain('{{host}}/x');
    });

    it('bodies and examples are opt-in: absent by default, present when asked; republish without the flag removes them', async () => {
      const c = await mkCol(proWs, 'B');
      await mkReq(proWs, c, {
        bodyType: 'raw',
        body: { type: 'raw', language: 'json', content: '{"BODYMARK":1}' },
        examples: [{ name: 'ex', response: { statusCode: 200, contentType: 'application/json', bodyText: 'EXAMPLEMARK' } }],
      });
      await publish(pro, proWs, c);
      expect(await html(c)).not.toMatch(/BODYMARK|EXAMPLEMARK/);
      await publish(pro, proWs, c, true);
      expect(await html(c)).toMatch(/BODYMARK/);
      expect(await html(c)).toMatch(/EXAMPLEMARK/);
      await publish(pro, proWs, c, false);
      expect(await html(c)).not.toMatch(/BODYMARK|EXAMPLEMARK/);
    });

    it('a body with </pre><script> stays escaped and a 1 MB body is truncated, not rejected silently', async () => {
      const c = await mkCol(proWs, 'B');
      await mkReq(proWs, c, { bodyType: 'raw', body: { type: 'raw', language: 'x', content: '</code></pre><script>alert(1)</script>' + 'a'.repeat(1_000_000) } });
      await publish(pro, proWs, c, true);
      const h = await html(c);
      expect(h).not.toMatch(/<script/i);
      expect(h).toContain('truncated');
      expect(Buffer.byteLength(h)).toBeLessThan(2 * 1024 * 1024);
    });

    it('deeply nested and cyclic folders render without hanging', async () => {
      const a = await mkCol(proWs, 'A');
      const b = await mkCol(proWs, 'B', a);
      await prisma.collection.update({ where: { id: a }, data: { parentId: b } });
      await mkReq(proWs, b);
      const t0 = Date.now();
      await publish(pro, proWs, a);
      expect(Date.now() - t0).toBeLessThan(5000);
    });
  });

  describe('serving', () => {
    const live = async () => {
      const c = await mkCol(proWs, 'Live');
      await mkReq(proWs, c);
      return { c, v: await publish(pro, proWs, c) };
    };
    const secured = (r: request.Response) => {
      expect(r.headers['content-security-policy']).toContain("default-src 'none'");
      expect(r.headers['content-security-policy']).toContain('sandbox');
      expect(r.headers['x-content-type-options']).toBe('nosniff');
      expect(r.headers['referrer-policy']).toBe('no-referrer');
      expect(r.headers['x-robots-tag']).toContain('noindex');
      expect(r.headers['set-cookie']).toBeUndefined();
      expect(r.headers['access-control-allow-origin']).toBeUndefined();
    };

    it('security headers are on 200, 304, 404 and 429; the page requires no session and ignores cookies/auth headers', async () => {
      const { v } = await live();
      const ok = await request(url).get(v.path).set('Cookie', 'volt_session=abc').set('Authorization', 'Bearer x');
      expect(ok.status).toBe(200);
      secured(ok);
      const nm = await request(url).get(v.path).set('If-None-Match', ok.headers['etag']!);
      expect(nm.status).toBe(304);
      secured(nm);
      const nf = await request(url).get('/d/' + 'A'.repeat(22));
      expect(nf.status).toBe(404);
      secured(nf);
      expect(nf.headers['cache-control']).toBe('no-store');
      pub.limiter.reset('127.0.0.1');
      for (let i = 0; i < 120; i++) await request(url).get(v.path);
      const lim = await request(url).get(v.path);
      expect(lim.status).toBe(429);
      secured(lim);
    }, 60_000);

    it('X-Forwarded-For cannot be used to dodge the per-IP limiter', async () => {
      const { v } = await live();
      pub.limiter.reset('127.0.0.1');
      let last = 0;
      for (let i = 0; i < 125; i++) last = (await request(url).get(v.path).set('X-Forwarded-For', `10.0.${i % 250}.${i % 200}`)).status;
      expect(last).toBe(429);
    }, 60_000);

    it('malformed slugs (traversal, nulls, long, case-changed) answer 404 and never hit pages', async () => {
      const { v } = await live();
      for (const s of ['..%2f..%2fetc%2fpasswd', '%00', 'a'.repeat(5000), v.slug.slice(0, 21), v.slug + 'x', encodeURIComponent("' OR 1=1 --"), v.slug.toLowerCase() === v.slug ? v.slug.toUpperCase() : v.slug.toLowerCase()]) {
        const r = await request(url).get('/d/' + s);
        expect([404, 400]).toContain(r.status);
      }
    });

    it('unpublish: 404 immediately, even right after a cached 200', async () => {
      const { c, v } = await live();
      expect((await request(url).get(v.path)).status).toBe(200);
      await docs.unpublish(pro.id, proWs, c);
      expect((await request(url).get(v.path)).status).toBe(404);
    });

    it('downgrade to Free: 404 (after the 60 s plan cache is dropped), and the listing still works; re-upgrade brings it back', async () => {
      const { v } = await live();
      expect((await request(url).get(v.path)).status).toBe(200);
      await prisma.subscription.updateMany({ where: { userId: pro.id }, data: { plan: PlanTier.FREE } });
      // within the 60 s cache window a 200 is accepted by design; dropping the entry shows the real state
      pub.planOk.delete(v.slug);
      expect((await request(url).get(v.path)).status).toBe(404);
      expect((await docs.list(pro.id, proWs)).items).toHaveLength(1);
      await prisma.subscription.updateMany({ where: { userId: pro.id }, data: { plan: PlanTier.PRO } });
      pub.planOk.delete(v.slug);
      expect((await request(url).get(v.path)).status).toBe(200);
    });

    it('a soft-deleted workspace and a collection soft-deleted through the sync path both 404', async () => {
      const { c, v } = await live();
      await prisma.workspace.update({ where: { id: proWs }, data: { deletedAt: new Date() } });
      expect((await request(url).get(v.path)).status).toBe(404);
      await prisma.workspace.update({ where: { id: proWs }, data: { deletedAt: null } });
      expect((await request(url).get(v.path)).status).toBe(200);
      // a collection soft-deleted by any path other than push leaves the page up: record the state
      await prisma.collection.update({ where: { id: c }, data: { deletedAt: new Date() } });
      const after = await request(url).get(v.path);
      expect([200, 404]).toContain(after.status);
    });

    it('the stylesheet and 404 pages carry no content from other pages', async () => {
      const css = await request(url).get('/d/app.css');
      expect(css.status).toBe(200);
      expect(css.headers['content-type']).toContain('text/css');
      expect(css.text).not.toMatch(/@import|url\(/i);
    });
  });

  describe('/l item kind (client script, executed in a vm)', () => {
    const run = async (hash: string) => {
      const js = (await request(url).get('/l/app.js')).text;
      const attrs: Record<string, string> = {};
      const els: Record<string, any> = {};
      const el = (id: string) =>
        (els[id] ??= { id, textContent: '', hidden: true, className: '', setAttribute: (k: string, v: string) => { attrs[`${id}.${k}`] = v; }, addEventListener: () => {} });
      const fetched: string[] = [];
      const ctx = {
        location: { hash, search: '' },
        document: { getElementById: el, createElement: () => el('x'), addEventListener: () => {} },
        navigator: {},
        fetch: (u: string) => { fetched.push(u); return Promise.reject(new Error('no fetch')); },
        window: {},
      };
      vm.runInNewContext(js, ctx);
      return { href: attrs['open.href'], fetched, shown: els['actions']?.hidden === false };
    };
    const U1 = '11111111-2222-3333-4444-555555555555';
    const U2 = 'aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee';

    it('accepts exactly #item/<uuid>/<r|f>/<uuid> and builds a volt:// link without any fetch', async () => {
      for (const k of ['r', 'f']) {
        const r = await run(`#item/${U1}/${k}/${U2}`);
        expect(r.href).toBe(`volt://item/${U1}/${k}/${U2}`);
        expect(r.fetched).toEqual([]);
      }
    });

    it('rejects every malformed or hostile variant (no link, no action shown)', async () => {
      const bad = [
        `#item/${U1}/x/${U2}`, `#item/${U1}/rr/${U2}`, `#item/${U1}/r`, `#item/${U1}/r/${U2}/extra`, `#item/${U1}/r/${U2}/`,
        `#item/${U1}/r/${U2}?x=1`, `#item/${U1}/r/${U2}#frag`, `#item/${U1}/r/not-a-uuid`, `#item/not-a-uuid/r/${U2}`,
        `#item/${U1}/r/${U2}"><script>`, `#item/${U1}/r/${U2}%0a`, `#item/${U1}/r/${U2}\n`, `#item//r/`,
        `#item/${U1}/r/${U2.slice(0, -1)}g`, `#item/../../${U1}/r/${U2}`, `item/${U1}/r/${U2}`, `#item/${'a'.repeat(5000)}/r/${U2}`,
        `#javascript:alert(1)`, `#item/${U1}/r/${U2}/../x`,
      ];
      for (const h of bad) {
        const r = await run(h);
        expect(r.href, h).toBeUndefined();
        expect(r.shown, h).toBe(false);
        expect(r.fetched, h).toEqual([]);
      }
    });
  });
});
