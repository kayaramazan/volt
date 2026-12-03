// F8-09 web session: Bearer first, cookie only with an exact WEB_ORIGINS
// Origin, CORS credentials only for those origins; web login and the
// desktop -> web handoff token (60 s, single use).
import { describe, it, expect, beforeEach, afterAll, afterEach } from 'vitest';
import { extractSessionId } from '../src/auth/session.guard';
import { corsOptionsFor, parseWebOrigins } from '../src/common/web-origins';
import { dbTestsEnabled } from './db-guard';

const req = (headers: Record<string, string>, url = '/api/me/account') => ({ headers, url }) as never;

describe('F8-09 SessionGuard order and Origin check', () => {
  const prev = process.env.WEB_ORIGINS;
  beforeEach(() => {
    process.env.WEB_ORIGINS = 'https://volt.dev, http://localhost:3000';
  });
  afterEach(() => {
    process.env.WEB_ORIGINS = prev;
  });

  it('cookie accepted only with an exact matching Origin', () => {
    const cookie = 'volt_session=sess_cookie';
    expect(extractSessionId(req({ cookie, origin: 'https://volt.dev' }))).toBe('sess_cookie');
    expect(extractSessionId(req({ cookie, origin: 'http://localhost:3000' }))).toBe('sess_cookie');
    expect(extractSessionId(req({ cookie }))).toBeNull(); // no Origin
    expect(extractSessionId(req({ cookie, origin: 'null' }))).toBeNull();
    expect(extractSessionId(req({ cookie, origin: 'https://evil.example' }))).toBeNull();
    expect(extractSessionId(req({ cookie, origin: 'https://volt.dev.evil.example' }))).toBeNull();
    expect(extractSessionId(req({ cookie, origin: 'https://www.volt.dev' }))).toBeNull();
  });

  it('Bearer wins over a cookie', () => {
    expect(
      extractSessionId(req({ cookie: 'volt_session=sess_cookie', origin: 'https://volt.dev', authorization: 'Bearer sess_bearer' })),
    ).toBe('sess_bearer');
  });

  it('SSE ?token only on the stream path', () => {
    expect(extractSessionId(req({}, '/api/sync/stream?token=t1'))).toBe('t1');
    expect(extractSessionId(req({}, '/api/me/account?token=t1'))).toBeNull();
  });

  it('WEB_ORIGINS: exact origins only; wildcard, null and paths dropped', () => {
    expect([...parseWebOrigins('https://volt.dev,*,null,https://*.volt.dev,https://volt.dev/account,ftp://x.y, http://localhost:3000 ')]).toEqual([
      'https://volt.dev',
      'http://localhost:3000',
    ]);
    expect(parseWebOrigins(undefined).size).toBe(0);
  });

  it('CORS: credentials only for web origins; null and CORS_ORIGINS without credentials; others blocked', () => {
    const web = parseWebOrigins('https://volt.dev');
    const allowed = ['http://localhost:5173', 'https://*.preview.volt.dev'];
    expect(corsOptionsFor('https://volt.dev', allowed, web)).toMatchObject({ origin: true, credentials: true });
    expect(corsOptionsFor('null', allowed, web)).toMatchObject({ origin: true, credentials: false });
    expect(corsOptionsFor('http://localhost:5173', allowed, web)).toMatchObject({ origin: true, credentials: false });
    expect(corsOptionsFor('https://a.preview.volt.dev', allowed, web)).toMatchObject({ origin: true, credentials: false });
    expect(corsOptionsFor('https://evil.example', allowed, web)).toMatchObject({ origin: false });
    expect(corsOptionsFor(undefined, allowed, web)).toMatchObject({ origin: false });
  });
});

