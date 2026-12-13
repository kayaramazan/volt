// Typed client for the account area. The session is the HttpOnly
// `volt_session` cookie set by the API (F8-09): every call sends
// `credentials: 'include'`, nothing is kept in localStorage. A 401 on a
// signed-in call sends the browser to /signin/ with the current page as
// `next`. No retries, no polling: one request per call.
import type {
  AuditEntry,
  BillingStatus,
  InviteRow,
  Interval,
  MeAccount,
  MemberRow,
  OrgOverview,
  OrgRole,
  SeatChange,
  TeamDetail,
  TeamRole,
  TeamRow,
  User,
} from './types';
import { withBase } from '@/lib/base-path';

export const API_BASE = (process.env.NEXT_PUBLIC_API_URL || 'http://localhost:4000/api').replace(/\/+$/, '');

/** An error answer from the API, or `NETWORK` (status 0) when there was none. */
export class ApiError extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
    message: string,
    /** `details` of the body (402 PLAN_LIMIT_EXCEEDED and validation errors). */
    readonly details?: unknown,
    /** Other top-level fields (`company`, `name`, `used`). */
    readonly extra: Record<string, unknown> = {},
  ) {
    super(message);
    this.name = 'ApiError';
  }
}

export function isApiError(e: unknown, code?: string): e is ApiError {
  return e instanceof ApiError && (code === undefined || e.code === code);
}

/** Built from a non-2xx response body `{ error: { code, message, details? }, ...extra }`. */
export function toApiError(status: number, body: unknown): ApiError {
  const b = (body && typeof body === 'object' ? body : {}) as Record<string, unknown>;
  const err = (b.error && typeof b.error === 'object' ? b.error : {}) as Record<string, unknown>;
  const { error: _error, details, ...extra } = b;
  const code = typeof err.code === 'string' ? err.code : status === 401 ? 'UNAUTHORIZED' : `HTTP_${status}`;
  const message = typeof err.message === 'string' ? err.message : `Request failed (${status}).`;
  return new ApiError(status, code, message, details ?? err.details, extra);
}

/** `/account/...` paths only, so `next` and `to` cannot send the browser elsewhere. */
export function safeAccountPath(raw: string | null | undefined, fallback = '/account/'): string {
  if (!raw || raw.length > 200) return fallback;
  const [path, query] = raw.split('?', 2) as [string, string | undefined];
  if (!/^\/account\/[A-Za-z0-9/_-]*$/.test(path) || path.includes('//')) return fallback;
  if (query !== undefined && !/^[A-Za-z0-9=&_%.-]*$/.test(query)) return path;
  return query ? `${path}?${query}` : path;
}

/** Address that starts Google sign-in on the API and comes back to `next`. */
export function googleStartUrl(base: string, next?: string | null): string {
  const safe = safeAccountPath(next, '');
  return `${base}/auth/google/start?client=web${safe && safe !== '/account/' ? `&next=${encodeURIComponent(safe)}` : ''}`;
}

/** Sentence for `?google=<reason>` on the sign-in page; null for no or an unknown reason. */
export function googleErrorText(reason: string | null): string | null {
  switch (reason) {
    case 'denied':
      return 'Google sign-in was cancelled.';
    case 'unverified':
      return 'Google has not verified this email address. Verify it with Google, or sign in with a password.';
    case 'disabled':
      return 'This account is disabled.';
    case 'failed':
      return "Google sign-in didn't work. Try again.";
    default:
      return null;
  }
}

export function signInUrl(next?: string): string {
  const safe = next ? safeAccountPath(next, '') : '';
  return safe ? `/signin/?next=${encodeURIComponent(safe)}` : '/signin/';
}

const BUSINESS_START = `/account/new-company/?next=${encodeURIComponent('/account/billing/')}`;

/**
 * Where a new account goes: `?next=/account/...` (same allow-list as sign-in),
 * else `?plan=business` → create a company, then its Billing page (the
 * Business trial starts with the company), else Overview.
 */
export function signUpTarget(search: string): string {
  const p = new URLSearchParams(search);
  const next = safeAccountPath(p.get('next'), '');
  if (next) return next;
  return p.get('plan') === 'business' ? BUSINESS_START : '/account/';
}

/**
 * /signup/ opened by someone already signed in (pricing CTA). Business: a
 * company owner or admin goes to its Billing, a member to Overview, no
 * company → create one. Otherwise the same target as after sign-up.
 */
