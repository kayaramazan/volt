// Cookie jar: stores cookies from Set-Cookie responses and adds the matching
// ones to later requests, like a browser (RFC 6265, without the public
// suffix list). Pure and host-free; persistence is the caller's job.

export interface StoredCookie {
  name: string;
  value: string;
  /** Lower-case host, no leading dot. */
  domain: string;
  /** True when the cookie had no Domain attribute: only this exact host gets it. */
  hostOnly: boolean;
  path: string;
  secure: boolean;
  httpOnly: boolean;
  /** Epoch ms; null = session cookie. */
  expiresAt: number | null;
  createdAt: number;
}

/** Hard caps so a misbehaving server cannot grow the jar without bound. */
const MAX_COOKIES = 3000;
const MAX_PER_DOMAIN = 180;
const MAX_COOKIE_BYTES = 4096;

function isIp(host: string): boolean {
  return /^\d{1,3}(\.\d{1,3}){3}$/.test(host) || host.includes(':');
}

export function domainMatches(host: string, cookie: Pick<StoredCookie, 'domain' | 'hostOnly'>): boolean {
  if (host === cookie.domain) return true;
  if (cookie.hostOnly || isIp(host)) return false;
  return host.endsWith(`.${cookie.domain}`);
}

export function pathMatches(requestPath: string, cookiePath: string): boolean {
  if (requestPath === cookiePath) return true;
  if (!requestPath.startsWith(cookiePath)) return false;
  return cookiePath.endsWith('/') || requestPath[cookiePath.length] === '/';
}

/** RFC 6265 §5.1.4: the directory of the request path. */
function defaultPath(pathname: string): string {
  if (!pathname.startsWith('/')) return '/';
  const i = pathname.lastIndexOf('/');
  return i <= 0 ? '/' : pathname.slice(0, i);
}

/** Parse one Set-Cookie header for a response from `url`; null when it must be ignored. */
export function parseSetCookie(header: string, url: URL, now: number): StoredCookie | null {
  if (header.length > MAX_COOKIE_BYTES) return null;
  const parts = header.split(';');
  const first = parts.shift() ?? '';
  const eq = first.indexOf('=');
  if (eq < 1) return null;
  const name = first.slice(0, eq).trim();
  let value = first.slice(eq + 1).trim();
  if (!name) return null;
  if (value.length >= 2 && value.startsWith('"') && value.endsWith('"')) value = value.slice(1, -1);

  const host = url.hostname.toLowerCase().replace(/^\[|\]$/g, '');
  let domain = host;
  let hostOnly = true;
  let path = defaultPath(url.pathname);
  let secure = false;
  let httpOnly = false;
  let expiresAt: number | null = null;
  let maxAge: number | null = null;

  for (const part of parts) {
    const i = part.indexOf('=');
    const key = (i < 0 ? part : part.slice(0, i)).trim().toLowerCase();
    const val = i < 0 ? '' : part.slice(i + 1).trim();
    if (key === 'domain' && val) {
      const d = val.toLowerCase().replace(/^\./, '');
      // A server may only set cookies for its own host or a parent of it,
      // and never for a bare top-level name such as "com".
      if (d !== host && (isIp(host) || !host.endsWith(`.${d}`) || !d.includes('.'))) return null;
      domain = d;
      hostOnly = false;
    } else if (key === 'path' && val.startsWith('/')) {
      path = val;
    } else if (key === 'secure') {
      secure = true;
    } else if (key === 'httponly') {
      httpOnly = true;
    } else if (key === 'max-age' && /^-?\d+$/.test(val)) {
      maxAge = Number(val);
    } else if (key === 'expires') {
      const t = Date.parse(val);
      if (!Number.isNaN(t)) expiresAt = t;
    }
  }
  // Max-Age wins over Expires.
  if (maxAge !== null) expiresAt = maxAge <= 0 ? 0 : now + maxAge * 1000;
  // A Secure cookie can only be set over https (localhost is treated as secure).
  if (secure && url.protocol !== 'https:' && host !== 'localhost' && host !== '127.0.0.1') return null;
  return { name, value, domain, hostOnly, path, secure, httpOnly, expiresAt, createdAt: now };
}

