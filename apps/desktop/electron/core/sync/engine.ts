// Local sync engine.
//
// Responsibilities:
//   1. Watch local DB for dirty rows; debounce-push every 5s
//   2. Poll-pull every 30s
//   3. Maintain SSE stream for real-time push notifications
//   4. Handle 409 conflict via pull-first-then-repush
//   5. Emit `sync:stateChanged`, `data:changed`, `sync:conflictDetected` events
//   6. Update conflict log when local dirty changes get overwritten by pulls

import { BrowserWindow } from 'electron';
import {
  SYNC_PULL_INTERVAL_MS,
  SYNC_PUSH_DEBOUNCE_MS,
  type SyncChange,
  type SyncPullOutput,
  type SyncPushOutput,
} from '@volt/shared';

import {
  applyPulledChange,
  clearDirtyFlags,
  createWorkspace,
  deleteWorkspaceLocal,
  discardLocalChanges,
  getState,
  listDirtyRows,
  listWorkspaces,
  recordConflict,
  setState as setAppState,
  setWorkspaceRemoteRevision,
  setWorkspaceRole,
  updateWorkspaceFromRemote,
} from '../db/queries';
import { normalizeRole } from '../db/readonly';
import { toSharedVariables, type VariableRow } from '../db/variable-local';
import { authedFetch, currentSessionToken, currentUser, getApiBase } from '../auth/manager';
import { scheduleSnapshot } from '../widget/bridge';
import {
  ERROR_AFTER_FAILURES,
  PushHttpError,
  buildPushBody,
  formatOversize,
  nextTransientState,
  packChunks,
  parseRetryAfter,
  serializeChange,
  sortParentsFirst,
  type OversizeChange,
  type PushRetryState,
  type SerializedChange,
} from './push-policy';

type SyncState = 'offline' | 'syncing' | 'synced' | 'conflict' | 'error';

let pushTimer: NodeJS.Timeout | null = null;
let pullTimer: NodeJS.Timeout | null = null;
const sseControllers = new Map<string, AbortController>();
let currentState: SyncState = 'offline';
let lastSyncedAt: number | null = null;
let lastError: string | undefined;

// Per-workspace push retry state (P-01). Only holds workspaces whose last
// push failed; bounded by the workspace count, cleared on success, stopSync,
// lost access, a new local edit (parked only) and forceSync. No timer of its
// own: the existing push tick checks `nextAttemptAt`.
const pushRetry = new Map<string, PushRetryState>();
// Workspaces with an SSE-triggered pull already queued behind the lock.
const queuedPulls = new Set<string>();

// ─────────────────────────────────────────────────────────
// Lifecycle
// ─────────────────────────────────────────────────────────

export function startSync() {
  if (!currentSessionToken()) {
    setState('offline');
    return;
  }
  // A fresh start from a clean state — drop any prior circuit-breaker
  // trip so we'll try the backend again.
  resetCircuitBreaker();
  setState('synced');
  schedulePush();
  schedulePull();
  openStreams();
  // Pick up team workspaces this user can see but doesn't have locally yet
  // (joined a team, teammate created a workspace, …).
  void refreshRemoteWorkspaces().catch((err) => {
    if (!isBackendUnreachable(err)) console.warn('[sync] workspace refresh failed:', (err as Error).message);
  });
}

// ─────────────────────────────────────────────────────────
// Per-workspace serialization
//
// Push and pull for the same workspace must never interleave: a pull that
// lands between a push request and its response would advance
// remoteRevision past rows we haven't seen, and two pulls racing would apply
// changes twice. Every network operation for a workspace runs through this
// queue. (The old `currentState === 'syncing'` guard was both racy and could
// get stuck, silently disabling all future pushes.)
// ─────────────────────────────────────────────────────────

const wsQueues = new Map<string, Promise<unknown>>();
let inFlightOps = 0;

function withWorkspaceLock<T>(workspaceId: string, fn: () => Promise<T>): Promise<T> {
  const prev = wsQueues.get(workspaceId) ?? Promise.resolve();
  const run = prev.catch(() => undefined).then(async () => {
    inFlightOps += 1;
    setState('syncing');
    try {
      return await fn();
    } finally {
      inFlightOps -= 1;
      // Last operation done: publish the outcome it asked for (or 'synced').
      if (inFlightOps === 0) {
        const next = pendingTerminal ?? 'synced';
        pendingTerminal = null;
        if (currentState === 'syncing') setState(next);
      }
    }
  });
  wsQueues.set(workspaceId, run.catch(() => undefined));
  return run;
}

/**
 * Settle the visible state. While operations are still running, remember
 * the outcome and apply it when the last one finishes (errors/offline win
 * over 'synced' so a failure isn't hidden by a later success).
 */
let pendingTerminal: SyncState | null = null;
function settleState(next: SyncState) {
  if (inFlightOps > 0) {
    if (pendingTerminal === null || pendingTerminal === 'synced') pendingTerminal = next;
    return;
  }
  setState(next);
}

// ─────────────────────────────────────────────────────────
// Remote workspace discovery
// ─────────────────────────────────────────────────────────

interface RemoteWorkspace {
  id: string;
  name: string;
  ownerUserId: string | null;
  ownerTeamId: string | null;
  /** F1-02. Absent from an old backend: keep the stored role. */
  role?: string | null;
}

