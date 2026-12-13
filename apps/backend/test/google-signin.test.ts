// Google sign-in: helpers, account rules, the three routes. The Google side
// is a fake gateway; nothing here talks to the network. DB parts: pnpm test:db.
import { describe, it, expect, beforeEach, afterAll } from 'vitest';
import { prisma } from '@volt/db';
import argon2 from 'argon2';

import { AuthService } from '../src/auth/auth.service';
import {
  flowCookieName,
  googleAuthorizeUrl,
  googleConfigFromEnv,
  googleWarnings,
  identityFromIdToken,
  parseFlowCookie,
  pkceChallenge,
  serializeFlowCookie,
  type GoogleConfig,
  type GoogleFlow,
  type GoogleGateway,
  type GoogleIdentity,
} from '../src/auth/google';
import { GoogleAuthController } from '../src/auth/google.controller';
import { GoogleAuthService, GoogleSignInError } from '../src/auth/google.service';
import { lucia } from '../src/auth/lucia';
import { AppError } from '../src/common/app.error';
import { MailService } from '../src/mail/mail.service';
import { dbTestsEnabled } from './db-guard';

const CONFIG: GoogleConfig = { clientId: 'cid.apps.googleusercontent.com', clientSecret: 'shh', redirectUri: 'https://api.volt.test/api/auth/google/callback' };
const jwt = (claims: Record<string, unknown>) => `h.${Buffer.from(JSON.stringify(claims)).toString('base64url')}.s`;
const claims = (over: Record<string, unknown> = {}) => ({
  iss: 'https://accounts.google.com',
  aud: CONFIG.clientId,
  exp: Math.floor(Date.now() / 1000) + 600,
  nonce: 'n-1',
  sub: '1234567890',
  email: 'ada@gmail.com',
  email_verified: true,
  name: 'Ada L',
  ...over,
});
const VERIFIER = 'v'.repeat(43);

