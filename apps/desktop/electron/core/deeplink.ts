// F2-DL: chita:// (and legacy volt://) deep links (docs/decisions/F2.md).
//
// Both schemes are registered and parsed the same way: links already sent in
// emails, shared links and older teammates' apps use volt://.
//
// Allowlist: run|open (delegated to the widget bridge), invite, reset, verify.
// Values are validated against strict patterns; anything else is dropped and
// the renderer gets one `deeplink:invalid` event. Event-driven only: no
// timers, no listeners of its own. The invite code and the reset token live in
// one in-memory slot each in the main process; the reset token never reaches
// the renderer.

const MAX_URL_LENGTH = 512;
const MAX_QUEUE = 4;
const REPEAT_WINDOW_MS = 2000;
const INVITE_RE = /^[A-Za-z0-9_-]{32}$/;
const TOKEN_RE = /^[A-Za-z0-9_-]{43}$/;
const UUID = '[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}';
const UUID_RE = new RegExp(`^${UUID}$`);
// F6-01: volt://item/<workspaceId>/<r|f>/<rowId>: exact shape, no token, grants nothing.
const ITEM_PATH_RE = new RegExp(`^/(${UUID})/([rf])/(${UUID})$`);

export interface ItemLink {
  workspaceId: string;
  /** r = request, f = folder (collection). */
  type: 'r' | 'f';
  id: string;
}

export type ParsedLink =
  | { kind: 'widget'; raw: string }
  | { kind: 'item'; item: ItemLink }
  | { kind: 'invite'; code: string }
  | { kind: 'reset'; token: string }
  | { kind: 'verify'; token: string }
  | { kind: 'invalid' };

export function parseDeepLink(raw: string): ParsedLink {
  if (typeof raw !== 'string' || raw.length === 0 || raw.length > MAX_URL_LENGTH) return { kind: 'invalid' };
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    return { kind: 'invalid' };
  }
  if (!isAppProtocol(url.protocol)) return { kind: 'invalid' };
  const host = url.hostname.toLowerCase();
  if (host === 'run' || host === 'open') {
    // F6-00: the id reaches the widget bridge only when it is a UUID; no query,
    // fragment or credentials. A bare volt://open (widget tap) just focuses.
    if (url.search || url.hash || url.username || url.password) return { kind: 'invalid' };
    const rest = url.pathname.replace(/^\/+/, '');
    if (rest === '' && host === 'open') return { kind: 'widget', raw };
    return UUID_RE.test(rest) ? { kind: 'widget', raw } : { kind: 'invalid' };
  }
  if (host === 'item') {
    if (url.search || url.hash || url.username || url.password) return { kind: 'invalid' };
    const m = ITEM_PATH_RE.exec(url.pathname);
    if (!m) return { kind: 'invalid' };
    return { kind: 'item', item: { workspaceId: m[1]!.toLowerCase(), type: m[2] as 'r' | 'f', id: m[3]!.toLowerCase() } };
  }
  if (host !== 'invite' && host !== 'reset' && host !== 'verify') return { kind: 'invalid' };
  // Exactly one path segment, no query or fragment smuggling.
  if (url.search || url.hash || url.username || url.password) return { kind: 'invalid' };
  const segments = url.pathname.split('/').filter((s) => s.length > 0);
  if (segments.length !== 1 || !/^\/[^/]+\/?$/.test(url.pathname)) return { kind: 'invalid' };
  const value = segments[0]!;
  if (host === 'invite') return INVITE_RE.test(value) ? { kind: 'invite', code: value } : { kind: 'invalid' };
  if (!TOKEN_RE.test(value)) return { kind: 'invalid' };
  return host === 'reset' ? { kind: 'reset', token: value } : { kind: 'verify', token: value };
}

/** URL schemes the app registers: the current one first, then the legacy one. */
export const APP_SCHEMES = ['chita', 'volt'] as const;

/** `chita:` or the legacy `volt:` (a URL's `protocol`). */
export function isAppProtocol(protocol: string): boolean {
  return (APP_SCHEMES as readonly string[]).includes(protocol.replace(/:$/, '').toLowerCase());
}

/** Pulls chita:// and volt:// arguments out of a process argv (Windows/Linux deliver links this way). */
export function voltUrlsFromArgv(argv: readonly string[]): string[] {
  return argv.filter(
    (a) => typeof a === 'string' && APP_SCHEMES.some((s) => a.slice(0, s.length + 3).toLowerCase() === `${s}://`),
  );
}

