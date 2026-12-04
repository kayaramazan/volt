// F6b fork and merge requests (docs/decisions/F6.md "F6-03"). Main forwards
// each call through authedFetch and returns the JSON; nothing is stored (no
// table, no cache, no timer). A request may carry a key from the renderer so
// closing the dialog aborts what is still running; the in-flight map holds
// only running requests, is cleared in `finally` and is capped.
//
// Calls that read or write server rows (create, preview, merge) run through
// `deps.sync`, which holds the workspace lock, pushes pending local edits
// first and pulls the target afterwards (engine.ts `withForkSync`).

import type {
  ForkCall,
  ForkCreated,
  ForkDirection,
  ForkErrorCode,
  ForkMerged,
  ForkPreview,
  ForkResult,
  ForkRowDiff,
  ForkStatus,
  ForkSubfolder,
} from '../../../src/lib/fork-types';
import { MERGE_MAX_ROWS } from '../../../src/lib/fork-types';
import { parseRefused, parseSubfolders } from '../../../src/lib/fork-refused';
import { isNetworkError } from '../history';

export interface ForkSyncOptions {
  /** Workspace whose lock is held for the whole call (the side that is written or read). */
  lockWorkspaceId: string;
  /** Workspaces whose pending local edits are pushed first. */
  pushIds: string[];
  /** Workspaces that must have no unpushed edits left, else PENDING_EDITS. */
  requireClean: string[];
  /** Pull `lockWorkspaceId` after a successful call. */
  pullAfter: boolean;
}

export interface ForkClientDeps {
  authedFetch(path: string, init?: RequestInit): Promise<Response>;
  signedIn(): boolean;
  /** Runs `fn` under the workspace lock with the pre/post sync steps; refusals come back as results. */
  sync<T>(opts: ForkSyncOptions, fn: () => Promise<ForkResult<T>>): Promise<ForkResult<T>>;
}

/** Requests running at once; the dialogs run one or two. */
export const MAX_IN_FLIGHT = 8;
const REQUEST_TIMEOUT_MS = 30_000;
/** The merge transaction may take 30 s on the server. */
const MERGE_TIMEOUT_MS = 60_000;

interface ErrorBody {
  error?: { code?: unknown } | null;
  refused?: unknown;
  details?: unknown;
}

async function readBody(res: Response): Promise<ErrorBody | null> {
  try {
    return (await res.json()) as ErrorBody | null;
  } catch {
    return null;
  }
}

/** HTTP status (and server code) -> dialog state. */
export async function forkErrorFor(
  res: Response,
): Promise<{ code: ForkErrorCode; refused?: ReturnType<typeof parseRefused>; subfolders?: ForkSubfolder[] }> {
  if (res.status === 401) return { code: 'SIGNED_OUT' };
  const body = await readBody(res);
  const raw = typeof body?.error?.code === 'string' ? body.error.code : '';
  const code = raw.toUpperCase();
  const refused = parseRefused(body);
  switch (res.status) {
    case 402:
      if (refused.length > 0) return { code: 'REFUSED', refused };
      return { code: code.includes('FORK_LIMIT') ? 'FORK_CAP' : 'PLAN_LIMIT' };
    case 403:
      if (code === 'PLAN_READ_ONLY') return { code: 'PLAN_READ_ONLY' };
      if (code === 'PLAN_FEATURE_UNAVAILABLE') return { code: 'PLAN_LIMIT' };
      if (code === 'FORK_TARGET_INVALID') return { code: 'WRONG_COMPANY' };
      if (refused.length > 0 || code === 'FOLDER_READ_ONLY') return { code: 'REFUSED', refused };
      return { code: 'FORBIDDEN' };
    case 404:
      // Nest's plain 404 = a server without the route; a gone fork has its own code.
      return { code: !code || code === 'HTTP_404' ? 'UNSUPPORTED' : 'NOT_FOUND' };
    case 409:
      if (code === 'MERGE_STALE') return { code: 'MERGE_STALE' };
      if (code === 'FORK_DETACHED') return { code: 'NOT_FOUND' };
      if (code === 'FORK_ROOT_DELETED') return { code: 'ROOT_DELETED' };
      return { code: 'ERROR' };
    case 422:
      if (code === 'MERGE_TOO_LARGE') {
        const subfolders = parseSubfolders(body);
        return { code: 'MERGE_TOO_LARGE', ...(subfolders.length ? { subfolders } : {}) };
      }
      if (code === 'MERGE_UNRESOLVED') return { code: 'UNRESOLVED' };
      if (code === 'FORK_TOO_LARGE') return { code: 'TOO_LARGE_TO_FORK' };
      if (code === 'FORK_LIMIT') return { code: 'FORK_CAP' };
      if (refused.length > 0 || code === 'FOLDER_READ_ONLY') return { code: 'REFUSED', refused };
      return { code: 'ERROR' };
    case 429:
      return { code: 'RATE_LIMITED' };
    default:
      return { code: 'ERROR' };
  }
}

