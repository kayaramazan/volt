// F5-01/F5-02 collaboration requests (docs/decisions/F5.md): comments,
// mention members and notifications. Main forwards each call through
// authedFetch and returns the JSON; nothing is stored (no table, no cache).
// A request carries a key from the renderer so closing a dialog aborts what
// is still running; the in-flight map holds only running requests, is cleared
// in `finally` and is capped. No timer, no listener.
//
// Posting or editing a comment first checks the text against this user's own
// secret values (secrets.ts); the answer is COMMENT_HAS_SECRET with the key
// names and a redacted text, unless the caller passes allowSecret.

import type {
  CollabCall,
  CollabErrorCode,
  CollabResult,
  CommentItem,
  CommentPage,
  MemberItem,
  NotificationPage,
} from '../../../src/lib/collab-types';
import { COMMENT_MAX_CHARS } from '../../../src/lib/collab-types';
import { isNetworkError } from '../history';
import { redactSecrets, type SecretHit } from './secrets';

export interface CollabClientDeps {
  authedFetch(path: string, init?: RequestInit): Promise<Response>;
  signedIn(): boolean;
  /** Secret values of the workspace found in `body` (local DB, main only). */
  findSecrets(workspaceId: string, body: string): SecretHit[];
}

/** Requests running at once; the dialogs run one or two. */
export const MAX_IN_FLIGHT = 8;
const REQUEST_TIMEOUT_MS = 30_000;

type Failure = Exclude<CollabResult<never>, { ok: true }>;

async function serverCode(res: Response): Promise<string | undefined> {
  try {
    const body = (await res.json()) as { error?: { code?: unknown } } | null;
    return typeof body?.error?.code === 'string' ? body.error.code : undefined;
  } catch {
    return undefined;
  }
}

/** HTTP status (and server code) -> dialog state. */
export async function collabErrorFor(res: Response): Promise<Exclude<CollabErrorCode, 'COMMENT_HAS_SECRET'>> {
  if (res.status === 401) return 'SIGNED_OUT';
  const code = await serverCode(res);
  switch (res.status) {
    case 402:
      return 'PLAN_LIMIT';
    case 403:
      return code === 'PLAN_READ_ONLY' ? 'PLAN_READ_ONLY' : 'FORBIDDEN';
    case 404:
      // Nest's plain 404 = a server without the route; a gone row, comment or
      // non-member answers with its own code.
      return !code || code === 'HTTP_404' ? 'UNSUPPORTED' : 'NOT_FOUND';
    case 422:
      return code === 'COMMENT_LIMIT' ? 'COMMENT_LIMIT' : 'TOO_LONG';
    case 429:
      return 'RATE_LIMITED';
    default:
      return 'ERROR';
  }
}

export function createCollabClient(deps: CollabClientDeps) {
  const inFlight = new Map<string, AbortController>();

  async function request<T>(key: string | null, path: string, init?: RequestInit): Promise<CollabResult<T>> {
    if (!deps.signedIn()) return { ok: false, code: 'SIGNED_OUT' };
    let controller: AbortController | null = null;
    if (key) {
      inFlight.get(key)?.abort();
      if (inFlight.size >= MAX_IN_FLIGHT) {
        const [oldest] = inFlight.keys();
        if (oldest !== undefined) {
          inFlight.get(oldest)?.abort();
          inFlight.delete(oldest);
        }
      }
      controller = new AbortController();
      inFlight.set(key, controller);
    }
    try {
      const timeout = AbortSignal.timeout(REQUEST_TIMEOUT_MS);
      const res = await deps.authedFetch(path, {
        ...init,
        signal: controller ? AbortSignal.any([controller.signal, timeout]) : timeout,
      });
      if (!res.ok) return { ok: false, code: await collabErrorFor(res), status: res.status };
      const text = await res.text();
      return { ok: true, data: (text ? JSON.parse(text) : {}) as T };
    } catch (err) {
      if (controller?.signal.aborted) return { ok: false, code: 'ABORTED' };
      if (isNetworkError(err)) return { ok: false, code: 'OFFLINE' };
      return { ok: false, code: 'ERROR' };
    } finally {
      if (key && controller && inFlight.get(key) === controller) inFlight.delete(key);
    }
  }

  /** Secret gate for a body about to be sent; null = fine to send. */
  function secretGate(workspaceId: string, body: string, allowSecret: boolean | undefined): Failure | null {
    if (allowSecret) return null;
    const hits = deps.findSecrets(workspaceId, body);
    if (hits.length === 0) return null;
    return {
      ok: false,
      code: 'COMMENT_HAS_SECRET',
      keys: [...new Set(hits.map((h) => h.key))],
      redacted: redactSecrets(body, hits),
    };
  }

  const json = (method: string, body: unknown): RequestInit => ({ method, body: JSON.stringify(body) });

  return {
    async call(input: Exclude<CollabCall, { op: 'state' | 'panel' | 'view' }>): Promise<CollabResult<unknown> | { ok: true }> {
      switch (input.op) {
        case 'abort': {
          inFlight.get(input.key)?.abort();
          inFlight.delete(input.key);
          return { ok: true };
        }
        case 'comments:list': {
          const q = new URLSearchParams({ workspaceId: input.workspaceId, table: input.table, rowId: input.rowId });
          if (input.before) q.set('before', input.before);
          return request<CommentPage>(input.key, `/api/collab/comments?${q.toString()}`);
        }
        case 'comments:create': {
          if (input.body.length > COMMENT_MAX_CHARS) return { ok: false, code: 'TOO_LONG' };
          const blocked = secretGate(input.workspaceId, input.body, input.allowSecret);
          if (blocked) return blocked;
          return request<CommentItem>(
            null,
            '/api/collab/comments',
            json('POST', { workspaceId: input.workspaceId, table: input.table, rowId: input.rowId, body: input.body }),
          );
        }
        case 'comments:update': {
          if (input.body.length > COMMENT_MAX_CHARS) return { ok: false, code: 'TOO_LONG' };
          const blocked = secretGate(input.workspaceId, input.body, input.allowSecret);
          if (blocked) return blocked;
          return request<CommentItem>(
            null,
            `/api/collab/comments/${encodeURIComponent(input.commentId)}`,
            json('PATCH', { body: input.body }),
          );
        }
        case 'comments:delete':
          return request<unknown>(null, `/api/collab/comments/${encodeURIComponent(input.commentId)}`, { method: 'DELETE' });
        case 'members':
          return request<MemberItem[]>(input.key, `/api/collab/members?${new URLSearchParams({ workspaceId: input.workspaceId })}`);
        case 'notifications:list': {
          const q = new URLSearchParams();
          if (input.before) q.set('before', input.before);
          return request<NotificationPage>(input.key, `/api/notifications${q.size ? `?${q}` : ''}`);
        }
        case 'notifications:read':
          return request<unknown>(null, '/api/notifications/read', json('POST', input.all ? { all: true } : { ids: input.ids ?? [] }));
        default:
          return { ok: false, code: 'ERROR' };
      }
    },
    /** Sign-out / stopSync: abort everything still running. */
    abortAll() {
      for (const c of inFlight.values()) c.abort();
      inFlight.clear();
    },
    /** Test hook. */
    inFlightCount: () => inFlight.size,
  };
}