const KNOWN_REMOTE_KEY = 'sync.known_remote_workspaces.';

/**
 * Mirror the server's workspace list locally:
 *   - workspaces the user gained access to (joined a team, a teammate created
 *     one) are created locally and pulled right away, with a live SSE stream;
 *   - renames made elsewhere are applied;
 *   - workspaces that disappeared from the server for THIS user (deleted, or
 *     the user was removed from the team) are removed locally. If they still
 *     hold unpushed local edits they are kept as local-only instead, so no
 *     work is lost.
 * "Disappeared" is judged against the list this same user saw last time, so
 * switching accounts never deletes another account's workspaces.
 */
export async function refreshRemoteWorkspaces(): Promise<{ added: string[]; removed: string[]; renamed: string[] }> {
  const out = { added: [] as string[], removed: [] as string[], renamed: [] as string[] };
  const user = currentUser();
  if (!currentSessionToken() || !user) return out;
  const res = await authedFetch('/api/workspaces');
  if (res.status === 401) {
    stopSync();
    return out;
  }
  if (!res.ok) throw new Error(`Workspace list failed: ${res.status}`);
  recordReachable();
  const body = (await res.json()) as { personal: RemoteWorkspace[]; team: RemoteWorkspace[] };
  const remote = [...(body.personal ?? []), ...(body.team ?? [])];
  const remoteIds = new Set(remote.map((w) => w.id));
  const local = new Map(listWorkspaces().map((w) => [w.id, w]));

  for (const rw of remote) {
    const lw = local.get(rw.id);
    if (!lw) {
      createWorkspace({
        id: rw.id,
        name: rw.name,
        localOnly: false,
        ownerUserId: rw.ownerUserId,
        ownerTeamId: rw.ownerTeamId,
      });
      const role = normalizeRole(rw.role);
      if (role && role !== 'OWNER') setWorkspaceRole(rw.id, role);
      out.added.push(rw.id);
      continue;
    }
    // F1-02: a role change is applied like a rename (no extra request).
    const role = normalizeRole(rw.role);
    const roleChanged = !!role && lw.role !== role;
    if (roleChanged && role) setWorkspaceRole(rw.id, role);
    // Promoted to a non-viewer role: re-arm the 403 refresh for a later
    // downgrade. An unchanged (stale) role keeps it armed-off, so no loop.
    if (roleChanged && role !== 'VIEWER') viewerRejected.delete(rw.id);
    if (lw.name !== rw.name || lw.localOnly || (lw.ownerTeamId ?? null) !== (rw.ownerTeamId ?? null)) {
      updateWorkspaceFromRemote(rw.id, {
        name: rw.name,
        ownerTeamId: rw.ownerTeamId,
        ownerUserId: rw.ownerUserId,
      });
      out.renamed.push(rw.id);
    } else if (roleChanged) {
      out.renamed.push(rw.id);
    }
  }

  const knownKey = KNOWN_REMOTE_KEY + user.id;
  let previouslyKnown: string[] = [];
  try {
    previouslyKnown = JSON.parse(getState(knownKey) ?? '[]') as string[];
  } catch {
    previouslyKnown = [];
  }
  for (const id of previouslyKnown) {
    if (remoteIds.has(id)) continue;
    const lw = local.get(id);
    if (!lw || lw.localOnly) continue;
    const d = listDirtyRows(id);
    const hasUnpushed = d.collections.length + d.requests.length + d.environments.length > 0;
    sseControllers.get(id)?.abort();
    sseControllers.delete(id);
    pushRetry.delete(id);
    queuedPulls.delete(id);
    if (hasUnpushed) {
      // Keep the user's unsynced work; it just stops syncing.
      updateWorkspaceFromRemote(id, { localOnly: true, name: `${lw.name} (offline copy)` });
      // A local-only copy is the user's own: never read-only.
      if (lw.role !== 'OWNER') setWorkspaceRole(id, 'OWNER');
      viewerRejected.delete(id);
      console.log(`[sync] lost access to workspace ${id}; kept as a local-only copy (unsynced edits)`);
    } else {
      deleteWorkspaceLocal(id);
      console.log(`[sync] lost access to workspace ${id}; removed locally`);
    }
    out.removed.push(id);
  }
  setAppState(knownKey, JSON.stringify([...remoteIds]));

  if (out.added.length || out.removed.length || out.renamed.length) {
    broadcast({ type: 'data:changed', table: 'workspace' });
  }
  // New workspaces: live stream + initial pull.
  openStreams();
  await Promise.all(
    out.added.map((id) =>
      pullWorkspace(id).catch((err) => console.warn(`[sync] initial pull failed for ${id}:`, (err as Error).message)),
    ),
  );
  return out;
}

export function stopSync() {
  if (pushTimer) clearInterval(pushTimer);
  if (pullTimer) clearInterval(pullTimer);
  pushTimer = null;
  pullTimer = null;
  for (const controller of sseControllers.values()) controller.abort();
  sseControllers.clear();
  pushRetry.clear();
  queuedPulls.clear();
  viewerRejected.clear();
  accessLostRefreshed.clear();
  setState('offline');
}