describe('Google helpers (no database)', () => {
  it('is off unless both settings are present', () => {
    expect(googleConfigFromEnv({})).toBeNull();
    expect(googleConfigFromEnv({ GOOGLE_CLIENT_ID: 'a' })).toBeNull();
    expect(googleWarnings({ GOOGLE_CLIENT_ID: 'a' })).toHaveLength(1);
    expect(googleWarnings({})).toHaveLength(0);
    const c = googleConfigFromEnv({ GOOGLE_CLIENT_ID: 'a', GOOGLE_CLIENT_SECRET: 'b', PUBLIC_URL: 'https://api.example.com/' });
    expect(c?.redirectUri).toBe('https://api.example.com/api/auth/google/callback');
    expect(googleWarnings({ GOOGLE_CLIENT_ID: 'a', GOOGLE_CLIENT_SECRET: 'b', NODE_ENV: 'production', PUBLIC_URL: 'http://x' })).toHaveLength(1);
  });

  it('builds the authorize address with PKCE, state and nonce, without the secret', () => {
    const u = new URL(googleAuthorizeUrl(CONFIG, { state: 's', verifier: VERIFIER, nonce: 'n' }));
    expect(u.origin + u.pathname).toBe('https://accounts.google.com/o/oauth2/v2/auth');
    expect(u.searchParams.get('redirect_uri')).toBe(CONFIG.redirectUri);
    expect(u.searchParams.get('code_challenge')).toBe(pkceChallenge(VERIFIER));
    expect(u.searchParams.get('code_challenge_method')).toBe('S256');
    expect(u.searchParams.get('scope')).toBe('openid email profile');
    expect(u.toString()).not.toContain('shh');
  });

  it('matches the PKCE example of RFC 7636', () => {
    expect(pkceChallenge('dBjftJeZ4CVP-mB92K27uhbUJU1p1r_wW1gFWFOEjXk')).toBe('E9Melhoa2OwvFrEMTJguCHaoeK1t8URWbuGJSstw-cM');
  });

  it('accepts a good id token', () => {
    expect(identityFromIdToken(jwt(claims()), CONFIG, 'n-1')).toEqual({ sub: '1234567890', email: 'ada@gmail.com', emailVerified: true, name: 'Ada L' });
  });

  it.each([
    ['another app', { aud: 'someone-else' }],
    ['another issuer', { iss: 'https://evil.example' }],
    ['an expired token', { exp: Math.floor(Date.now() / 1000) - 3600 }],
    ['another nonce', { nonce: 'n-2' }],
    ['no subject', { sub: '' }],
    ['no email', { email: undefined }],
  ])('refuses an id token for %s', (_n, over) => {
    expect(() => identityFromIdToken(jwt(claims(over)), CONFIG, 'n-1')).toThrow();
  });

  it('reports an unverified address as unverified', () => {
    expect(identityFromIdToken(jwt(claims({ email_verified: false })), CONFIG, 'n-1').emailVerified).toBe(false);
  });

  it('round-trips the flow cookie and refuses a stale or bent one', () => {
    const flow: GoogleFlow = { state: 's', verifier: VERIFIER, nonce: 'n', exp: Math.floor(Date.now() / 1000) + 60, client: 'desktop', port: 51234, challenge: pkceChallenge(VERIFIER) };
    const header = serializeFlowCookie(flow, true);
    expect(header).toContain('__Host-volt_oauth=');
    expect(header).toContain('HttpOnly');
    expect(header).toContain('Secure');
    expect(header).toContain('Path=/;');
    const value = header.split(';')[0]!.split('=')[1]!;
    expect(parseFlowCookie(value)).toEqual(flow);
    expect(parseFlowCookie(value, Date.now() + 120_000)).toBeNull();
    const bend = (o: Record<string, unknown>) => parseFlowCookie(Buffer.from(JSON.stringify({ ...flow, ...o })).toString('base64url'));
    expect(bend({ port: 80 })).toBeNull();
    expect(bend({ client: 'web', next: 'https://evil.example/' })).toBeNull();
    expect(bend({ client: 'web', next: '//evil.example' })).toBeNull();
    expect(bend({ client: 'web', next: '/account//evil.example' })).toBeNull();
    expect(bend({ client: 'web', next: '/account/new-company/?next=%2Faccount%2Fbilling%2F' })).toMatchObject({ client: 'web' });
    expect(parseFlowCookie('not-json')).toBeNull();
    expect(serializeFlowCookie(null, false)).toContain('Max-Age=0');
    expect(flowCookieName(false)).toBe('volt_oauth');
  });
});

class FakeGoogle implements GoogleGateway {
  identity: GoogleIdentity = { sub: 'g-1', email: 'ada@gmail.com', emailVerified: true, name: 'Ada L' };
  fail = false;
  calls: Array<{ code: string; verifier: string; nonce: string }> = [];
  async identify(code: string, flow: { verifier: string; nonce: string }) {
    this.calls.push({ code, verifier: flow.verifier, nonce: flow.nonce });
    if (this.fail) throw new Error('Google token exchange failed: 400 invalid_grant');
    return this.identity;
  }
}

/** Minimal express response double. */
function fakeRes() {
  const r = {
    statusCode: 200,
    headers: {} as Record<string, string | string[]>,
    location: null as string | null,
    body: null as string | null,
    setHeader(k: string, v: string | string[]) { r.headers[k.toLowerCase()] = v; },
    redirect(code: number, to: string) { r.statusCode = code; r.location = to; },
    status(code: number) { r.statusCode = code; return r; },
    type() { return r; },
    send(b: string) { r.body = b; },
    cookies(): string[] { const c = r.headers['set-cookie']; return c == null ? [] : Array.isArray(c) ? c : [c]; },
  };
  return r;
}
const cookieValue = (headers: string[], name: string) => headers.map((h) => h.split(';')[0]!).find((h) => h.startsWith(`${name}=`))?.slice(name.length + 1);

