// Google sign-in for the desktop app (RFC 8252 loopback flow).
//
// The app opens the system browser at the backend, which sends the person to
// Google and back, then to http://127.0.0.1:<port>/?code=<one-time code>.
// The code is useless without the verifier created here (PKCE), so another
// program or web page that sends or sees a code cannot sign anyone in.
// No Electron import: dependencies are injected, so it is unit-tested.

import { createHash, randomBytes } from 'node:crypto';
import http from 'node:http';
import type { AddressInfo } from 'node:net';

const CODE_RE = /^[A-Za-z0-9_-]{43}$/;
export const GOOGLE_SIGNIN_TIMEOUT_MS = 5 * 60 * 1000;

const REASONS: Record<string, string> = {
  denied: 'Google sign-in was cancelled.',
  unverified: 'Google has not verified this email address.',
  disabled: 'This account is disabled.',
  failed: "Google sign-in didn't work. Try again.",
};

export function googleReasonText(reason: string | null | undefined): string {
  return REASONS[reason ?? ''] ?? REASONS.failed!;
}

function page(title: string, line: string): string {
  // Static text only: nothing from the request is echoed.
  return `<!doctype html><html><head><meta charset="utf-8"><title>Chita</title><meta name="viewport" content="width=device-width,initial-scale=1"><style>body{font-family:-apple-system,Segoe UI,Helvetica,Arial,sans-serif;background:#0b0b0c;color:#eee;display:flex;min-height:100vh;align-items:center;justify-content:center;margin:0}div{text-align:center;padding:24px}h1{font-size:20px;margin:0 0 8px}p{color:#aaa;font-size:14px;margin:0}</style></head><body><div><h1>${title}</h1><p>${line}</p></div></body></html>`;
}

export interface GoogleCodeDeps {
  /** Backend origin, e.g. https://api.example.com (no trailing slash needed). */
  apiBase: string;
  openExternal(url: string): Promise<unknown>;
  timeoutMs?: number;
}

export interface GoogleCode {
  code: string;
  verifier: string;
}

let cancelActive: (() => void) | null = null;

/** Stops a sign-in that is waiting for the browser; no-op when none is. */
export function cancelGoogleSignIn(): void {
  cancelActive?.();
}

/**
 * Opens the browser and waits for the one-time code. Rejects with a sentence
 * for the person on refusal, cancel or timeout. Starting again cancels the
 * attempt before it. The listener is closed in every case.
 */
export async function receiveGoogleCode(deps: GoogleCodeDeps): Promise<GoogleCode> {
  cancelGoogleSignIn();
  const verifier = randomBytes(32).toString('base64url');
  const challenge = createHash('sha256').update(verifier, 'ascii').digest('base64url');

  let settle!: (r: { code: string } | { error: string }) => void;
  const outcome = new Promise<{ code: string } | { error: string }>((resolve) => (settle = resolve));

  const server = http.createServer((req, res) => {
    const url = new URL(req.url ?? '/', 'http://127.0.0.1');
    // `then` runs once the page is fully sent, so closing the listener
    // afterwards never cuts the answer the browser is waiting for.
    const html = (status: number, body: string, then?: () => void) => {
      res.writeHead(status, { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store', Connection: 'close' });
      res.end(body, then);
    };
    if (req.method !== 'GET' || url.pathname !== '/') return html(404, page('Not found', ''));
    const code = url.searchParams.get('code');
    if (code && CODE_RE.test(code)) {
      return html(200, page("You're signed in", 'You can close this tab and go back to Chita.'), () => settle({ code }));
    }
    if (url.searchParams.has('error')) {
      const text = googleReasonText(url.searchParams.get('error'));
      return html(200, page('Sign-in did not finish', `${text} You can close this tab and try again in Chita.`), () => settle({ error: text }));
    }
    html(400, page('Not a sign-in link', ''));
  });

  const timer = setTimeout(() => settle({ error: 'Google sign-in timed out. Try again.' }), deps.timeoutMs ?? GOOGLE_SIGNIN_TIMEOUT_MS);
  const cancel = () => settle({ error: 'Google sign-in was cancelled.' });
  cancelActive = cancel;

  try {
    await new Promise<void>((resolve, reject) => {
      server.once('error', reject);
      // Loopback only: never reachable from another machine.
      server.listen(0, '127.0.0.1', () => resolve());
    });
    const { port } = server.address() as AddressInfo;
    const start = `${deps.apiBase.replace(/\/+$/, '')}/api/auth/google/start?client=desktop&port=${port}&challenge=${challenge}`;
    await deps.openExternal(start);
    const r = await outcome;
    if ('error' in r) throw new Error(r.error);
    return { code: r.code, verifier };
  } finally {
    clearTimeout(timer);
    if (cancelActive === cancel) cancelActive = null;
    server.close();
    server.closeAllConnections?.();
  }
}