// ─────────────────────────────────────────────────────────
// Offline circuit breaker
//
// After N consecutive "backend unreachable" failures the engine stops
// retrying entirely so the terminal isn't peppered with reconnect
// attempts. The breaker only re-arms via:
//   - startSync() — e.g. a fresh login starts the engine over
//   - forceSync() — user explicitly clicks the sync indicator
// Successful operations reset the counter.
// ─────────────────────────────────────────────────────────

const UNREACHABLE_TRIP_THRESHOLD = 3;
let unreachableCount = 0;
let breakerTripped = false;

function recordUnreachable() {
  unreachableCount += 1;
  if (!breakerTripped && unreachableCount >= UNREACHABLE_TRIP_THRESHOLD) {
    tripCircuitBreaker();
  }
}

function tripCircuitBreaker() {
  if (breakerTripped) return;
  breakerTripped = true;
  console.log(
    `[sync] backend unreachable ${UNREACHABLE_TRIP_THRESHOLD}x — pausing sync (click the sync indicator or sign in again to retry)`,
  );
  if (pushTimer) clearInterval(pushTimer);
  if (pullTimer) clearInterval(pullTimer);
  pushTimer = null;
  pullTimer = null;
  for (const controller of sseControllers.values()) controller.abort();
  sseControllers.clear();
  sseBackoff.clear();
  setState('offline');
}

function resetCircuitBreaker() {
  unreachableCount = 0;
  breakerTripped = false;
}

function recordReachable() {
  if (unreachableCount !== 0 || breakerTripped) {
    resetCircuitBreaker();
  }
}

/**
 * Called from IPC handlers after any local write — triggers a push soon
 * (within debounce window) rather than waiting for the interval.
 */
export function notifyDirty() {
  if (!currentSessionToken()) return;
  // A new local edit is the user's retry for workspaces parked on a
  // permanent error (the edit may have fixed it). Backoff stays untouched.
  // Viewer workspaces (F1-02) stay parked: their edits can never be pushed.
  if (pushRetry.size > 0) {
    const viewers = viewerWorkspaceIds();
    for (const [id, st] of pushRetry) if (st.parked && !viewers.has(id)) pushRetry.delete(id);
  }
  // Coalesce bursts of edits (typing, multi-row saves) into one push shortly
  // after the last change. runPushOnce() is re-entrancy safe, and the regular
  // interval still runs as a fallback.
  if (dirtyPushTimer) clearTimeout(dirtyPushTimer);
  dirtyPushTimer = setTimeout(() => {
    dirtyPushTimer = null;
    // Every local write path calls notifyDirty, including ones without a
    // renderer mutation (sidebar drag/rename, MCP tools), so refresh the
    // pending-changes count here, once per burst, even if the push is parked.
    emitStateChanged();
    void runPushOnce();
  }, 750);
}
let dirtyPushTimer: NodeJS.Timeout | null = null;

// ─────────────────────────────────────────────────────────
// Push loop
// ─────────────────────────────────────────────────────────

function schedulePush() {
  pushTimer = setInterval(() => {
    void runPushOnce();
  }, SYNC_PUSH_DEBOUNCE_MS);
}

async function runPushOnce() {
  if (!currentSessionToken()) return; // signed out or session expired: no push
  if (breakerTripped) return; // backend was unreachable, stand down
  const all = listWorkspaces();
  // F1-02: viewer workspaces never push (the server would answer 403).
  const workspacesToSync = all.filter((w) => !w.localOnly && w.dirty && w.role !== 'VIEWER');
  if (workspacesToSync.length === 0) {
    // Loud diagnostic: explain why nothing was pushed. Only log once per
    // 10s window so this doesn't drown the terminal.
    if (Date.now() - (lastIdleLogAt ?? 0) > 10_000) {
      lastIdleLogAt = Date.now();
      const totals = {
        total: all.length,
        localOnly: all.filter((w) => w.localOnly).length,
        cloudClean: all.filter((w) => !w.localOnly && !w.dirty).length,
        cloudDirty: all.filter((w) => !w.localOnly && w.dirty).length,
        loggedIn: !!currentSessionToken(),
      };
      console.log('[sync] nothing to push', totals);
    }
    return;
  }

  const now = Date.now();
  for (const ws of workspacesToSync) {
    const retry = pushRetry.get(ws.id);
    // Parked on a permanent error, or backing off after a transient one.
    if (retry && (retry.parked || retry.nextAttemptAt > now)) continue;
    if (pushesInFlight.has(ws.id)) continue; // a long chunked push is still running
    try {
      console.log(`[sync] pushing workspace ${ws.id} (${ws.name}) baseRev=${ws.remoteRevision}`);
      await pushWorkspace(ws.id, ws.remoteRevision);
      console.log(`[sync] push ok for ${ws.id}`);
      pushRetry.delete(ws.id);
      recordReachable();
    } catch (err) {
      if (isBackendUnreachable(err)) {
        console.log(`[sync] push skipped (backend unreachable) for ${ws.id}`);
        settleState('offline');
        recordUnreachable();
        // Once the breaker trips, no point trying other workspaces — same outcome.
        if (breakerTripped) return;
      } else {
        recordPushFailure(ws.id, err);
      }
    }
  }
}

/**
 * Permanent (4xx other than 401/409/429, or a row too large to sync): park the
 * workspace and show the error until a new local edit or forceSync.
 * Anything else (5xx, 429, timeouts): back off, show the error after
 * ERROR_AFTER_FAILURES consecutive failures.
 */