export interface DeepLinkDeps {
  /** volt://run and volt://open, handled by the existing widget bridge. */
  handleWidgetUrl(raw: string): void;
  /** Send one event to the renderer (waits for it to be ready) and bring the window forward. */
  notify(event: { kind: string; [k: string]: unknown }): void;
  /** POST /auth/verify-email; resolves true on success. */
  verifyEmail(token: string): Promise<boolean>;
  /** Clock for the repeat-link guard (tests). Defaults to Date.now. */
  now?: () => number;
}

export interface DeepLinkRouter {
  handle(raw: string): void;
  /** Flush queued links; later links are handled immediately. */
  setReady(): void;
  hasInvite(): boolean;
  hasReset(): boolean;
  hasItem(): boolean;
  /** The held item link (ids only, no secret). Kept until taken or dismissed. */
  takeItem(): ItemLink | null;
  clearItem(): void;
  peekInvite(): string | null;
  /** Reset token for the main-process reset call. Never sent to the renderer. */
  peekResetToken(): string | null;
  clearInvite(): void;
  clearReset(): void;
  clearAll(): void;
  /** The next logout() keeps the invite slot (the different-account "Sign out"). One-shot. */
  keepInviteOnNextLogout(): void;
  /** Same one-shot for the reset slot ("Sign out and reset password"). */
  keepResetOnNextLogout(): void;
  /** Bumps whenever a new invite link replaces the slot; preview returns it, accept must echo it. */
  inviteGeneration(): number;
  /** Call on logout: always drops the reset token; drops the invite unless kept. */
  onLogout(): void;
  queueLength(): number;
}

export function createDeepLinkRouter(deps: DeepLinkDeps): DeepLinkRouter {
  let ready = false;
  let queue: string[] = [];
  let inviteCode: string | null = null;
  let resetToken: string | null = null;
  let item: ItemLink | null = null;
  let keepInvite = false;
  let keepReset = false;
  let inviteGen = 0;
  let verifying = false;
  let lastRaw: string | null = null;
  let lastAt = 0;
  const now = deps.now ?? Date.now;

  function dispatch(raw: string) {
    const link = parseDeepLink(raw);
    switch (link.kind) {
      case 'widget':
        deps.handleWidgetUrl(link.raw);
        return;
      case 'invite':
        inviteCode = link.code;
        inviteGen += 1;
        deps.notify({ kind: 'deeplink:invite' });
        return;
      case 'item':
        // One slot: the newest link wins. Never sends, runs or edits.
        item = link.item;
        deps.notify({ kind: 'deeplink:item' });
        return;
      case 'reset':
        resetToken = link.token;
        deps.notify({ kind: 'deeplink:reset' });
        return;
      case 'verify':
        // Single flight: a flood of verify links makes one request at a time.
        if (verifying) return;
        verifying = true;
        void deps
          .verifyEmail(link.token)
          .then((ok) => ok, () => false)
          .then((ok) => {
            verifying = false;
            deps.notify({ kind: 'deeplink:verify', ok });
          });
        return;
      default:
        deps.notify({ kind: 'deeplink:invalid' });
    }
  }

  return {
    handle(raw) {
      if (!ready) {
        if (queue.length < MAX_QUEUE) queue.push(raw);
        return;
      }
      // Drop an identical link repeated within 2s (timestamp compare, no timer).
      const t = now();
      if (raw === lastRaw && t - lastAt < REPEAT_WINDOW_MS) return;
      lastRaw = raw;
      lastAt = t;
      dispatch(raw);
    },
    setReady() {
      ready = true;
      const q = queue;
      queue = [];
      for (const raw of q) dispatch(raw);
    },
    hasInvite: () => inviteCode !== null,
    hasReset: () => resetToken !== null,
    hasItem: () => item !== null,
    takeItem: () => {
      const i = item;
      item = null;
      return i;
    },
    clearItem: () => {
      item = null;
    },
    peekInvite: () => inviteCode,
    peekResetToken: () => resetToken,
    clearInvite: () => {
      inviteCode = null;
    },
    clearReset: () => {
      resetToken = null;
    },
    clearAll: () => {
      item = null;
      inviteCode = null;
      resetToken = null;
    },
    keepInviteOnNextLogout: () => {
      keepInvite = true;
    },
    keepResetOnNextLogout: () => {
      keepReset = true;
    },
    inviteGeneration: () => inviteGen,
    onLogout: () => {
      if (!keepReset) resetToken = null;
      if (!keepInvite) inviteCode = null;
      keepInvite = false;
      keepReset = false;
    },
    queueLength: () => queue.length,
  };
}

/** Window focus is for real links only; an invalid link must not steal focus. */
export function shouldFocusFor(event: { kind: string }): boolean {
  return event.kind !== 'deeplink:invalid';
}
