// F4-02 change history: main-process half of the history panel
// (docs/decisions/F4.md "F4-02", docs/decisions/F4-ui.md).
//
// The panel asks for one page (50 entries) or one entry diff at a time; main
// forwards it through authedFetch and returns the JSON. Nothing is stored:
// no table, no cache. Each request carries a key from the renderer so that
// closing the panel aborts what is still in flight (`abort`). The in-flight
// map only holds running requests, is cleared in `finally`, and is capped.
// No timer, no listener.

export type HistoryTable = 'request' | 'collection';

export type HistoryCall =
  | { op: 'list'; key: string; workspaceId: string; table: HistoryTable; rowId: string; cursor?: string | null }
  | { op: 'entry'; key: string; workspaceId: string; table: HistoryTable; rowId: string; revision: string; full?: boolean }
  | { op: 'abort'; key: string };

export type HistoryErrorCode =
  | 'SIGNED_OUT'
  | 'OFFLINE'
  | 'UNSUPPORTED' // old server: no history endpoint
  | 'NOT_FOUND'
  | 'FORBIDDEN'
  | 'ABORTED'
  | 'ERROR';

export type HistoryResult<T> = { ok: true; data: T } | { ok: false; code: HistoryErrorCode; status?: number };

export interface HistoryDeps {
  authedFetch(path: string, init?: RequestInit): Promise<Response>;
  signedIn(): boolean;
}

/** Requests running at once; a 17th aborts the oldest (the panel runs one or two). */
export const MAX_IN_FLIGHT = 16;
/** One page or entry; the panel shows "Couldn't load history." after this. */
const REQUEST_TIMEOUT_MS = 30_000;

const NETWORK_CODES = new Set(['ECONNREFUSED', 'ENOTFOUND', 'ECONNRESET', 'ETIMEDOUT', 'EAI_AGAIN', 'UND_ERR_CONNECT_TIMEOUT']);

/** True for "no connection" failures of fetch (undici wraps the code in `cause`). */
export function isNetworkError(err: unknown): boolean {
  const e = err as { code?: string; cause?: { code?: string }; name?: string; message?: string } | null;
  const code = e?.cause?.code ?? e?.code;
  if (code && NETWORK_CODES.has(code)) return true;
  return e?.name === 'TypeError' && /fetch failed/i.test(e.message ?? '');
}

/** Server code from an error body (`{ error: { code } }`), if any. */
async function serverCode(res: Response): Promise<string | undefined> {
  try {
    const body = (await res.json()) as { error?: { code?: unknown } } | null;
    return typeof body?.error?.code === 'string' ? body.error.code : undefined;
  } catch {
    return undefined;
  }
}

/** HTTP status (and server code) -> panel state. */
export async function errorCodeFor(res: Response): Promise<HistoryErrorCode> {
  if (res.status === 401) return 'SIGNED_OUT';
  const code = await serverCode(res);
  if (res.status === 404) {
    // A server without the route answers Nest's plain 404 (HTTP_404); a
    // non-member or a gone row/entry gets its own code (WORKSPACE_NOT_FOUND,
    // HISTORY_NOT_FOUND).
    return !code || code === 'HTTP_404' ? 'UNSUPPORTED' : 'NOT_FOUND';
  }
  if (res.status === 403) return 'FORBIDDEN';
  return 'ERROR';
}

export function createHistoryClient(deps: HistoryDeps) {
  const inFlight = new Map<string, AbortController>();

  async function get<T>(key: string, path: string): Promise<HistoryResult<T>> {
    if (!deps.signedIn()) return { ok: false, code: 'SIGNED_OUT' };
    inFlight.get(key)?.abort();
    if (inFlight.size >= MAX_IN_FLIGHT) {
      const [oldest] = inFlight.keys();
      if (oldest !== undefined) {
        inFlight.get(oldest)?.abort();
        inFlight.delete(oldest);
      }
    }
    const controller = new AbortController();
    inFlight.set(key, controller);
    try {
      const res = await deps.authedFetch(path, {
        signal: AbortSignal.any([controller.signal, AbortSignal.timeout(REQUEST_TIMEOUT_MS)]),
      });
      if (!res.ok) return { ok: false, code: await errorCodeFor(res), status: res.status };
      return { ok: true, data: (await res.json()) as T };
    } catch (err) {
      if (controller.signal.aborted) return { ok: false, code: 'ABORTED' };
      if (isNetworkError(err)) return { ok: false, code: 'OFFLINE' };
      return { ok: false, code: 'ERROR' };
    } finally {
      if (inFlight.get(key) === controller) inFlight.delete(key);
    }
  }

  return {
    async call(input: HistoryCall): Promise<HistoryResult<unknown> | { ok: true }> {
      switch (input.op) {
        case 'abort': {
          inFlight.get(input.key)?.abort();
          inFlight.delete(input.key);
          return { ok: true };
        }
        case 'list': {
          const q = new URLSearchParams({ workspaceId: input.workspaceId, table: input.table, rowId: input.rowId });
          if (input.cursor) q.set('cursor', input.cursor);
          return get(input.key, `/api/sync/history?${q.toString()}`);
        }
        case 'entry': {
          const q = new URLSearchParams({
            workspaceId: input.workspaceId,
            table: input.table,
            rowId: input.rowId,
            revision: input.revision,
          });
          // "Show all": no 20 KB preview cap on the server side.
          if (input.full) q.set('full', '1');
          return get(input.key, `/api/sync/history/entry?${q.toString()}`);
        }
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