function recordPushFailure(workspaceId: string, err: unknown) {
  const msg = err instanceof Error ? err.message : String(err);
  const prev = pushRetry.get(workspaceId);
  // F1-02: a viewer's rejected push is not a sync error. Park the workspace
  // (no retry loop) and let the view-only pending status speak for it.
  if ((err as { serverCode?: string }).serverCode === VIEWER_READ_ONLY_CODE) {
    pushRetry.set(workspaceId, {
      failures: (prev?.failures ?? 0) + 1,
      nextAttemptAt: Number.POSITIVE_INFINITY,
      parked: true,
      reason: msg,
      viewerBlocked: true,
    });
    emitStateChanged();
    return;
  }
  if (err instanceof PushHttpError && err.kind === 'permanent') {
    console.error(`[sync] push FAILED for ${workspaceId} (not retrying until the next edit):`, msg);
    pushRetry.set(workspaceId, {
      failures: (prev?.failures ?? 0) + 1,
      nextAttemptAt: Number.POSITIVE_INFINITY,
      parked: true,
      reason: msg,
    });
    lastError = msg;
    settleState('error');
    return;
  }
  const retryAfterMs = err instanceof PushHttpError ? err.retryAfterMs : null;
  const next = nextTransientState(prev, Date.now(), retryAfterMs, msg);
  pushRetry.set(workspaceId, next);
  console.error(
    `[sync] push FAILED for ${workspaceId} (attempt ${next.failures}, retry in ${Math.round((next.nextAttemptAt - Date.now()) / 1000)} s):`,
    msg,
  );
  if (next.failures >= ERROR_AFTER_FAILURES) {
    lastError = msg;
    settleState('error');
  }
}

/** The push error that should stay visible, if any workspace has one. */
function outstandingPushError(): string | undefined {
  for (const st of pushRetry.values()) {
    if (st.viewerBlocked) continue;
    if (st.parked || st.failures >= ERROR_AFTER_FAILURES) return st.reason;
  }
  return undefined;
}

let lastIdleLogAt: number | null = null;

// One push per workspace queued or running at a time: a long chunked push
// spans several 5 s ticks, which must not stack up behind it (and bypass the
// backoff of the run in progress).
const pushesInFlight = new Map<string, Promise<void>>();

function pushWorkspace(workspaceId: string, _baseRevision?: string): Promise<void> {
  const running = pushesInFlight.get(workspaceId);
  if (running) return running;
  const p = withWorkspaceLock(workspaceId, () => pushWorkspaceLocked(workspaceId)).finally(() => {
    pushesInFlight.delete(workspaceId);
  });
  pushesInFlight.set(workspaceId, p);
  return p;
}

/** Push request timeout; a timeout counts as a transient failure. */
const PUSH_REQUEST_TIMEOUT_MS = 60_000;
/** 409s tolerated in one push run before handing over to the next tick. */
const MAX_CONFLICTS_PER_RUN = 3;

/**
 * Dirty rows of a workspace as serialized changes, in push order:
 * collections parents-first, then requests, then environments. Lazy, so each
 * change is stringified only when its chunk is packed.
 *
 * Records each yielded row's updatedAt in `sent` (keyed `table:rowId`) so the
 * ack clears dirty only if the row was not edited while the run was in flight.
 */
function* dirtyChanges(workspaceId: string, sent: Map<string, number>): Generator<SerializedChange> {
  const dirty = listDirtyRows(workspaceId);
  for (const c of sortParentsFirst(dirty.collections)) {
    sent.set(`collection:${c.id}`, c.updatedAt);
    yield serializeChange<SyncChange>(
      c.deletedAt
        ? { op: 'delete', table: 'collection', rowId: c.id }
        : {
            op: 'upsert',
            table: 'collection',
            rowId: c.id,
            data: {
              id: c.id,
              parentId: c.parentId,
              name: c.name,
              description: c.description ?? '',
              sortOrder: c.sortOrder,
              variables: sharedVariables(c.variables),
              auth: JSON.parse(c.auth),
              headers: JSON.parse(c.headers),
            },
          },
      c.name,
    );
  }
  for (const r of dirty.requests) {
    sent.set(`request:${r.id}`, r.updatedAt);
    yield serializeChange<SyncChange>(
      r.deletedAt
        ? { op: 'delete', table: 'request', rowId: r.id }
        : {
            op: 'upsert',
            table: 'request',
            rowId: r.id,
            data: {
              id: r.id,
              collectionId: r.collectionId,
              name: r.name,
              method: r.method,
              url: r.url,
              headers: JSON.parse(r.headers),
              queryParams: JSON.parse(r.queryParams),
              pathVariables: safeParse(r.pathVariables, []),
              bodyType: r.bodyType,
              body: JSON.parse(r.body),
              auth: JSON.parse(r.auth),
              preRequestScript: r.preRequestScript,
              postResponseScript: r.postResponseScript,
              description: r.description ?? '',
              examples: safeParse(r.examples, []),
              sortOrder: r.sortOrder,
            },
          },
      r.name,
    );
  }
  for (const e of dirty.environments) {
    sent.set(`environment:${e.id}`, e.updatedAt);
    yield serializeChange<SyncChange>(
      e.deletedAt
        ? { op: 'delete', table: 'environment', rowId: e.id }
        : {
            op: 'upsert',
            table: 'environment',
            rowId: e.id,
            data: {
              id: e.id,
              name: e.name,
              sortOrder: e.sortOrder,
              variables: sharedVariables(e.variables),
            },
          },
      e.name,
    );
  }
  // History never leaves the device: snapshots carry resolved auth headers
  // and tokens, and teammates must not see each other's traffic.
}

