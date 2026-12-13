import { describe, it, expect, vi } from 'vitest';
import { AuthExtInput, runAuthExt, type AuthExtDeps } from './auth-ext';
import { createDeepLinkRouter } from './deeplink';

const INVITE = 'A'.repeat(32);
const TOKEN = 'b'.repeat(43);

function setup(responder: (path: string, init?: RequestInit) => Response, user: { email: string } | null = { email: 'me@x.io' }) {
  const router = createDeepLinkRouter({ handleWidgetUrl: () => {}, notify: () => {}, verifyEmail: async () => true });
  router.setReady();
  const calls: Array<{ path: string; init?: RequestInit }> = [];
  const respond = async (path: string, init?: RequestInit) => {
    calls.push({ path, init });
    return responder(path, init);
  };
  const deps: AuthExtDeps = {
    router,
    publicFetch: respond,
    authedFetch: respond,
    currentUser: () => user,
    expireSession: vi.fn(async () => {}),
    refreshWorkspaces: vi.fn(async () => ({})),
  };
  const run = (i: AuthExtInput) => runAuthExt(AuthExtInput.parse(i), deps);
  return { router, deps, calls, run };
}
const err = (status: number, code: string) => Response.json({ error: { code, message: code } }, { status });

describe('reset password: the token never reaches the renderer', () => {
  it('main attaches the stored token; results and state never contain it', async () => {
    const t = setup(() => Response.json({ email: 'other@x.io' }));
    t.router.handle(`volt://reset/${TOKEN}`);
    const state = await t.run({ op: 'state' });
    expect(state).toEqual({ invite: false, reset: true, item: false });
    const out = await t.run({ op: 'resetPassword', password: 'newpassword1' });
    expect(out).toEqual({ ok: true, email: 'other@x.io' });
    expect(JSON.parse(t.calls[0]!.init!.body as string)).toEqual({ token: TOKEN, password: 'newpassword1' });
    expect(JSON.stringify([state, out])).not.toContain(TOKEN);
    expect(t.router.hasReset()).toBe(false);
    expect(t.deps.expireSession).not.toHaveBeenCalled();
  });
  it('the input schema has no field that could carry a token', () => {
    expect(AuthExtInput.parse({ op: 'resetPassword', password: 'newpassword1', token: 'x' })).toEqual({
      op: 'resetPassword',
      password: 'newpassword1',
    });
  });
  it('signs out locally only when the reset account is the signed-in one', async () => {
    const t = setup(() => Response.json({ email: 'ME@x.io' }));
    t.router.handle(`volt://reset/${TOKEN}`);
    await t.run({ op: 'resetPassword', password: 'newpassword1' });
    expect(t.deps.expireSession).toHaveBeenCalledTimes(1);
  });
  it('TOKEN_INVALID drops the slot; no pending link means no request', async () => {
    const t = setup(() => err(400, 'TOKEN_INVALID'));
    expect(await t.run({ op: 'resetPassword', password: 'newpassword1' })).toMatchObject({ ok: false, code: 'TOKEN_INVALID' });
    expect(t.calls).toHaveLength(0);
    t.router.handle(`volt://reset/${TOKEN}`);
    expect(await t.run({ op: 'resetPassword', password: 'newpassword1' })).toMatchObject({ code: 'TOKEN_INVALID' });
    expect(t.router.hasReset()).toBe(false);
  });
  it('rejects short passwords at the boundary', () => {
    expect(() => AuthExtInput.parse({ op: 'resetPassword', password: 'short' })).toThrow();
  });
});