export class CookieJar {
  private cookies: StoredCookie[];

  constructor(
    initial: StoredCookie[] = [],
    /** Called after every change (the desktop persists the jar here). */
    private onChange: () => void = () => {},
  ) {
    this.cookies = initial.filter(
      (c) => c && typeof c.name === 'string' && typeof c.domain === 'string' && typeof c.path === 'string',
    );
  }

  /** Cookies that are still valid, oldest first. */
  all(now = Date.now()): StoredCookie[] {
    return this.cookies.filter((c) => c.expiresAt === null || c.expiresAt > now);
  }

  /** Store the Set-Cookie headers of a response from `url`. */
  setFromResponse(url: URL, setCookieHeaders: string[], now = Date.now()): void {
    let changed = false;
    for (const header of setCookieHeaders) {
      const c = parseSetCookie(header, url, now);
      if (!c) continue;
      const i = this.cookies.findIndex((x) => x.name === c.name && x.domain === c.domain && x.path === c.path);
      // An expiry in the past is how a server deletes a cookie.
      const alive = c.expiresAt === null || c.expiresAt > now;
      if (i >= 0) {
        // Replaced in place: a refreshed cookie keeps its age and position.
        c.createdAt = this.cookies[i]!.createdAt;
        if (alive) this.cookies[i] = c;
        else this.cookies.splice(i, 1);
      } else if (alive) this.cookies.push(c);
      changed = true;
    }
    if (!changed) return;
    this.cookies = this.cookies.filter((c) => c.expiresAt === null || c.expiresAt > now);
    const perDomain = new Map<string, number>();
    for (let i = this.cookies.length - 1; i >= 0; i--) {
      const n = (perDomain.get(this.cookies[i]!.domain) ?? 0) + 1;
      perDomain.set(this.cookies[i]!.domain, n);
      if (n > MAX_PER_DOMAIN) this.cookies.splice(i, 1);
    }
    if (this.cookies.length > MAX_COOKIES) this.cookies.splice(0, this.cookies.length - MAX_COOKIES);
    this.onChange();
  }

  /** Cookies to send to `url`: longest path first, then oldest first. */
  matching(url: URL, now = Date.now()): StoredCookie[] {
    const host = url.hostname.toLowerCase().replace(/^\[|\]$/g, '');
    const secureOk = url.protocol === 'https:' || host === 'localhost' || host === '127.0.0.1';
    const path = url.pathname || '/';
    return this.all(now)
      .filter((c) => domainMatches(host, c) && pathMatches(path, c.path) && (!c.secure || secureOk))
      .sort((a, b) => b.path.length - a.path.length || a.createdAt - b.createdAt);
  }

  /**
   * The Cookie header for a request to `url`. Cookies the request already
   * carries (typed by the user or set by a script) win over the jar's.
   */
  cookieHeader(url: URL, existing: string | undefined, now = Date.now()): string | null {
    const own = (existing ?? '')
      .split(';')
      .map((p) => p.trim())
      .filter(Boolean);
    const ownNames = new Set(own.map((p) => p.split('=')[0]!.trim()));
    const fromJar = this.matching(url, now)
      .filter((c) => !ownNames.has(c.name))
      .map((c) => `${c.name}=${c.value}`);
    const all = [...own, ...fromJar];
    return all.length > 0 ? all.join('; ') : null;
  }

  remove(match: { domain: string; name?: string; path?: string }): number {
    const before = this.cookies.length;
    this.cookies = this.cookies.filter(
      (c) =>
        !(
          c.domain === match.domain &&
          (match.name === undefined || c.name === match.name) &&
          (match.path === undefined || c.path === match.path)
        ),
    );
    if (this.cookies.length !== before) this.onChange();
    return before - this.cookies.length;
  }

  clear(): void {
    if (this.cookies.length === 0) return;
    this.cookies = [];
    this.onChange();
  }
}