const enc = encodeURIComponent;
const forkPath = (id: string) => `/api/sync/forks/${enc(id)}`;

export function createForkClient(deps: ForkClientDeps) {
  const inFlight = new Map<string, AbortController>();

  async function request<T>(key: string | null, path: string, init?: RequestInit, timeoutMs = REQUEST_TIMEOUT_MS): Promise<ForkResult<T>> {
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
      const timeout = AbortSignal.timeout(timeoutMs);
      const res = await deps.authedFetch(path, {
        ...init,
        signal: controller ? AbortSignal.any([controller.signal, timeout]) : timeout,
      });
      if (!res.ok) {
        const err = await forkErrorFor(res);
        return {
          ok: false,
          code: err.code,
          status: res.status,
          ...(err.refused?.length ? { refused: err.refused } : {}),
          ...(err.subfolders ? { subfolders: err.subfolders } : {}),
        };
      }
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

  const json = (method: string, body: unknown): RequestInit => ({ method, body: JSON.stringify(body) });

  /** The workspace a merge writes to: the source for toSource, the fork otherwise. */
  const targetOf = (direction: ForkDirection, sourceWorkspaceId: string, forkWorkspaceId: string) =>
    direction === 'toSource' ? sourceWorkspaceId : forkWorkspaceId;

  return {
    async call(input: ForkCall): Promise<ForkResult<unknown> | { ok: true }> {
      switch (input.op) {
        case 'abort': {
          inFlight.get(input.key)?.abort();
          inFlight.delete(input.key);
          return { ok: true };
        }
        case 'create':
          // The source's pending edits go first so the copy has them; the
          // copy lands in the target, which is pulled once afterwards.
          return deps.sync<ForkCreated>(
            { lockWorkspaceId: input.targetWorkspaceId, pushIds: [input.sourceWorkspaceId, input.targetWorkspaceId], requireClean: [], pullAfter: true },
            () =>
              request<ForkCreated>(
                null,
                '/api/sync/forks',
                json('POST', {
                  sourceWorkspaceId: input.sourceWorkspaceId,
                  collectionId: input.collectionId,
                  targetWorkspaceId: input.targetWorkspaceId,
                  forkId: input.forkId,
                }),
                60_000,
              ),
          );
        case 'status':
          return request<ForkStatus>(input.key, forkPath(input.forkId));
        case 'preview':
          return deps.sync<ForkPreview>(
            {
              lockWorkspaceId: targetOf(input.direction, input.sourceWorkspaceId, input.forkWorkspaceId),
              pushIds: [input.sourceWorkspaceId, input.forkWorkspaceId],
              requireClean: [],
              pullAfter: false,
            },
            async () => {
              const res = await request<ForkPreview>(input.key, `${forkPath(input.forkId)}/preview`, json('POST', { direction: input.direction, ...(input.scopeCollectionId ? { scopeCollectionId: input.scopeCollectionId } : {}) }));
              if (!res.ok) return res;
              // Bounded: the renderer never holds more rows than the merge cap.
              const rows = Array.isArray(res.data.rows) ? res.data.rows : [];
              return {
                ok: true,
                data: {
                  ...res.data,
                  rows: rows.slice(0, MERGE_MAX_ROWS),
                  ...(Array.isArray(res.data.subfolders) ? { subfolders: res.data.subfolders.slice(0, 50) } : {}),
                },
              };
            },
          );
        case 'diff':
          return request<ForkRowDiff>(input.key, `${forkPath(input.forkId)}/diff?rowId=${enc(input.rowId)}${input.scopeCollectionId ? `&scopeCollectionId=${enc(input.scopeCollectionId)}` : ''}`);
        case 'merge': {
          const target = targetOf(input.direction, input.sourceWorkspaceId, input.forkWorkspaceId);
          return deps.sync<ForkMerged>(
            { lockWorkspaceId: target, pushIds: [input.sourceWorkspaceId, input.forkWorkspaceId], requireClean: [target], pullAfter: true },
            () =>
              request<ForkMerged>(
                null,
                `${forkPath(input.forkId)}/merge`,
                json('POST', {
                  direction: input.direction,
                  sourceRevision: input.sourceRevision,
                  forkRevision: input.forkRevision,
                  resolutions: input.resolutions,
                  ...(input.scopeCollectionId ? { scopeCollectionId: input.scopeCollectionId } : {}),
                }),
                MERGE_TIMEOUT_MS,
              ),
          );
        }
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
