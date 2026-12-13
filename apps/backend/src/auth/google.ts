// Google sign-in: pure helpers (config, authorize URL, PKCE, id-token checks,
// the state cookie). No database here; see google.service.ts.
import { createHash, randomBytes, timingSafeEqual } from 'node:crypto';

import { isAccountNext } from '@volt/shared';

import { publicUrlFromEnv } from '../mail/mail.service';

export const GOOGLE_AUTH_URL = 'https://accounts.google.com/o/oauth2/v2/auth';
export const GOOGLE_TOKEN_URL = 'https://oauth2.googleapis.com/token';
const GOOGLE_ISSUERS = new Set(['https://accounts.google.com', 'accounts.google.com']);

/** How long a started sign-in may take (Google's screen included). */
export const GOOGLE_STATE_TTL_S = 10 * 60;
/** The one-time code the browser hands to the desktop app. */
export const DESKTOP_CODE_TTL_MS = 60 * 1000;

export interface GoogleConfig {
  clientId: string;
  clientSecret: string;
  /** Must be listed in the Google OAuth client, character for character. */
  redirectUri: string;
}

/** Null when Google sign-in is off (either value missing). */
export function googleConfigFromEnv(env: NodeJS.ProcessEnv): GoogleConfig | null {
  const clientId = env.GOOGLE_CLIENT_ID?.trim();
  const clientSecret = env.GOOGLE_CLIENT_SECRET?.trim();
  if (!clientId || !clientSecret) return null;
  return { clientId, clientSecret, redirectUri: `${publicUrlFromEnv(env)}/api/auth/google/callback` };
}

/** Startup warnings for a half-done setup. */
export function googleWarnings(env: NodeJS.ProcessEnv): string[] {
  const id = !!env.GOOGLE_CLIENT_ID?.trim();
  const secret = !!env.GOOGLE_CLIENT_SECRET?.trim();
  const out: string[] = [];
  if (id !== secret) out.push('Google sign-in is off: set both GOOGLE_CLIENT_ID and GOOGLE_CLIENT_SECRET.');
  if (id && secret && env.NODE_ENV === 'production' && !publicUrlFromEnv(env).startsWith('https:')) {
    out.push('Google sign-in needs an https PUBLIC_URL: Google refuses a plain-http redirect address.');
  }
  return out;
}

export function randomToken(): string {
  return randomBytes(32).toString('base64url');
}

/** PKCE S256 challenge of a verifier. */
export function pkceChallenge(verifier: string): string {
  return createHash('sha256').update(verifier, 'ascii').digest('base64url');
}

export function safeEqual(a: string, b: string): boolean {
  const x = Buffer.from(a);
  const y = Buffer.from(b);
  return x.length === y.length && timingSafeEqual(x, y);
}

// ── State cookie ─────────────────────────────────────────

/** What `start` remembers until `callback`. Lives only in the browser's cookie. */
export type GoogleFlow = {
  state: string;
  /** PKCE verifier of the server <-> Google leg. */
  verifier: string;
  nonce: string;
  /** Unix seconds. */
  exp: number;
} & ({ client: 'web'; next: string } | { client: 'desktop'; port: number; challenge: string });

/** `__Host-` (when Secure) stops another subdomain from planting the cookie. */
export function flowCookieName(secure: boolean): string {
  return secure ? '__Host-volt_oauth' : 'volt_oauth';
}

export function serializeFlowCookie(flow: GoogleFlow | null, secure: boolean): string {
  const value = flow ? Buffer.from(JSON.stringify(flow), 'utf8').toString('base64url') : '';
  const parts = [
    `${flowCookieName(secure)}=${value}`,
    'Path=/',
    'HttpOnly',
    'SameSite=Lax',
    `Max-Age=${flow ? GOOGLE_STATE_TTL_S : 0}`,
  ];
  if (secure) parts.push('Secure');
  return parts.join('; ');
}

export function parseFlowCookie(raw: string | undefined, nowMs = Date.now()): GoogleFlow | null {
  if (!raw || raw.length > 2_000) return null;
  try {
    const f = JSON.parse(Buffer.from(raw, 'base64url').toString('utf8')) as Partial<GoogleFlow> & Record<string, unknown>;
    if (typeof f.state !== 'string' || typeof f.verifier !== 'string' || typeof f.nonce !== 'string') return null;
    if (typeof f.exp !== 'number' || f.exp * 1000 <= nowMs) return null;
    if (f.client === 'web' && isAccountNext(f.next)) {
      return f as GoogleFlow;
    }
    if (
      f.client === 'desktop' &&
      typeof f.port === 'number' &&
      Number.isInteger(f.port) &&
      f.port >= 1024 &&
      f.port <= 65535 &&
      typeof f.challenge === 'string' &&
      /^[A-Za-z0-9_-]{43,128}$/.test(f.challenge)
    ) {
      return f as GoogleFlow;
    }
    return null;
  } catch {
    return null;
  }
}