describe.skipIf(!dbTestsEnabled())('F8-09 web login and handoff (DB)', async () => {
  const { prisma, AuthTokenPurpose } = await import('@volt/db');
  const argon2 = (await import('argon2')).default;
  const { AuthService } = await import('../src/auth/auth.service');
  const { AuthController } = await import('../src/auth/auth.controller');
  const { MailService } = await import('../src/mail/mail.service');
  const { AppError } = await import('../src/common/app.error');
  const auth = new AuthService(MailService.disabled());
  const ctl = new AuthController(auth);
  const prev = process.env.WEB_ORIGINS;

  const fakeRes = () => {
    const headers: Record<string, string> = {};
    return { headers, setHeader: (k: string, v: string) => void (headers[k.toLowerCase()] = v) } as never as { headers: Record<string, string> };
  };
  let user: { id: string; email: string; name: string };

  beforeEach(async () => {
    process.env.WEB_ORIGINS = 'https://volt.dev';
    await prisma.$executeRawUnsafe('TRUNCATE users, teams, workspaces, organizations CASCADE');
    const u = await prisma.user.create({ data: { email: 'w@volt.test', passwordHash: await argon2.hash('password1'), name: 'W' } });
    user = { id: u.id, email: u.email, name: u.name };
  });
  afterAll(async () => {
    process.env.WEB_ORIGINS = prev;
    await prisma.$executeRawUnsafe('TRUNCATE users, teams, workspaces, organizations CASCADE');
    await prisma.$disconnect();
  });

  it("login client:'web' sets an HttpOnly cookie on /api, no token in the body, a 'web' device", async () => {
    const res = fakeRes();
    const from = (origin?: string) => ({ headers: origin ? { origin } : {} }) as never;
    // Login CSRF (review #4): no session without a web Origin.
    for (const o of [undefined, 'https://evil.example', 'null']) {
      expect(await ctl.login({ email: user.email, password: 'password1', client: 'web' }, fakeRes() as never, from(o)).catch((e) => e)).toMatchObject({
        code: 'ORIGIN_NOT_ALLOWED',
        status: 403,
      });
    }
    expect(await prisma.session.count({ where: { userId: user.id } })).toBe(0);
    const body = await ctl.login({ email: user.email, password: 'password1', client: 'web' }, res as never, from('https://volt.dev'));
    expect(body).toEqual({ user: { id: user.id, email: user.email, name: 'W' } });
    expect(JSON.stringify(body)).not.toContain('sessionId');
    const cookie = res.headers['set-cookie']!;
    expect(cookie).toMatch(/^volt_session=/);
    expect(cookie).toContain('HttpOnly');
    expect(cookie).toContain('Path=/api');
    expect(cookie).toContain('SameSite=Lax');
    expect(await prisma.device.findFirst({ where: { userId: user.id } })).toMatchObject({ platform: 'web', label: 'Web browser' });
    // Desktop login still returns the token.
    const deskRes = fakeRes();
    const desk = (await ctl.login({ email: user.email, password: 'password1' }, deskRes as never, from(undefined))) as { sessionId?: string };
    expect(desk.sessionId).toBeTruthy();
    expect(deskRes.headers['set-cookie']).toBeUndefined(); // no cookie to plant cross-site
  });

  it('handoff: 60 s, single use, exchanged only from a web origin', async () => {
    const out = await ctl.webHandoff({ id: user.id, email: user.email, name: user.name }, { to: '/account/billing/' });
    // 8b review: the token travels in the fragment (never logged, never a Referer).
    expect(out.url).toMatch(/\/account\/handoff\/#token=.+&to=%2Faccount%2Fbilling%2F$/);
    const u = new URL(out.url);
    expect(u.search).toBe('');
    const frag = new URLSearchParams(u.hash.slice(1));
    expect(frag.get('to')).toBe('/account/billing/');
    const token = frag.get('token')!;
    const reqFrom = (origin?: string) => ({ headers: origin ? { origin } : {} }) as never;

    const blocked = await ctl.exchangeWebHandoff({ token }, reqFrom('https://evil.example'), fakeRes() as never).catch((e) => e);
    expect(blocked).toBeInstanceOf(AppError);

    const res = fakeRes();
    const body = await ctl.exchangeWebHandoff({ token }, reqFrom('https://volt.dev'), res as never);
    expect(body.user.id).toBe(user.id);
    expect(res.headers['set-cookie']).toMatch(/^volt_session=/);

    const again = await ctl.exchangeWebHandoff({ token }, reqFrom('https://volt.dev'), fakeRes() as never).catch((e) => e);
    expect(again).toMatchObject({ code: 'TOKEN_INVALID' });

    // Expired after 60 s.
    const t2 = await auth.createWebHandoff(user.id, user.email);
    await prisma.authToken.updateMany({
      where: { userId: user.id, purpose: AuthTokenPurpose.WEB_HANDOFF, usedAt: null },
      data: { expiresAt: new Date(Date.now() - 1) },
    });
    expect(await auth.exchangeWebHandoff(t2!).catch((e) => e)).toMatchObject({ code: 'TOKEN_INVALID' });
    const row = await prisma.authToken.findFirstOrThrow({ where: { userId: user.id, purpose: AuthTokenPurpose.WEB_HANDOFF } });
    expect(row.expiresAt.getTime() - row.createdAt.getTime()).toBeLessThanOrEqual(60_000);
  });
});
