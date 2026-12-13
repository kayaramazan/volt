import { describe, expect, it, vi } from 'vitest';
import { ApiError, createClient, safeAccountPath, signInUrl, toApiError } from './api';

function json(status: number, body: unknown) {
  return new Response(body === undefined ? null : JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });
}

function client(res: Response | Error) {
  const fetch = vi.fn(async () => {
    if (res instanceof Error) throw res;
    return res;
  });
  const onUnauthorized = vi.fn();
  const request = createClient({ base: 'https://api.example/api', fetch: fetch as unknown as typeof globalThis.fetch, onUnauthorized });
  return { request, fetch, onUnauthorized };
}

describe('account API client', () => {
  it('sends credentials: include and JSON, and never an Authorization header', async () => {
    const { request, fetch } = client(json(200, { ok: true }));
    await request('/orgs/1/invites', { body: { email: 'a@b.c' } });
    const [url, init] = fetch.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe('https://api.example/api/orgs/1/invites');
    expect(init.credentials).toBe('include');
    expect(init.method).toBe('POST');
    expect(init.body).toBe('{"email":"a@b.c"}');
    expect((init.headers as Record<string, string>)['Content-Type']).toBe('application/json');
    expect(init.headers).not.toHaveProperty('Authorization');
  });

  it('GET by default without a body', async () => {
    const { request, fetch } = client(json(200, { a: 1 }));
    await expect(request('/me/account')).resolves.toEqual({ a: 1 });
    const [, init] = fetch.mock.calls[0] as unknown as [string, RequestInit];
    expect(init.method).toBe('GET');
    expect(init.body).toBeUndefined();
    expect(init.credentials).toBe('include');
  });

  it('returns undefined for 204', async () => {
    const { request } = client(new Response(null, { status: 204 }));
    await expect(request('/orgs/1', { method: 'DELETE' })).resolves.toBeUndefined();
  });

  it('redirects to sign-in once on a 401 of a signed-in call and still rejects', async () => {
    const { request, onUnauthorized } = client(json(401, { error: { code: 'UNAUTHORIZED', message: 'No session' } }));
    await expect(request('/me/account')).rejects.toMatchObject({ status: 401, code: 'UNAUTHORIZED' });
    expect(onUnauthorized).toHaveBeenCalledTimes(1);
  });

  it('does not redirect on 401 when redirectOn401 is false (sign-in form, session probe)', async () => {
    const { request, onUnauthorized } = client(
      json(401, { error: { code: 'INVALID_CREDENTIALS', message: 'Invalid email or password.' } }),
    );
    await expect(request('/auth/login', { body: {}, redirectOn401: false })).rejects.toMatchObject({
      code: 'INVALID_CREDENTIALS',
    });
    expect(onUnauthorized).not.toHaveBeenCalled();
  });

  it('does not redirect on 403', async () => {
    const { request, onUnauthorized } = client(json(403, { error: { code: 'COMPANY_ROLE', message: 'x' } }));
    await expect(request('/billing/org/1')).rejects.toMatchObject({ status: 403, code: 'COMPANY_ROLE' });
    expect(onUnauthorized).not.toHaveBeenCalled();
  });

  it('maps a 402 with top-level details and a 409 with extra fields', async () => {
    const details = { limit: 'seats', max: 5, used: 5, plan: 'BUSINESS', upgradable: true };
    const a = client(json(402, { error: { code: 'PLAN_LIMIT_EXCEEDED', message: 'Limit' }, details }));
    const e402 = await a.request('/orgs/1/invites', { body: {} }).catch((e: unknown) => e);
    expect(e402).toBeInstanceOf(ApiError);
    expect(e402).toMatchObject({ status: 402, code: 'PLAN_LIMIT_EXCEEDED', details });

    const b = client(json(409, { error: { code: 'GUEST_NOT_ALLOWED', message: 'Guest' }, name: 'Ada' }));
    const e409 = await b.request('/x', { body: {} }).catch((e: unknown) => e);
    expect(e409).toMatchObject({ status: 409, code: 'GUEST_NOT_ALLOWED', extra: { name: 'Ada' } });
  });

  it('maps a thrown fetch to NETWORK (status 0)', async () => {
    const { request, onUnauthorized } = client(new TypeError('Failed to fetch'));
    await expect(request('/me/account')).rejects.toMatchObject({ status: 0, code: 'NETWORK' });
    expect(onUnauthorized).not.toHaveBeenCalled();
  });

  it('maps a non-JSON error body to HTTP_<status>', async () => {
    const { request } = client(new Response('Bad gateway', { status: 502 }));
    await expect(request('/me/account')).rejects.toMatchObject({ status: 502, code: 'HTTP_502' });
  });

  it('toApiError keeps nested validation details', () => {
    const e = toApiError(400, { error: { code: 'VALIDATION_ERROR', message: 'Invalid input.', details: [{ path: ['email'] }] } });
    expect(e.details).toEqual([{ path: ['email'] }]);
    expect(e.extra).toEqual({});
  });
});