export function signedInSignUpTarget(search: string, company: { role: 'OWNER' | 'ADMIN' | 'MEMBER' } | null): string {
  const p = new URLSearchParams(search);
  if (!safeAccountPath(p.get('next'), '') && p.get('plan') === 'business') {
    if (!company) return BUSINESS_START;
    return company.role === 'MEMBER' ? '/account/' : '/account/billing/';
  }
  return signUpTarget(search);
}

/** Sign-in link from /signup/ that keeps where sign-up would have gone (`next`, or the Business path). */
export function signInHrefFrom(search: string): string {
  const next = signUpTarget(search);
  return next !== '/account/' ? `/signin/?next=${encodeURIComponent(next)}` : '/signin/';
}

/**
 * Desktop handoff parameters: only the fragment (`#token=…&to=…`), which is
 * never sent to a server or in a Referer. A query-string token is ignored.
 */
export function readHandoffParams(hash: string): { token: string | null; to: string | null } {
  const frag = new URLSearchParams(hash.replace(/^#/, ''));
  return { token: frag.get('token') || null, to: frag.get('to') };
}

/**
 * The query without `token`/`to` (a stray `?token=` must not stay in the
 * address bar or history), or null when there is nothing to remove.
 */
export function queryWithoutToken(search: string): string | null {
  const q = new URLSearchParams(search);
  if (!q.has('token') && !q.has('to')) return null;
  q.delete('token');
  q.delete('to');
  const rest = q.toString();
  return rest ? `?${rest}` : '';
}

/**
 * True when the page runs inside a frame. A cross-origin parent makes
 * `top` unreadable in some browsers; that counts as framed.
 */
export function isFramed(win: { top: unknown; self: unknown }): boolean {
  try {
    return win.top !== win.self;
  } catch {
    return true;
  }
}

export interface RequestOptions {
  method?: 'GET' | 'POST' | 'PATCH' | 'DELETE';
  body?: unknown;
  /** false: a 401 is returned as an error instead of redirecting (sign-in, session probe). */
  redirectOn401?: boolean;
}

export interface ClientDeps {
  base: string;
  fetch: typeof fetch;
  /** Called once on a 401 of a signed-in call. */
  onUnauthorized: () => void;
}

export function createClient(deps: ClientDeps) {
  return async function request<T>(path: string, opts: RequestOptions = {}): Promise<T> {
    const method = opts.method ?? (opts.body === undefined ? 'GET' : 'POST');
    const init: RequestInit = { method, credentials: 'include', headers: { Accept: 'application/json' } };
    if (opts.body !== undefined) {
      init.headers = { Accept: 'application/json', 'Content-Type': 'application/json' };
      init.body = JSON.stringify(opts.body);
    }
    let res: Response;
    try {
      res = await deps.fetch(`${deps.base}${path}`, init);
    } catch {
      throw new ApiError(0, 'NETWORK', 'You appear to be offline.');
    }
    if (res.status === 204) return undefined as T;
    const text = await res.text();
    let json: unknown = undefined;
    if (text) {
      try {
        json = JSON.parse(text);
      } catch {
        json = undefined;
      }
    }
    if (res.ok) return json as T;
    const error = toApiError(res.status, json);
    if (res.status === 401 && opts.redirectOn401 !== false) deps.onUnauthorized();
    throw error;
  };
}

function browserSignIn() {
  if (typeof window === 'undefined') return;
  window.location.assign(withBase(signInUrl(window.location.pathname + window.location.search)));
}

export const request = createClient({
  base: API_BASE,
  fetch: (...args) => fetch(...args),
  onUnauthorized: browserSignIn,
});

const q = (cursor?: string | null) => (cursor ? `?cursor=${encodeURIComponent(cursor)}` : '');
const org = (id: string) => `/orgs/${encodeURIComponent(id)}`;
const billing = (kind: 'user' | 'org', id: string) => `/billing/${kind}/${encodeURIComponent(id)}`;

export const api = {
  // Session
  login: (email: string, password: string) =>
    request<{ user: User }>('/auth/login', { body: { email, password, client: 'web' }, redirectOn401: false }),
  register: (name: string, email: string, password: string) =>
    request<{ userId: string }>('/auth/register', { body: { name, email, password }, redirectOn401: false }),
  forgotPassword: (email: string) =>
    request<{ mailConfigured: boolean }>('/auth/forgot-password', { body: { email }, redirectOn401: false }),
  exchangeHandoff: (token: string) =>
    request<{ user: User }>('/auth/web-handoff/exchange', { body: { token }, redirectOn401: false }),
  logout: () => request<void>('/auth/logout', { method: 'POST', redirectOn401: false }),
  providers: () => request<{ google: boolean }>('/auth/providers', { redirectOn401: false }),
  account: (opts?: { redirectOn401?: boolean }) => request<MeAccount>('/me/account', opts),

  // Company
  createCompany: (name: string) => request<{ id: string; name: string }>('/orgs', { body: { name } }),
  overview: (id: string) => request<OrgOverview>(org(id)),
  renameCompany: (id: string, name: string) => request<{ id: string; name: string }>(org(id), { method: 'PATCH', body: { name } }),
  deleteCompany: (id: string) => request<void>(org(id), { method: 'DELETE' }),
  transferOwnership: (id: string, newOwnerId: string) =>
    request<void>(`${org(id)}/transfer-ownership`, { body: { newOwnerId } }),
  leaveCompany: (id: string) => request<void>(`${org(id)}/leave`, { method: 'POST' }),

  members: (id: string, cursor?: string | null) =>
    request<{ members: MemberRow[]; nextCursor: string | null }>(`${org(id)}/members${q(cursor)}`),
  setRole: (id: string, userId: string, role: Exclude<OrgRole, 'OWNER'>) =>
    request<{ userId: string; role: OrgRole }>(`${org(id)}/members/${encodeURIComponent(userId)}`, {
      method: 'PATCH',
      body: { role },
    }),
  removeMember: (id: string, userId: string) =>
    request<void>(`${org(id)}/members/${encodeURIComponent(userId)}`, { method: 'DELETE' }),

  invites: (id: string, cursor?: string | null) =>
    request<{ invites: InviteRow[]; nextCursor: string | null }>(`${org(id)}/invites${q(cursor)}`),
  invite: (id: string, body: { email: string; orgRole: 'MEMBER' | 'ADMIN'; teamId?: string }) =>
    request<{ id: string; email: string }>(`${org(id)}/invites`, { body }),
  resendInvite: (id: string, inviteId: string) =>
    request<{ id: string }>(`${org(id)}/invites/${encodeURIComponent(inviteId)}/resend`, { method: 'POST' }),
  revokeInvite: (id: string, inviteId: string) =>
    request<void>(`${org(id)}/invites/${encodeURIComponent(inviteId)}`, { method: 'DELETE' }),

  teams: (id: string) => request<{ teams: TeamRow[]; max: number | null }>(`${org(id)}/teams`),
  createTeam: (id: string, name: string) => request<{ id: string; name: string }>(`${org(id)}/teams`, { body: { name } }),
  team: (id: string, teamId: string) => request<TeamDetail>(`${org(id)}/teams/${encodeURIComponent(teamId)}`),
  renameTeam: (id: string, teamId: string, name: string) =>
    request<{ id: string; name: string }>(`${org(id)}/teams/${encodeURIComponent(teamId)}`, { method: 'PATCH', body: { name } }),
  deleteTeam: (id: string, teamId: string) =>
    request<void>(`${org(id)}/teams/${encodeURIComponent(teamId)}`, { method: 'DELETE' }),
  addTeamMember: (id: string, teamId: string, userId: string, role: TeamRole) =>
    request<unknown>(`${org(id)}/teams/${encodeURIComponent(teamId)}/members`, { body: { userId, role } }),
  removeTeamMember: (id: string, teamId: string, userId: string) =>
    request<void>(`${org(id)}/teams/${encodeURIComponent(teamId)}/members/${encodeURIComponent(userId)}`, {
      method: 'DELETE',
    }),

  auditLog: (id: string, cursor?: string | null) =>
    request<{ entries: AuditEntry[]; nextCursor: string | null }>(`${org(id)}/audit-log${q(cursor)}`),

  // Billing (`user` + `me`, or `org` + company id)
  billing: (kind: 'user' | 'org', id: string) => request<BillingStatus>(billing(kind, id)),
  startTrial: () => request<BillingStatus>('/billing/user/me/trial', { method: 'POST' }),
  checkout: (kind: 'user' | 'org', id: string, body: { plan: 'PRO' | 'BUSINESS'; interval: Interval; seats?: number }) =>
    request<{ url: string; sessionId: string; chargedAt: string | null }>(`${billing(kind, id)}/checkout`, { body }),
  portal: (kind: 'user' | 'org', id: string) => request<{ url: string }>(`${billing(kind, id)}/portal`, { method: 'POST' }),
  setSeats: (kind: 'user' | 'org', id: string, quantity: number) =>
    request<BillingStatus & { seatChange: SeatChange }>(`${billing(kind, id)}/seats`, { body: { quantity } }),
  refresh: (kind: 'user' | 'org', id: string, sessionId?: string) =>
    request<BillingStatus>(`${billing(kind, id)}/refresh`, { body: sessionId ? { sessionId } : {} }),
};