describe('forgot password and verification', () => {
  it('forgot returns the same shape for any account and surfaces 429', async () => {
    const ok = setup(() => Response.json({ mailConfigured: true }));
    expect(await ok.run({ op: 'forgotPassword', email: 'a@x.io' })).toEqual({ ok: true, mailConfigured: true });
    const limited = setup(() => err(429, 'RATE_LIMITED'));
    expect(await limited.run({ op: 'forgotPassword', email: 'a@x.io' })).toMatchObject({ ok: false, code: 'RATE_LIMITED' });
  });
  it('account info and resend verification', async () => {
    const t = setup((p) => (p.endsWith('/me') ? Response.json({ emailVerified: false, mailConfigured: true }) : new Response(null, { status: 204 })));
    expect(await t.run({ op: 'accountInfo' })).toEqual({ emailVerified: false, mailConfigured: true, emailNotifications: null });
    expect(await t.run({ op: 'resendVerification' })).toEqual({ ok: true });
  });
  it('network failures become a result, not a throw', async () => {
    const t = setup(() => { throw new Error('offline'); });
    expect(await t.run({ op: 'forgotPassword', email: 'a@x.io' })).toMatchObject({ ok: false, code: 'NETWORK' });
  });
});

describe('deep-link invite flow', () => {
  it('preview uses the slot code and returns only the preview fields; no auto-join', async () => {
    const t = setup(() => Response.json({ teamName: 'Acme', inviterName: 'Sam', role: 'EDITOR', expiresAt: 'x', code: 'secret' }));
    t.router.handle(`volt://invite/${INVITE}`);
    const out = await t.run({ op: 'invitePreview' });
    expect(out).toEqual({ ok: true, teamName: 'Acme', inviterName: 'Sam', role: 'EDITOR', expiresAt: 'x', gen: 1 });
    expect(t.calls.map((c) => c.path)).toEqual([`/api/teams/invite/${INVITE}`]);
    expect(t.router.hasInvite()).toBe(true);
  });
  it('accept joins, clears the slot and refreshes workspaces once', async () => {
    const t = setup(() => Response.json({ team: { name: 'Acme' } }));
    t.router.handle(`volt://invite/${INVITE}`);
    expect(await t.run({ op: 'inviteAccept', gen: t.router.inviteGeneration() })).toEqual({ ok: true, teamName: 'Acme' });
    expect(t.calls[0]).toMatchObject({ path: `/api/teams/invite/${INVITE}/accept` });
    expect(t.router.hasInvite()).toBe(false);
    expect(t.deps.refreshWorkspaces).toHaveBeenCalledTimes(1);
  });
  it('email mismatch and unverified keep the slot (sign out / verify, then retry); expired clears it', async () => {
    for (const [code, kept] of [['INVITE_EMAIL_MISMATCH', true], ['EMAIL_NOT_VERIFIED', true], ['INVITE_EXPIRED', false], ['INVITE_ALREADY_ACCEPTED', false]] as const) {
      const t = setup(() => err(403, code));
      t.router.handle(`volt://invite/${INVITE}`);
      expect(await t.run({ op: 'invitePreview' })).toMatchObject({ ok: false, code });
      expect(t.router.hasInvite()).toBe(kept);
    }
  });
  it('logged out: nothing is requested from the renderer side until sign-in, the slot is held', async () => {
    const t = setup(() => { throw new Error('Not logged in.'); }, null);
    t.router.handle(`volt://invite/${INVITE}`);
    expect(await t.run({ op: 'state' })).toEqual({ invite: true, reset: false, item: false });
    expect(await t.run({ op: 'invitePreview' })).toMatchObject({ ok: false, code: 'NETWORK' });
    expect(t.router.hasInvite()).toBe(true);
  });
  it('dismiss clears the slot; no invite means no request', async () => {
    const t = setup(() => Response.json({}));
    expect(await t.run({ op: 'inviteAccept', gen: 0 })).toMatchObject({ code: 'NO_INVITE' });
    t.router.handle(`volt://invite/${INVITE}`);
    await t.run({ op: 'inviteDismiss' });
    expect(t.router.hasInvite()).toBe(false);
    expect(t.calls).toHaveLength(0);
  });
});

