// F8-07: "Manage … in browser". One click asks the backend for a one-time
// 60 s sign-in link (POST /api/auth/web-handoff, F8-09) and opens it in the
// system browser, so the user does not sign in twice. If the backend answers
// but refuses (old server, rate limit), the plain account page opens and the
// user signs in there. A network failure is reported to the renderer.
// No timer, no state.

export const ACCOUNT_PATHS = ['/account/', '/account/billing/'] as const;
export type AccountPath = (typeof ACCOUNT_PATHS)[number];

export interface OpenAccountDeps {
  authedFetch(path: string, init?: RequestInit): Promise<Response>;
  openExternal(url: string): Promise<void> | void;
  /** Web app address, without a trailing slash; may include a base path. */
  webOrigin: string;
}

/** Only http(s) links to the web app are ever opened. */
export function isWebAppUrl(url: string, webOrigin: string): boolean {
  try {
    const u = new URL(url);
    return (u.protocol === 'https:' || u.protocol === 'http:') && u.origin === new URL(webOrigin).origin;
  } catch {
    return false;
  }
}

export async function openAccountWeb(to: AccountPath, deps: OpenAccountDeps): Promise<{ handoff: boolean }> {
  // A network error propagates: the renderer shows "Couldn't open your account."
  const res = await deps.authedFetch('/api/auth/web-handoff', { method: 'POST', body: JSON.stringify({ to }) });
  if (res.ok) {
    const body = (await res.json().catch(() => null)) as { url?: unknown } | null;
    const url = typeof body?.url === 'string' ? body.url : '';
    if (isWebAppUrl(url, deps.webOrigin)) {
      await deps.openExternal(url);
      return { handoff: true };
    }
  }
  await deps.openExternal(deps.webOrigin.replace(/\/+$/, '') + to);
  return { handoff: false };
}

/** Web app address for this build, base path included (override with VOLT_WEB_URL). */
export function webOrigin(isPackaged: boolean): string {
  const env = process.env.VOLT_WEB_URL;
  if (env && /^https?:\/\//.test(env)) return new URL(env).origin;
  return isPackaged ? 'https://kayaramazan.github.io/volt' : 'http://localhost:3000';
}

/**
 * IPC errors carry only text. Main encodes the server code (and, for plan
 * limits, the details) as "VOLT_ERR:<code>|<message>" plus an optional
 * "\nVOLT_DETAILS:<json>" line; the renderer parses it (src/lib/plan.ts).
 */
export function voltIpcError(e: Error & { code?: string; details?: unknown }): Error {
  if (!e.code) return e;
  const details = e.details !== undefined ? `\nVOLT_DETAILS:${JSON.stringify(e.details)}` : '';
  return new Error(`VOLT_ERR:${e.code}|${e.message}${details}`);
}
