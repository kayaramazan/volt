// F8-09 web session: the web account area (static site) talks to the API
// with an HttpOnly cookie. A cookie is honoured only when the request's
// Origin exactly matches WEB_ORIGINS (no wildcard, never "null"), and only
// those origins get CORS credentials. Everything else authenticates with a
// Bearer header (desktop) or not at all.
import type { CorsOptions } from '@nestjs/common/interfaces/external/cors-options.interface';

/** Exact origins from a comma list. Wildcards, "null" and non-origins are dropped. */
export function parseWebOrigins(raw: string | undefined): Set<string> {
  const out = new Set<string>();
  for (const part of (raw ?? '').split(',')) {
    const s = part.trim();
    if (!s || s === 'null' || s.includes('*')) continue;
    try {
      const u = new URL(s);
      if ((u.protocol === 'https:' || u.protocol === 'http:') && u.origin === s) out.add(s);
    } catch {
      /* not an origin */
    }
  }
  return out;
}

let cached: { raw: string | undefined; set: Set<string> } | null = null;

/** WEB_ORIGINS from the environment (re-parsed only when the variable changes). */
export function webOrigins(): Set<string> {
  const raw = process.env.WEB_ORIGINS;
  if (!cached || cached.raw !== raw) cached = { raw, set: parseWebOrigins(raw) };
  return cached.set;
}

export function isWebOrigin(origin: string | undefined | null): boolean {
  return !!origin && webOrigins().has(origin);
}

const METHODS = ['GET', 'POST', 'PATCH', 'DELETE'];
const HEADERS = ['Content-Type', 'Authorization', 'Accept', 'Last-Event-ID'];

/**
 * Per-request CORS options. WEB_ORIGINS: credentials. Other allowed origins
 * (CORS_ORIGINS, the link page, Electron's "null"): no credentials, so a
 * browser never sends the cookie from them. Anything else: no CORS headers.
 */
export function corsOptionsFor(
  origin: string | undefined,
  allowed: readonly string[],
  web: Set<string> = webOrigins(),
): CorsOptions {
  const base = { methods: METHODS, allowedHeaders: HEADERS };
  if (!origin) return { ...base, origin: false };
  // 8b review: browsers cache the preflight for 10 min (default 5 s).
  if (web.has(origin)) return { ...base, origin: true, credentials: true, maxAge: 600 };
  if (origin === 'null' || allowed.some((o) => o === origin || matchesWildcard(o, origin))) {
    return { ...base, origin: true, credentials: false };
  }
  return { ...base, origin: false };
}

function matchesWildcard(pattern: string, value: string): boolean {
  if (!pattern.includes('*')) return false;
  const escaped = pattern.replace(/[.+?^${}()|[\]\\]/g, '\\$&').replace(/\*/g, '.*');
  return new RegExp('^' + escaped + '$').test(value);
}