describe('adversarial auth-ext (tester)', () => {
  it('schema strips renderer-supplied code/token; accept uses the slot code only', async () => {
    const t = setup(() => Response.json({ team: { name: 'Acme' } }));
    t.router.handle(`volt://invite/${INVITE}`);
    const parsed = AuthExtInput.parse({ op: 'inviteAccept', gen: t.router.inviteGeneration(), code: 'Z'.repeat(32), token: 'x' });
    expect(parsed).toEqual({ op: 'inviteAccept', gen: t.router.inviteGeneration() });
    await runAuthExt(parsed, t.deps);
    expect(t.calls[0]!.path).toBe(`/api/teams/invite/${INVITE}/accept`);
  });
  it('rejects unknown ops and bad input at the boundary', () => {
    expect(() => AuthExtInput.parse({ op: 'setInvite', code: INVITE })).toThrow();
    expect(() => AuthExtInput.parse({ op: 'forgotPassword', email: 'nope' })).toThrow();
    expect(() => AuthExtInput.parse({ op: 'resetPassword', password: 'x'.repeat(257) })).toThrow();
    expect(() => AuthExtInput.parse(null)).toThrow();
  });
  it('invite never auto-joins: a pending invite plus state/preview issue zero accept calls', async () => {
    const t = setup(() => Response.json({ teamName: 'A', inviterName: 'B', role: 'EDITOR', expiresAt: 'x' }));
    t.router.handle(`volt://invite/${INVITE}`);
    await t.run({ op: 'state' });
    await t.run({ op: 'invitePreview' });
    expect(t.calls.some((c) => c.path.endsWith('/accept') || c.init?.method === 'POST')).toBe(false);
  });
  it('error codes: every backend code is passed through and slot policy holds', async () => {
    for (const [status, code, kept] of [
      [404, 'INVITE_NOT_FOUND', false], [409, 'INVITE_ALREADY_ACCEPTED', false], [410, 'INVITE_EXPIRED', false],
      [403, 'INVITE_EMAIL_MISMATCH', true], [403, 'EMAIL_NOT_VERIFIED', true], [429, 'RATE_LIMITED', true],
    ] as const) {
      for (const op of ['invitePreview', 'inviteAccept'] as const) {
        const t = setup(() => err(status, code));
        t.router.handle(`volt://invite/${INVITE}`);
        expect(await t.run(op === 'inviteAccept' ? { op, gen: t.router.inviteGeneration() } : { op })).toMatchObject({ ok: false, code });
        expect(t.router.hasInvite()).toBe(kept);
      }
    }
  });
  it('reset: RATE_LIMITED and network errors keep the token for retry; only TOKEN_INVALID drops it', async () => {
    const t = setup(() => err(429, 'RATE_LIMITED'));
    t.router.handle(`volt://reset/${TOKEN}`);
    expect(await t.run({ op: 'resetPassword', password: 'newpassword1' })).toMatchObject({ code: 'RATE_LIMITED' });
    expect(t.router.hasReset()).toBe(true);
    const n = setup(() => { throw new Error('offline'); });
    n.router.handle(`volt://reset/${TOKEN}`);
    expect(await n.run({ op: 'resetPassword', password: 'newpassword1' })).toMatchObject({ code: 'NETWORK' });
    expect(n.router.hasReset()).toBe(true);
  });
  it('reset signs out nobody when logged out or when the email differs or is absent', async () => {
    for (const [user, body] of [[null, { email: 'a@x.io' }], [{ email: 'me@x.io' }, {}], [{ email: 'me@x.io' }, { email: 'o@x.io' }]] as const) {
      const t = setup(() => Response.json(body), user as { email: string } | null);
      t.router.handle(`volt://reset/${TOKEN}`);
      await t.run({ op: 'resetPassword', password: 'newpassword1' });
      expect(t.deps.expireSession).not.toHaveBeenCalled();
    }
  });
  it('old server: /me without new fields, 404 on new endpoints', async () => {
    const t = setup((p) => (p.endsWith('/me') ? Response.json({ id: '1', email: 'a@x.io' }) : err(404, 'NOT_FOUND')));
    expect(await t.run({ op: 'accountInfo' })).toEqual({ emailVerified: null, mailConfigured: false, emailNotifications: null });
    expect(await t.run({ op: 'forgotPassword', email: 'a@x.io' })).toMatchObject({ ok: false, code: 'NOT_FOUND' });
    expect(await t.run({ op: 'resendVerification' })).toMatchObject({ ok: false });
    t.router.handle(`volt://invite/${INVITE}`);
    expect(await t.run({ op: 'invitePreview' })).toMatchObject({ ok: false, code: 'NOT_FOUND' });
    expect(t.router.hasInvite()).toBe(true);
  });
  it('non-JSON error body falls back to HTTP_<status>', async () => {
    const t = setup(() => new Response('<html>', { status: 502 }));
    expect(await t.run({ op: 'forgotPassword', email: 'a@x.io' })).toMatchObject({ ok: false, code: 'HTTP_502' });
  });
  it('invite code is URL-encoded safely in the request path', async () => {
    const t = setup(() => Response.json({}));
    t.router.handle(`volt://invite/${INVITE}`);
    await t.run({ op: 'invitePreview' });
    expect(t.calls[0]!.path).not.toMatch(/[?#]/);
  });
  it('a newer invite link replaces the slot; the next preview describes the new invite', async () => {
    const B = 'B'.repeat(32);
    const t = setup((p) =>
      Response.json(p.includes(B) ? { teamName: 'Beta', inviterName: 'Bo', role: 'VIEWER', expiresAt: 'x' } : { teamName: 'Acme', inviterName: 'Sam', role: 'EDITOR', expiresAt: 'x' }),
    );
    t.router.handle(`volt://invite/${INVITE}`);
    expect(await t.run({ op: 'invitePreview' })).toMatchObject({ teamName: 'Acme' });
    t.router.handle(`volt://invite/${B}`);
    expect(await t.run({ op: 'invitePreview' })).toMatchObject({ teamName: 'Beta', inviterName: 'Bo', role: 'VIEWER' });
  });
  it('keepInviteOnLogout is wired to the router flag', async () => {
    const t = setup(() => Response.json({}));
    t.router.handle(`volt://invite/${INVITE}`);
    await t.run({ op: 'keepInviteOnLogout' });
    t.router.onLogout();
    expect(t.router.hasInvite()).toBe(true);
  });
  it('accept with a stale generation is refused without calling the backend; fresh gen works', async () => {
    const B = 'B'.repeat(32);
    const t = setup(() => Response.json({ team: { name: 'Beta' } }));
    t.router.handle(`volt://invite/${INVITE}`);
    const first = (await t.run({ op: 'invitePreview' })) as { gen: number };
    t.router.handle(`volt://invite/${B}`);
    expect(await t.run({ op: 'inviteAccept', gen: first.gen })).toMatchObject({ ok: false, code: 'INVITE_CHANGED' });
    expect(t.calls.filter((c) => c.path.endsWith('/accept'))).toHaveLength(0);
    expect(t.router.peekInvite()).toBe(B);
    expect(await t.run({ op: 'inviteAccept', gen: t.router.inviteGeneration() })).toMatchObject({ ok: true });
  });
  it('keepResetOnLogout keeps the reset slot through exactly one logout (signed-in reset link)', async () => {
    const t = setup(() => Response.json({}));
    t.router.handle(`volt://reset/${TOKEN}`);
    await t.run({ op: 'keepResetOnLogout' });
    t.router.onLogout();
    expect(t.router.hasReset()).toBe(true);
    t.router.onLogout();
    expect(t.router.hasReset()).toBe(false);
  });
});

describe('F6-01 item link slot', () => {
  const WS = '11111111-1111-4111-8111-111111111111';
  const ID = '22222222-2222-4222-8222-222222222222';
  it('is taken once by the signed-in renderer, makes no request and never touches invite/reset', async () => {
    const t = setup(() => Response.json({}));
    t.router.handle(`volt://item/${WS}/r/${ID}`);
    expect(await t.run({ op: 'state' })).toEqual({ invite: false, reset: false, item: true });
    expect(await t.run({ op: 'itemTake' })).toEqual({ ok: true, item: { workspaceId: WS, type: 'r', id: ID } });
    expect(await t.run({ op: 'itemTake' })).toEqual({ ok: true, item: null });
    expect(t.calls).toHaveLength(0);
  });
  it('dismiss drops it (skip sign-in)', async () => {
    const t = setup(() => Response.json({}));
    t.router.handle(`volt://item/${WS}/f/${ID}`);
    await t.run({ op: 'itemDismiss' });
    expect(t.router.hasItem()).toBe(false);
  });
});