/**
 * Pushes the workspace's dirty rows in chunks (docs/decisions/F0.5.md P-01),
 * all under the one workspace lock the caller holds. Each 2xx clears that
 * chunk's dirty flags and advances remoteRevision right away, so a 409 on a
 * later chunk pulls from the revision after the last accepted chunk.
 */
async function pushWorkspaceLocked(workspaceId: string): Promise<void> {
  let conflicts = 0;
  let pushedAny = false;
  const oversize: OversizeChange[] = [];
  try {
    for (;;) {
      // Always read the CURRENT base revision under the lock; a pull that ran
      // just before us may have advanced it.
      const wsRow = listWorkspaces().find((w) => w.id === workspaceId);
      if (!wsRow || wsRow.localOnly || wsRow.role === 'VIEWER') return;
      let baseRevision = wsRow.remoteRevision;
      oversize.length = 0;
      let outcome: 'done' | 'conflict' = 'done';
      // Rebuilt on every pass (incl. after a 409) from a fresh dirty snapshot.
      const sent = new Map<string, number>();

      for (const chunk of packChunks(dirtyChanges(workspaceId, sent), (o) => oversize.push(o))) {
        const res = await authedFetch('/api/sync/push', {
          method: 'POST',
          body: buildPushBody(workspaceId, baseRevision, chunk),
          signal: AbortSignal.timeout(PUSH_REQUEST_TIMEOUT_MS),
        });
        if (res.status === 409) {
          await res.json().catch(() => null);
          outcome = 'conflict';
          break;
        }
        if (res.status === 401) {
          // Session expired — stop syncing (same as pull).
          stopSync();
          return;
        }
        if (!res.ok) {
          const err = await pushHttpError(res);
          // F1-02: our stored role is stale. One workspace-list refresh stores
          // the new role; the error itself parks the workspace (no loop).
          if (res.status === 403 && err.serverCode === VIEWER_READ_ONLY_CODE) onViewerRejected(workspaceId);
          // F2: removed from the team (or team deleted) by someone else. The
          // server answers 404/403 WORKSPACE_NOT_FOUND; one refresh drops the
          // workspace or turns it into an offline copy (same as the leave path).
          if ((res.status === 404 || res.status === 403) && err.serverCode === 'WORKSPACE_NOT_FOUND') {
            onAccessLost(workspaceId);
          }
          throw err;
        }
        const result = (await res.json()) as SyncPushOutput;
        clearDirtyFlags(
          workspaceId,
          result.applied.map((a) => ({ ...a, updatedAt: sent.get(`${a.table}:${a.rowId}`) })),
        );
        for (const c of chunk) sent.delete(`${c.table}:${c.rowId}`);
        setWorkspaceRemoteRevision(workspaceId, result.newRevision);
        baseRevision = result.newRevision;
        pushedAny = true;
      }

      if (outcome === 'done') break;
      // Stale baseRevision: someone pushed first. Pull what we missed (from OUR
      // revision, never jump ahead or we'd skip their rows), then rebuild the
      // still-dirty list and continue.
      conflicts += 1;
      await pullWorkspaceLocked(workspaceId);
      if (conflicts >= MAX_CONFLICTS_PER_RUN) return; // busy teammate; the next tick retries
    }
  } finally {
    if (pushedAny) {
      lastSyncedAt = Date.now();
      emitDataChanged(workspaceId); // once per run, not per chunk
    }
  }

  const [firstOversize] = oversize;
  if (firstOversize) {
    const more = oversize.length > 1 ? ` (+${oversize.length - 1} more)` : '';
    // Permanent: the row stays dirty, the workspace is parked until a new edit.
    throw new PushHttpError(413, null, formatOversize(firstOversize) + more);
  }
  settleState('synced');
}

async function pushHttpError(res: Response): Promise<PushHttpError & { serverCode?: string }> {
  let detail = '';
  let serverCode: string | undefined;
  try {
    const body = (await res.json()) as { error?: { code?: string; message?: string } };
    detail = body?.error?.message ?? body?.error?.code ?? '';
    serverCode = body?.error?.code;
  } catch {
    /* not JSON */
  }
  const err = new PushHttpError(
    res.status,
    parseRetryAfter(res.headers.get('retry-after')),
    `Push failed: ${res.status}${detail ? ` (${detail})` : ''}`,
  );
  return Object.assign(err, { serverCode });
}

// ─────────────────────────────────────────────────────────
// F1-02: viewer workspaces (docs/decisions/F1.md)
// ─────────────────────────────────────────────────────────

const VIEWER_READ_ONLY_CODE = 'TEAM_VIEWER_READ_ONLY';
// Workspaces whose push got TEAM_VIEWER_READ_ONLY: one refresh each until
// stopSync. Bounded by the workspace count.
const viewerRejected = new Set<string>();

// F2: workspaces whose push got WORKSPACE_NOT_FOUND; one refresh each until
// stopSync (bounded by workspace count, cannot loop).
const accessLostRefreshed = new Set<string>();