// ── Google endpoints ─────────────────────────────────────

export function googleAuthorizeUrl(config: GoogleConfig, flow: Pick<GoogleFlow, 'state' | 'verifier' | 'nonce'>): string {
  const q = new URLSearchParams({
    client_id: config.clientId,
    redirect_uri: config.redirectUri,
    response_type: 'code',
    scope: 'openid email profile',
    state: flow.state,
    nonce: flow.nonce,
    code_challenge: pkceChallenge(flow.verifier),
    code_challenge_method: 'S256',
    // Always show the account chooser: people have several Google accounts.
    prompt: 'select_account',
  });
  return `${GOOGLE_AUTH_URL}?${q.toString()}`;
}

export interface GoogleIdentity {
  sub: string;
  email: string;
  emailVerified: boolean;
  name: string | null;
}

/**
 * Checks the claims of an id token that came straight from Google's token
 * endpoint over TLS (OpenID Connect Core 3.1.3.7: the signature check may be
 * skipped for a token received that way). Throws on any mismatch.
 */
export function identityFromIdToken(idToken: string, config: GoogleConfig, nonce: string, nowMs = Date.now()): GoogleIdentity {
  const parts = idToken.split('.');
  if (parts.length !== 3) throw new Error('id token is not a JWT');
  let c: Record<string, unknown>;
  try {
    c = JSON.parse(Buffer.from(parts[1]!, 'base64url').toString('utf8')) as Record<string, unknown>;
  } catch {
    throw new Error('id token payload is not JSON');
  }
  if (typeof c.iss !== 'string' || !GOOGLE_ISSUERS.has(c.iss)) throw new Error('id token: wrong issuer');
  const aud = Array.isArray(c.aud) ? c.aud : [c.aud];
  if (!aud.includes(config.clientId)) throw new Error('id token: wrong audience');
  if (typeof c.exp !== 'number' || c.exp * 1000 <= nowMs - 60_000) throw new Error('id token: expired');
  if (typeof c.nonce !== 'string' || !safeEqual(c.nonce, nonce)) throw new Error('id token: wrong nonce');
  if (typeof c.sub !== 'string' || !c.sub || c.sub.length > 255) throw new Error('id token: no subject');
  if (typeof c.email !== 'string' || !/^[^@\s]+@[^@\s]+$/.test(c.email) || c.email.length > 320) {
    throw new Error('id token: no email');
  }
  return {
    sub: c.sub,
    email: c.email,
    emailVerified: c.email_verified === true || c.email_verified === 'true',
    name: typeof c.name === 'string' && c.name.trim() ? c.name.trim().slice(0, 120) : null,
  };
}

/** Talks to Google. Replaced by a fake in tests. */
export interface GoogleGateway {
  /** Trades the authorization code for the signed-in person's identity. */
  identify(code: string, flow: Pick<GoogleFlow, 'verifier' | 'nonce'>): Promise<GoogleIdentity>;
}

export class HttpGoogleGateway implements GoogleGateway {
  constructor(private readonly config: GoogleConfig) {}

  async identify(code: string, flow: Pick<GoogleFlow, 'verifier' | 'nonce'>): Promise<GoogleIdentity> {
    const res = await fetch(GOOGLE_TOKEN_URL, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded', Accept: 'application/json' },
      body: new URLSearchParams({
        grant_type: 'authorization_code',
        code,
        client_id: this.config.clientId,
        client_secret: this.config.clientSecret,
        redirect_uri: this.config.redirectUri,
        code_verifier: flow.verifier,
      }),
      signal: AbortSignal.timeout(10_000),
    });
    const body = (await res.json().catch(() => ({}))) as { id_token?: unknown; error?: unknown };
    if (!res.ok || typeof body.id_token !== 'string') {
      // Google's error code only (e.g. invalid_grant); never the code or secret.
      throw new Error(`Google token exchange failed: ${res.status} ${typeof body.error === 'string' ? body.error : ''}`.trim());
    }
    return identityFromIdToken(body.id_token, this.config, flow.nonce);
  }
}