describe.skipIf(!dbTestsEnabled())('Google sign-in', () => {
  let google: FakeGoogle;
  let auth: AuthService;
  let svc: GoogleAuthService;
  let ctl: GoogleAuthController;
  const COOKIE = flowCookieName(false);

  const start = (query: Record<string, string>, ip = '9.9.9.9') => {
    const res = fakeRes();
    ctl.start({ query, ip, headers: {} } as never, res as never);
    return res;
  };
  const callback = async (query: Record<string, string>, cookie?: string, ip = '9.9.9.9') => {
    const res = fakeRes();
    await ctl.callback({ query, ip, headers: cookie ? { cookie: `${COOKIE}=${cookie}` } : {} } as never, res as never);
    return res;
  };
  /** start + callback as one browser would do it. */
  const roundTrip = async (query: Record<string, string>) => {
    const s = start(query);
    const flowCookie = cookieValue(s.cookies(), COOKIE)!;
    const state = new URL(s.location!).searchParams.get('state')!;
    return callback({ code: 'google-code', state }, flowCookie);
  };
  const mk = (data: Record<string, unknown>) => prisma.user.create({ data: { name: 'N', passwordHash: 'x', ...data } as never });

  beforeEach(async () => {
    await prisma.$executeRawUnsafe('TRUNCATE users, teams, workspaces CASCADE');
    delete process.env.WEB_ORIGINS;
    delete process.env.PUBLIC_URL;
    process.env.WEB_APP_URL = 'http://site.volt.test';
    google = new FakeGoogle();
    auth = new AuthService(MailService.disabled());
    svc = new GoogleAuthService(auth, CONFIG, google);
    ctl = new GoogleAuthController(svc);
  });

  afterAll(async () => {
    delete process.env.WEB_APP_URL;
    await prisma.$disconnect();
  });

  describe('accounts', () => {
    it('creates a verified account without a password for a new person', async () => {
      const u = await svc.resolveUser(google.identity);
      expect(u).toMatchObject({ email: 'ada@gmail.com', name: 'Ada L', passwordHash: null, googleSub: 'g-1' });
      expect(u.emailVerifiedAt).not.toBeNull();
      const me = await auth.me(u.id, null);
      expect(me).toMatchObject({ hasPassword: false, googleLinked: true, emailVerified: true });
    });

    it('returns the same account the next time, even after the Google address changed', async () => {
      const a = await svc.resolveUser(google.identity);
      const b = await svc.resolveUser({ ...google.identity, email: 'renamed@gmail.com' });
      expect(b.id).toBe(a.id);
      expect(b.email).toBe('ada@gmail.com');
      expect(await prisma.user.count()).toBe(1);
    });

    it('links to a verified account with the same address and keeps its password', async () => {
      const hash = await argon2.hash('my-password');
      const old = await mk({ email: 'Ada@Gmail.com', passwordHash: hash, emailVerifiedAt: new Date() });
      const s = await lucia.createSession(old.id, { deviceId: null });
      const u = await svc.resolveUser(google.identity);
      expect(u.id).toBe(old.id);
      expect(u.googleSub).toBe('g-1');
      expect(u.passwordHash).toBe(hash);
      expect((await lucia.validateSession(s.id)).session).not.toBeNull();
    });

    it('linking to an account that never proved its address drops its password and sessions', async () => {
      const squatter = await mk({ email: 'ada@gmail.com', passwordHash: await argon2.hash('attacker-pw'), emailVerifiedAt: null });
      const s = await lucia.createSession(squatter.id, { deviceId: null });
      const u = await svc.resolveUser(google.identity);
      expect(u.id).toBe(squatter.id);
      expect(u.passwordHash).toBeNull();
      expect(u.emailVerifiedAt).not.toBeNull();
      expect((await lucia.validateSession(s.id)).session).toBeNull();
      await expect(auth.login({ email: 'ada@gmail.com', password: 'attacker-pw' })).rejects.toMatchObject({ code: 'INVALID_CREDENTIALS' });
    });

    it('refuses an address Google has not verified', async () => {
      await expect(svc.resolveUser({ ...google.identity, emailVerified: false })).rejects.toMatchObject({ reason: 'unverified' });
      expect(await prisma.user.count()).toBe(0);
    });

    it('refuses a disabled account, linked or not', async () => {
      await mk({ email: 'ada@gmail.com', active: false, emailVerifiedAt: new Date() });
      await expect(svc.resolveUser(google.identity)).rejects.toMatchObject({ reason: 'disabled' });
      await prisma.user.updateMany({ data: { googleSub: 'g-1' } });
      await expect(svc.resolveUser(google.identity)).rejects.toMatchObject({ reason: 'disabled' });
    });

    it('never re-points an account that is linked to another Google account', async () => {
      await mk({ email: 'ada@gmail.com', googleSub: 'g-other', emailVerifiedAt: new Date() });
      await expect(svc.resolveUser(google.identity)).rejects.toBeInstanceOf(GoogleSignInError);
      expect((await prisma.user.findFirstOrThrow()).googleSub).toBe('g-other');
    });

    it('a Google-only account cannot sign in or change password with a password, but can add one by reset', async () => {
      const u = await svc.resolveUser(google.identity);
      await expect(auth.login({ email: 'ada@gmail.com', password: 'anything' })).rejects.toMatchObject({ code: 'INVALID_CREDENTIALS' });
      await expect(auth.changePassword(u.id, { currentPassword: 'x', newPassword: 'long-enough' })).rejects.toMatchObject({ code: 'NO_PASSWORD' });
      const token = (await auth.issueToken(u.id, u.email, 'PASSWORD_RESET' as never))!;
      await auth.resetPassword({ token, password: 'added-later' }, '1.1.1.1');
      const ok = await auth.login({ email: 'ada@gmail.com', password: 'added-later' });
      expect(ok.user.id).toBe(u.id);
      expect((await auth.me(u.id, null)).hasPassword).toBe(true);
    });
  });

  describe('routes', () => {
    it('says whether Google is offered', () => {
      expect(ctl.providers()).toEqual({ google: true });
      const off = new GoogleAuthController(new GoogleAuthService(auth, null));
      expect(off.providers()).toEqual({ google: false });
      expect(() => off.start({ query: { client: 'web' }, ip: '1.1.1.1', headers: {} } as never, fakeRes() as never)).toThrow(AppError);
    });

    it('start sets the flow cookie and goes to Google', () => {
      const s = start({ client: 'web', next: '/account/billing/' });
      expect(s.statusCode).toBe(302);
      expect(s.location).toMatch(/^https:\/\/accounts\.google\.com\//);
      const flow = parseFlowCookie(cookieValue(s.cookies(), COOKIE));
      expect(flow).toMatchObject({ client: 'web', next: '/account/billing/' });
      expect(new URL(s.location!).searchParams.get('state')).toBe(flow!.state);
      expect(new URL(s.location!).searchParams.get('code_challenge')).toBe(pkceChallenge(flow!.verifier));
    });

    it.each([
      ['no client', {}],
      ['an outside next', { client: 'web', next: 'https://evil.example/' }],
      ['a low port', { client: 'desktop', port: '80', challenge: pkceChallenge(VERIFIER) }],
      ['a missing challenge', { client: 'desktop', port: '50000' }],
    ])('start refuses %s', (_n, query) => {
      expect(() => start(query as Record<string, string>)).toThrow(AppError);
    });

    it('website: signs in, sets the session cookie and returns to the site', async () => {
      const r = await roundTrip({ client: 'web', next: '/account/billing/' });
      expect(r.location).toBe('http://site.volt.test/account/billing/');
      const sessionId = cookieValue(r.cookies(), lucia.sessionCookieName)!;
      const { user } = await lucia.validateSession(sessionId);
      expect(user?.email).toBe('ada@gmail.com');
      // The flow cookie is cleared, and Google got our verifier and nonce.
      expect(r.cookies().some((c) => c.startsWith(`${COOKIE}=;`) && c.includes('Max-Age=0'))).toBe(true);
      expect(google.calls).toHaveLength(1);
      expect(await prisma.device.count({ where: { platform: 'web' } })).toBe(1);
    });

    it('callback refuses a missing cookie and a wrong state, and never calls Google', async () => {
      const s = start({ client: 'web' });
      const flowCookie = cookieValue(s.cookies(), COOKIE)!;
      const state = new URL(s.location!).searchParams.get('state')!;
      expect((await callback({ code: 'c', state })).statusCode).toBe(400);
      expect((await callback({ code: 'c', state: 'x'.repeat(state.length) }, flowCookie)).statusCode).toBe(400);
      expect((await callback({ code: 'c' }, flowCookie)).statusCode).toBe(400);
      expect(google.calls).toHaveLength(0);
      expect(await prisma.user.count()).toBe(0);
    });

    it('website: sends refusals back to the sign-in page with a reason', async () => {
      const s = start({ client: 'web' });
      const flowCookie = cookieValue(s.cookies(), COOKIE)!;
      const state = new URL(s.location!).searchParams.get('state')!;
      expect((await callback({ error: 'access_denied', state }, flowCookie)).location).toBe('http://site.volt.test/signin/?google=denied');
      google.fail = true;
      expect((await callback({ code: 'c', state }, flowCookie)).location).toBe('http://site.volt.test/signin/?google=failed');
      google.fail = false;
      google.identity = { ...google.identity, emailVerified: false };
      const r = await callback({ code: 'c', state }, flowCookie);
      expect(r.location).toBe('http://site.volt.test/signin/?google=unverified');
      expect(cookieValue(r.cookies(), lucia.sessionCookieName)).toBeUndefined();
    });

    it('desktop: hands a one-time code to the loopback address, redeemable once with the verifier', async () => {
      const r = await roundTrip({ client: 'desktop', port: '51234', challenge: pkceChallenge(VERIFIER) });
      const to = new URL(r.location!);
      expect(to.origin).toBe('http://127.0.0.1:51234');
      // No browser session for a desktop sign-in.
      expect(cookieValue(r.cookies(), lucia.sessionCookieName)).toBeUndefined();
      const code = to.searchParams.get('code')!;
      const device = { label: 'mac (macos)', platform: 'macos' as const, appVersion: '0.6.0' };

      await expect(svc.exchangeDesktopCode({ code, verifier: 'w'.repeat(43), device }, '2.2.2.2')).rejects.toMatchObject({ code: 'TOKEN_INVALID' });
      const out = await ctl.exchange({ code, verifier: VERIFIER, device }, { ip: '2.2.2.2' } as never);
      expect(out.user.email).toBe('ada@gmail.com');
      expect(out.device?.label).toBe('mac (macos)');
      expect((await lucia.validateSession(out.sessionId)).session?.deviceId).toBe(out.device!.id);
      await expect(svc.exchangeDesktopCode({ code, verifier: VERIFIER, device }, '2.2.2.2')).rejects.toMatchObject({ code: 'TOKEN_INVALID' });
    });

    it('desktop: an expired code is refused, and refusals go to the loopback address', async () => {
      const r = await roundTrip({ client: 'desktop', port: '51234', challenge: pkceChallenge(VERIFIER) });
      const code = new URL(r.location!).searchParams.get('code')!;
      await prisma.authToken.updateMany({ data: { expiresAt: new Date(Date.now() - 1000) } });
      await expect(svc.exchangeDesktopCode({ code, verifier: VERIFIER }, '2.2.2.2')).rejects.toMatchObject({ code: 'TOKEN_INVALID' });

      google.fail = true;
      const bad = await roundTrip({ client: 'desktop', port: '51234', challenge: pkceChallenge(VERIFIER) });
      expect(bad.location).toBe('http://127.0.0.1:51234/?error=failed');
    });

    it('limits failed exchanges per address', async () => {
      const bad = { code: 'c'.repeat(43), verifier: VERIFIER };
      for (let i = 0; i < 20; i++) await expect(svc.exchangeDesktopCode(bad, '3.3.3.3')).rejects.toMatchObject({ code: 'TOKEN_INVALID' });
      await expect(svc.exchangeDesktopCode(bad, '3.3.3.3')).rejects.toMatchObject({ code: 'RATE_LIMITED' });
    });
  });
});