function onAccessLost(workspaceId: string) {
  if (accessLostRefreshed.has(workspaceId)) return;
  accessLostRefreshed.add(workspaceId);
  void refreshRemoteWorkspaces()
    .then(() => {
      // Gone or now a local-only copy: clear the error state for it.
      pushRetry.delete(workspaceId);
      // Only clear the error when no other workspace still has a push error.
      if (currentState === 'error' && !outstandingPushError()) settleState('synced');
      else emitStateChanged();
    })
    .catch((err) => console.warn('[sync] workspace refresh after access loss failed:', (err as Error).message));
}

function viewerWorkspaceIds(): Set<string> {
  return new Set(listWorkspaces().filter((w) => w.role === 'VIEWER').map((w) => w.id));
}

function onViewerRejected(workspaceId: string) {
  if (viewerRejected.has(workspaceId)) return;
  viewerRejected.add(workspaceId);
  void refreshRemoteWorkspaces()
    .then(() => {
      // Role stored: the push error gives way to the "view only" status.
      if (viewerWorkspaceIds().has(workspaceId)) {
        pushRetry.delete(workspaceId);
        if (currentState === 'error') settleState('synced');
        else emitStateChanged();
      }
    })
    .catch((err) => console.warn('[sync] workspace refresh after 403 failed:', (err as Error).message));
}

/** Unpushed rows in viewer workspaces: shown as "N local changes can't sync (view only)". */
function getViewOnlyPending(): { count: number; workspaceIds: string[] } {
  let count = 0;
  const workspaceIds: string[] = [];
  for (const w of listWorkspaces()) {
    if (w.localOnly || !w.dirty || w.role !== 'VIEWER') continue;
    const d = listDirtyRows(w.id);
    const n = d.collections.length + d.requests.length + d.environments.length;
    if (n > 0) {
      count += n;
      workspaceIds.push(w.id);
    }
  }
  return { count, workspaceIds };
}

/**
 * "Discard local changes" for a viewer workspace: under the workspace lock,
 * hard-delete never-synced rows, clear dirty on the rest, then pull since=0.
 */
export async function discardWorkspaceChanges(workspaceId: string): Promise<{ discarded: number }> {
  const ws = listWorkspaces().find((w) => w.id === workspaceId);
  if (!ws || ws.localOnly) return { discarded: 0 };
  return withWorkspaceLock(workspaceId, async () => {
    const discarded = discardLocalChanges(workspaceId);
    pushRetry.delete(workspaceId);
    emitDataChanged(workspaceId);
    try {
      if (currentSessionToken()) await pullWorkspaceLocked(workspaceId);
    } finally {
      emitStateChanged();
    }
    return { discarded };
  });
}

// ─────────────────────────────────────────────────────────
// Pull loop
// ─────────────────────────────────────────────────────────

function schedulePull() {
  pullTimer = setInterval(() => {
    void runPullOnce();
  }, SYNC_PULL_INTERVAL_MS);
}

async function runPullOnce() {
  if (breakerTripped) return; // backend was unreachable, stand down
  // Also catches workspaces created/shared/renamed/removed elsewhere.
  try {
    await refreshRemoteWorkspaces();
  } catch (err) {
    if (isBackendUnreachable(err)) {
      recordUnreachable();
      if (breakerTripped) return;
    } else {
      console.warn('[sync] workspace refresh failed:', (err as Error).message);
    }
  }
  openStreams();
  const wss = listWorkspaces().filter((w) => !w.localOnly);
  for (const ws of wss) {
    try {
      await pullWorkspace(ws.id);
      recordReachable();
    } catch (err) {
      // Single workspace failing is non-fatal — log and continue. Quiet
      // the common "backend isn't running" cases.
      if (isBackendUnreachable(err)) {
        console.log(`[sync] pull skipped (backend unreachable) for ${ws.id}`);
        recordUnreachable();
        if (breakerTripped) return;
      } else {
        console.error(`Pull failed for workspace ${ws.id}:`, err);
      }
    }
  }
}

function pullWorkspace(workspaceId: string): Promise<void> {
  return withWorkspaceLock(workspaceId, () => pullWorkspaceLocked(workspaceId));
}

async function pullWorkspaceLocked(workspaceId: string): Promise<void> {
  const ws = listWorkspaces().find((w) => w.id === workspaceId);
  if (!ws || ws.localOnly) return;
  const since = ws.remoteRevision;

  const res = await authedFetch(`/api/sync/pull?workspaceId=${workspaceId}&since=${since}`);
  if (!res.ok) {
    if (res.status === 401) {
      // Session expired — stop syncing
      stopSync();
      return;
    }
    throw new Error(`Pull failed: ${res.status}`);
  }
  const data = (await res.json()) as SyncPullOutput;
  if (data.changes.length === 0 && data.currentRevision === since) {
    settleState(currentState === 'conflict' ? 'conflict' : 'synced');
    return; // nothing new
  }

  const conflicts: Array<{ table: string; rowId: string; previousState: object }> = [];

  for (const change of data.changes) {
    // History is device-private; ignore any that an older client uploaded.
    if (change.table === 'history') continue;
    const result = applyPulledChange(workspaceId, change);
    if (result.conflict) {
      conflicts.push({
        table: change.table,
        rowId: change.rowId,
        previousState: result.conflict.previousState,
      });
    }
  }

  setWorkspaceRemoteRevision(workspaceId, data.currentRevision);

  // Record overwrites in local conflict log (also exists on server, but local
  // copy makes UI banner offline-resilient).
  if (conflicts.length > 0) {
    // We don't know overwrittenByName here without an extra fetch; fall back to "Teammate"
    for (const c of conflicts) {
      recordConflict({
        workspaceId,
        table: c.table as 'collection' | 'request' | 'environment',
        rowId: c.rowId,
        previousState: c.previousState,
        overwrittenByName: 'A teammate',
        overwrittenByUserId: '00000000-0000-0000-0000-000000000000',
        overwrittenAt: Date.now(),
      });
      emitConflict(workspaceId, c.table, c.rowId);
    }
    setState('conflict');
  } else {
    lastSyncedAt = Date.now();
    settleState('synced');
  }

  emitDataChanged(workspaceId);
}