describe('safe redirect targets', () => {
  it('accepts account paths with simple queries', () => {
    expect(safeAccountPath('/account/billing/')).toBe('/account/billing/');
    expect(safeAccountPath('/account/billing/?checkout=cancel')).toBe('/account/billing/?checkout=cancel');
  });

  it('rejects other origins and paths', () => {
    for (const bad of ['https://evil.example/account/', '//evil.example/account/', '/pricing/', '/account//x', 'javascript:alert(1)', null, '']) {
      expect(safeAccountPath(bad)).toBe('/account/');
    }
  });

  it('builds the sign-in URL with next', () => {
    expect(signInUrl('/account/members/')).toBe('/signin/?next=%2Faccount%2Fmembers%2F');
    expect(signInUrl('/elsewhere')).toBe('/signin/');
    expect(signInUrl()).toBe('/signin/');
  });
});

describe('sign-up target', () => {
  it('signed-in visitors skip sign-up and go where the button meant', async () => {
    const { signedInSignUpTarget } = await import('./api');
    const start = '/account/new-company/?next=%2Faccount%2Fbilling%2F';
    expect(signedInSignUpTarget('?plan=business', null)).toBe(start);
    expect(signedInSignUpTarget('?plan=business', { role: 'OWNER' })).toBe('/account/billing/');
    expect(signedInSignUpTarget('?plan=business', { role: 'ADMIN' })).toBe('/account/billing/');
    expect(signedInSignUpTarget('?plan=business', { role: 'MEMBER' })).toBe('/account/');
    expect(signedInSignUpTarget('?next=%2Faccount%2Fbilling%2F', null)).toBe('/account/billing/');
    expect(signedInSignUpTarget('', { role: 'MEMBER' })).toBe('/account/');
  });

  it('honours next from the allow-list, then plan=business, then Overview', async () => {
    const { signUpTarget } = await import('./api');
    expect(signUpTarget('?next=%2Faccount%2Fbilling%2F')).toBe('/account/billing/');
    expect(signUpTarget('?next=%2Faccount%2Fbilling%2F&plan=business')).toBe('/account/billing/');
    expect(signUpTarget('?next=https%3A%2F%2Fevil.example%2F&plan=business')).toBe('/account/new-company/?next=%2Faccount%2Fbilling%2F');
    expect(signUpTarget('?plan=business')).toBe('/account/new-company/?next=%2Faccount%2Fbilling%2F');
    expect(signUpTarget('?plan=pro')).toBe('/account/');
    expect(signUpTarget('')).toBe('/account/');
  });
});

describe('frame guard and handoff params', () => {
  it('isFramed: top window false, framed true, unreadable top true', async () => {
    const { isFramed } = await import('./api');
    const self = {};
    expect(isFramed({ top: self, self })).toBe(false);
    expect(isFramed({ top: {}, self })).toBe(true);
    const crossOrigin = Object.defineProperty({ self }, 'top', {
      get() {
        throw new Error('SecurityError');
      },
    }) as { top: unknown; self: unknown };
    expect(isFramed(crossOrigin)).toBe(true);
  });

  it('reads the handoff token from the fragment only', async () => {
    const { readHandoffParams } = await import('./api');
    expect(readHandoffParams('#token=abc&to=%2Faccount%2Fbilling%2F')).toEqual({ token: 'abc', to: '/account/billing/' });
    expect(readHandoffParams('#token=new')).toEqual({ token: 'new', to: null });
    expect(readHandoffParams('')).toEqual({ token: null, to: null });
    expect(readHandoffParams('#token=')).toEqual({ token: null, to: null });
  });

  it('a query-string token is stripped (and never read), other params kept', async () => {
    const { queryWithoutToken } = await import('./api');
    expect(queryWithoutToken('?token=old&to=%2Faccount%2F')).toBe('');
    expect(queryWithoutToken('?next=%2Faccount%2Fbilling%2F&token=old')).toBe('?next=%2Faccount%2Fbilling%2F');
    expect(queryWithoutToken('?next=%2Faccount%2F')).toBeNull();
    expect(queryWithoutToken('')).toBeNull();
  });

  it('sign-in link keeps an allowed next only', async () => {
    const { signInHrefFrom } = await import('./api');
    expect(signInHrefFrom('?next=%2Faccount%2Fbilling%2F')).toBe('/signin/?next=%2Faccount%2Fbilling%2F');
    expect(signInHrefFrom('?next=https%3A%2F%2Fevil.example')).toBe('/signin/');
    expect(signInHrefFrom('?plan=business')).toBe(
      `/signin/?next=${encodeURIComponent('/account/new-company/?next=%2Faccount%2Fbilling%2F')}`,
    );
  });
});

describe('Google sign-in links', () => {
  it('starts on the API and keeps an account path', async () => {
    const { googleStartUrl } = await import('./api');
    expect(googleStartUrl('https://api.x/api')).toBe('https://api.x/api/auth/google/start?client=web');
    expect(googleStartUrl('https://api.x/api', '/account/')).toBe('https://api.x/api/auth/google/start?client=web');
    expect(googleStartUrl('https://api.x/api', '/account/billing/')).toBe(
      'https://api.x/api/auth/google/start?client=web&next=%2Faccount%2Fbilling%2F',
    );
    expect(googleStartUrl('https://api.x/api', 'https://evil.example/')).toBe('https://api.x/api/auth/google/start?client=web');
  });

  it('turns a refusal reason into a sentence and ignores anything else', async () => {
    const { googleErrorText } = await import('./api');
    expect(googleErrorText('denied')).toBe('Google sign-in was cancelled.');
    expect(googleErrorText('unverified')).toContain('not verified');
    expect(googleErrorText('<script>')).toBeNull();
    expect(googleErrorText(null)).toBeNull();
  });
});