// ─────────────────────────────────────────────────────────
// SSE streams — one per workspace
// ─────────────────────────────────────────────────────────

function openStreams() {
  const wss = listWorkspaces().filter((w) => !w.localOnly);
  for (const ws of wss) {
    if (sseControllers.has(ws.id)) continue;
    openStream(ws.id);
  }
}

function openStream(workspaceId: string) {
  const token = currentSessionToken();
  if (!token) return;
  if (breakerTripped) return;

  const controller = new AbortController();
  sseControllers.set(workspaceId, controller);

  void (async () => {
    try {
      // EventSource doesn't ship in Node natively; we use fetch + manual chunk parsing.
      // This is robust enough for SSE's simple format.
      const res = await fetch(
        `${getApiBase()}/api/sync/stream?workspaceId=${workspaceId}&token=${token}`,
        {
          signal: controller.signal,
          headers: { Accept: 'text/event-stream' },
        },
      );
      if (!res.ok || !res.body) {
        // Will retry via reconnect
        scheduleSseReconnect(workspaceId);
        return;
      }
      // Connected — clear any backoff and reset the offline breaker
      // (we know the backend is alive now).
      resetSseBackoff(workspaceId);
      recordReachable();
      const reader = res.body.getReader();
      const decoder = new TextDecoder();
      let buffer = '';

      while (!controller.signal.aborted) {
        const { done, value } = await reader.read();
        if (done) break;
        buffer += decoder.decode(value, { stream: true });
        const events = buffer.split('\n\n');
        buffer = events.pop() ?? '';
        for (const evt of events) {
          handleSseEvent(workspaceId, evt);
        }
      }
    } catch (err) {
      if ((err as Error)?.name === 'AbortError') return;
      // The backend can be unreachable for a few normal reasons:
      //   - backend isn't running yet (ECONNREFUSED) — common in dev
      //   - DNS not resolved yet on cold start (ENOTFOUND)
      //   - idle SSE got socket-pruned (UND_ERR_SOCKET)
      // Log them quietly (one short line) and back off; reserve the noisy
      // stack-trace path for anything genuinely unexpected.
      if (isBackendUnreachable(err)) {
        const code = (err as { cause?: { code?: string } })?.cause?.code ?? 'ECONNREFUSED';
        console.log(`[sync] backend unreachable (${code}), will retry`);
        recordUnreachable();
      } else {
        const code = (err as { cause?: { code?: string } })?.cause?.code;
        if (code === 'UND_ERR_SOCKET') {
          console.log('[sync] SSE disconnected, will reconnect');
        } else {
          console.warn('[sync] SSE error:', (err as Error).message ?? err);
        }
      }
    } finally {
      sseControllers.delete(workspaceId);
      if (!controller.signal.aborted && !breakerTripped) {
        scheduleSseReconnect(workspaceId);
      }
    }
  })();
}

// Per-workspace reconnect attempt counter. Resets on successful read in
// the loop above by way of openStream() being called fresh each time —
// but we want the counter to drop back to zero once a real connection
// holds, so we clear it from inside the read loop when the first byte
// arrives. For now, simple capped exponential backoff is enough to stop
// the every-5s spam when the backend is offline.
const sseBackoff = new Map<string, number>();
const MAX_SSE_BACKOFF_MS = 60_000;

function scheduleSseReconnect(workspaceId: string) {
  const prev = sseBackoff.get(workspaceId) ?? 0;
  const next = Math.min(prev === 0 ? 5_000 : prev * 2, MAX_SSE_BACKOFF_MS);
  sseBackoff.set(workspaceId, next);
  setTimeout(() => {
    if (currentSessionToken()) openStream(workspaceId);
  }, next);
}

/** Called from inside the SSE read loop on the first chunk so a healthy
 *  connection resets the backoff. */
function resetSseBackoff(workspaceId: string) {
  sseBackoff.delete(workspaceId);
}

/** True when the error looks like "backend isn't running / reachable" —
 *  used to demote noisy stack traces to a single info line. We deliberately
 *  don't include UND_ERR_SOCKET here since that one's already handled. */
function isBackendUnreachable(err: unknown): boolean {
  const code = (err as { cause?: { code?: string }; code?: string })?.cause?.code
    ?? (err as { code?: string })?.code;
  return code === 'ECONNREFUSED' || code === 'ENOTFOUND' || code === 'ECONNRESET';
}

function handleSseEvent(workspaceId: string, rawEvent: string) {
  const lines = rawEvent.split('\n').filter((l) => l.length > 0);
  let data = '';
  for (const line of lines) {
    if (line.startsWith('data:')) data += line.slice(5).trim();
  }
  if (!data) return;
  try {
    const parsed = JSON.parse(data);
    if (parsed.type === 'change') {
      // Server says "new changes available" — pull soon.
      requestPull(workspaceId);
    }
    // heartbeat: do nothing, keep connection alive
  } catch {
    /* ignore malformed */
  }
}

/**
 * Coalesced pull for SSE `change` events: while a pull is queued (not yet
 * started) for the workspace, further events are dropped, since that pull
 * will see their revisions too. A chunked 5,000-row push broadcasts ~25
 * events; teammates run 1-2 pulls instead of 25.
 */
function requestPull(workspaceId: string) {
  if (queuedPulls.has(workspaceId)) return;
  queuedPulls.add(workspaceId);
  withWorkspaceLock(workspaceId, () => {
    // Started: events from now on may carry revisions this pull misses.
    queuedPulls.delete(workspaceId);
    return pullWorkspaceLocked(workspaceId);
  }).catch((err) => {
    if (isBackendUnreachable(err)) recordUnreachable();
    else console.warn(`[sync] pull after change event failed for ${workspaceId}:`, (err as Error).message);
  });
}

// ─────────────────────────────────────────────────────────
// State + event emission
// ─────────────────────────────────────────────────────────

function setState(next: SyncState) {
  if (next === 'synced') {
    // A success elsewhere must not hide a workspace that cannot push.
    const pending = outstandingPushError();
    if (pending) {
      next = 'error';
      lastError = pending;
    }
  }
  if (next === currentState) return;
  currentState = next;
  if (next !== 'error') lastError = undefined;
  emitStateChanged();
}

function getPendingChangesCount(): number {
  return listWorkspaces()
    .filter((w) => !w.localOnly && w.role !== 'VIEWER')
    .reduce((sum, w) => {
      if (!w.dirty) return sum;
      const d = listDirtyRows(w.id);
      return sum + d.collections.length + d.requests.length + d.environments.length;
    }, 0);
}

function emitStateChanged() {
  broadcast({
    type: 'sync:stateChanged',
    state: currentState,
    pendingChanges: getPendingChangesCount(),
  });
}

function emitDataChanged(workspaceId: string) {
  broadcast({ type: 'data:changed', workspaceId, table: 'request' });
  broadcast({ type: 'data:changed', workspaceId, table: 'collection' });
  broadcast({ type: 'data:changed', workspaceId, table: 'environment' });
}

function emitConflict(workspaceId: string, table: string, rowId: string) {
  broadcast({
    type: 'sync:conflictDetected',
    workspaceId,
    rowId,
    table,
    overwrittenByName: 'A teammate',
  });
}

function broadcast(event: object) {
  // Teammates' renames/deletes reach the desktop widget too.
  if ((event as { type?: string }).type === 'data:changed') scheduleSnapshot();
  for (const win of BrowserWindow.getAllWindows()) {
    win.webContents.send('volt:event', event);
  }
}

export function getSyncStatus() {
  return {
    state: currentState,
    lastSyncedAt: lastSyncedAt ? new Date(lastSyncedAt).toISOString() : null,
    pendingChanges: getPendingChangesCount(),
    errorMessage: lastError,
    // F1-02 (desktop-only fields; the renderer reads them via a local type).
    viewOnlyPending: getViewOnlyPending(),
  };
}

export async function forceSync(workspaceId?: string) {
  if (!currentSessionToken()) throw new Error('Not logged in.');
  // User-driven retry — clear the breaker, reschedule the periodic timers
  // if the backend stays reachable, and kick the SSE streams back up.
  const wasTripped = breakerTripped;
  resetCircuitBreaker();
  // Explicit retry: forget backoff and parking.
  if (workspaceId) pushRetry.delete(workspaceId);
  else pushRetry.clear();
  if (wasTripped && currentSessionToken()) {
    schedulePush();
    schedulePull();
    openStreams();
  }
  if (workspaceId) {
    const ws = listWorkspaces().find((w) => w.id === workspaceId);
    if (ws && !ws.localOnly) {
      await pushWorkspace(workspaceId, ws.remoteRevision);
      await pullWorkspace(workspaceId);
      recordReachable();
    }
  } else {
    await runPushOnce();
    await runPullOnce();
  }
}

/**
 * F1-04: what a variable list may carry to the server. Secret values are
 * blanked and `localValue` is dropped, also for rows still holding a value
 * written before the local table existed.
 */
function sharedVariables(json: string): unknown[] {
  const vars = safeParse<unknown>(json, []);
  return Array.isArray(vars) ? toSharedVariables(vars as VariableRow[]) : [];
}

function safeParse<T>(s: string | null, fallback: T): T {
  if (s == null) return fallback;
  try {
    return JSON.parse(s) as T;
  } catch {
    return fallback;
  }
}

/** Test hooks; not used by the app. */
export const __syncTest = {
  pushWorkspace,
  runPushOnce,
  handleSseEvent,
  pushRetry,
  queuedPulls,
  viewerRejected,
  refreshRemoteWorkspaces,
  status: () => ({ state: currentState, lastError }),
};
