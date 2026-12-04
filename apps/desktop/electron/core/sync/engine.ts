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
  MOCKS_MIN_SERVER,
  FOLDER_ACL_MIN_SERVER,
  FOLDER_READ_ONLY_LIMIT,
  SYNC_PULL_INTERVAL_MS,
  SYNC_PUSH_DEBOUNCE_MS,
  type SyncChange,
  type SyncPullOutput,
  type SyncPushOutput,
  type SyncTable,
  type WorkspaceAccount,
} from '@volt/shared';

import {
  applyMocksBackfill,
  applyEditorsBackfillFor,
  applyFolderRefusals,
  applyPulledChange,
  clearDirtyFlags,
  createWorkspace,
  deleteWorkspaceLocal,
  discardLocalChanges,
  getCollection,
  getRequest,
  getState,
  listDirtyRows,
  listWorkspaces,
  countDeviceOnlyRows,
  parkRefusedRow,
  ackRefusedMocksFor,
  applyPushRefusals,
  listPlanRefusals,
  readAccountFor,
  refusedMocksCapsFor,
  setWorkspacePlanReadOnly,
  unparkRefusedRequests,
  countUnpushedRows,
  writeAccountFor,
  readMocksPending,
  recordConflict,
  seedMocksPending,
  setState as setAppState,
  setWorkspaceRemoteRevision,
  setWorkspaceRole,
  updateWorkspaceFromRemote,
  type PulledMerge,
  workspaceHasUnpushed,
} from '../db/queries';
import { normalizeRole } from '../db/readonly';
import { groupHashes, type RequestFieldGroup } from '../db/request-merge';
import { toSharedVariables, type VariableRow } from '../db/variable-local';
import { EDITORS_BACKFILL_ENTRY } from '../db/folder-acl';
import { MOCKS_BACKFILL_ENTRY, pushableMocks, type MocksPending } from '../db/mocks-sync';
import { SYNC_REGISTRY, pullTables, type LocalSyncDescriptor, type LocalSyncRow } from './registry';
import { mocksFitRefusedCap } from './plan';
import { authedFetch, currentSessionToken, currentUser, getApiBase } from '../auth/manager';
import { scheduleSnapshot } from '../widget/bridge';
import { collabHub, resetCollab } from '../collab/runtime';
import { replaceShareFlags, resetShareFlags } from '../share/flags';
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

// F3-00: sync protocol version of the backend, from the last pull (absent =
// 1). Registry tables are pushed only once it reaches their `minServer`, so a
// new desktop against an old backend behaves like F2. Persisted in app_state
// (SERVER_VERSION_KEY): after a start or stopSync the first push (5 s tick)
// runs before the first pull (30 s tick or SSE), and must not treat a v3
// backend as v1 (R1). null = not read yet.
let knownServerVersion: number | null = null;
const SERVER_VERSION_KEY = 'sync.serverVersion';

function serverVersionNow(): number {
  if (knownServerVersion === null) {
    const v = Number(getState(SERVER_VERSION_KEY));
    knownServerVersion = Number.isInteger(v) && v >= 1 ? v : 1;
  }
  return knownServerVersion;
}

/** A pull in this session reported the version (the stored one may be from a rolled-back or other server). */
let versionConfirmed = false;

function rememberServerVersion(v: number) {
  const dropped = v < serverVersionNow();
  if (v !== serverVersionNow() || getState(SERVER_VERSION_KEY) === null) setAppState(SERVER_VERSION_KEY, String(v));
  knownServerVersion = v;
  versionConfirmed = true;
  // Rolled back (or another server): a push it refused for the new tables
  // parked the workspace. Those rows are now held back, so the legacy rows
  // go out on the next tick without waiting for a new edit (round 3, #1).
  if (dropped) {
    for (const [id, st] of pushRetry) if (st.parked && !st.viewerBlocked) pushRetry.delete(id);
    if (!outstandingPushError()) lastError = undefined;
  }
}

/**
 * The stored version allows rows an older server would refuse, and no pull
 * in this session has confirmed it yet: the push first pulls once (at most
 * once per session, only when such rows are waiting).
 */
function needsVersionCheck(workspaceId: string): boolean {
  if (versionConfirmed || serverVersionNow() < MOCKS_MIN_SERVER) return false;
  const d: DirtyRows = listDirtyRows(workspaceId);
  return (d.docs ?? []).length > 0 || (d.collections.length > 0 && backfillDone(workspaceId).includes(MOCKS_BACKFILL_ENTRY));
}

/** No pull has ever reported a version on this device (first start of this build). */
const serverVersionUnknown = () => getState(SERVER_VERSION_KEY) === null;

type DirtyRows = ReturnType<typeof listDirtyRows> & {
  docs?: Array<{ desc: LocalSyncDescriptor; row: LocalSyncRow }>;
};

/** Unpushed rows of a workspace; `pushableOnly` skips registry rows the server can't take yet. */
function dirtyCount(d: DirtyRows, pushableOnly = false): number {
  const docs = (d.docs ?? []).filter((x) => !pushableOnly || serverVersionNow() >= x.desc.minServer).length;
  return d.collections.length + d.requests.length + d.environments.length + docs;
}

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
  // First start of this build: one pull now teaches the server version, so
  // registry rows (e.g. boards just handed over from localStorage) are counted
  // and pushed on the next push tick, not after the first 30 s pull. Once per
  // device (the version is then in app_state).
  if (serverVersionUnknown()) {
    const first = listWorkspaces().find((w) => !w.localOnly);
    if (first) {
      void pullWorkspace(first.id)
        .then(() => {
          if (getPendingChangesCount() > 0) notifyDirty();
        })
        .catch(() => undefined);
    }
  }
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
  /** F8-04: 'plan' = read-only because the billing account lapsed. */
  readOnly?: string;
  /** F5: comments, presence and notifications are on (Business team workspace). Absent from an old backend. */
  collab?: boolean;
  /** F6: what the plan allows for sharing. Absent from an old backend. */
  share?: { publish?: boolean; folderAcl?: boolean; forks?: boolean };
}

/** Workspaces we push to / count as pending: not local-only, not read-only. */
function canPush(w: { localOnly: boolean; role: string; planReadOnly?: boolean }): boolean {
  return !w.localOnly && w.role !== 'VIEWER' && !w.planReadOnly;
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
  const body = (await res.json()) as {
    personal: RemoteWorkspace[];
    team: RemoteWorkspace[];
    account?: WorkspaceAccount;
  };
  const remote = [...(body.personal ?? []), ...(body.team ?? [])];
  // F8-04: the account plan (absent from an older server: no plan UI).
  const accountChanged = writeAccountFor(user.id, body.account ?? null);
  let planLifted = false;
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
      if (rw.readOnly === 'plan') setWorkspacePlanReadOnly(rw.id, true);
      out.added.push(rw.id);
      continue;
    }
    // F8-04: plan read-only is applied like a role change (no extra request).
    const planRO = rw.readOnly === 'plan';
    const planChanged = !!lw.planReadOnly !== planRO;
    if (planChanged) {
      setWorkspacePlanReadOnly(rw.id, planRO);
      if (!planRO) {
        // Renewed: lift the parking so pending rows push (no toast).
        planRejected.delete(rw.id);
        if (pushRetry.get(rw.id)?.viewerBlocked) pushRetry.delete(rw.id);
        planLifted = true;
      }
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
    } else if (roleChanged || planChanged) {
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
    // R4: device-only boards and mock lists are in no dirty count but exist nowhere else.
    const hasUnpushed = dirtyCount(listDirtyRows(id)) > 0 || countDeviceOnlyRows(id) > 0;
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
  // F5: which workspaces have collaboration (a map set; the first call also
  // starts the one unread-count fetch).
  collabHub.setFlags(
    remote.filter((w) => w.collab === true).map((w) => w.id),
    remoteIds,
    remote.filter((w) => w.ownerTeamId && w.collab === false).map((w) => w.id),
  );
  // F6: sharing flags (publish docs, folder permissions), broadcast only on change.
  const shareChanged = replaceShareFlags(remote);
  if (shareChanged) broadcast({ type: 'share:flags', flags: shareChanged });

  if (out.added.length || out.removed.length || out.renamed.length) {
    broadcast({ type: 'data:changed', table: 'workspace' });
  }
  if (accountChanged || planLifted) emitStateChanged();
  if (planLifted) notifyDirty();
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
  resetCollab(); // F5: presence, unread and collaboration requests stop with the session
  if (resetShareFlags()) broadcast({ type: 'share:flags', flags: {} }); // F6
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
  planRejected.clear();
  accountRefreshAgain = false;
  knownServerVersion = null; // re-read from app_state
  versionConfirmed = false;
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
  // F8-04: nor plan read-only ones (403 PLAN_READ_ONLY).
  const workspacesToSync = all.filter((w) => canPush(w) && w.dirty);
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
  const code = (err as { serverCode?: string }).serverCode;
  if (code === VIEWER_READ_ONLY_CODE || code === PLAN_READ_ONLY_CODE) {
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
 * `sentMocks` collects the collections whose change carried `mocks` (F3-03).
 */
function* dirtyChanges(
  workspaceId: string,
  sent: Map<string, number>,
  sentMocks: Set<string> = new Set(),
  requestDeletes: Set<string> = new Set(),
  sentGroups: Map<string, Record<RequestFieldGroup, string>> = new Map(),
): Generator<SerializedChange> {
  const dirty: DirtyRows = listDirtyRows(workspaceId);
  // F3-03: mocks go only to a backend that stores them, and only after this
  // workspace's one-off merge with the server's mocks ran (otherwise a push
  // could overwrite a teammate's mocks this device never pulled).
  // Both persisted: the merge's `mocks` entry and the last seen version (a
  // rollback to an older backend turns mocks off again).
  const mocksOn = backfillDone(workspaceId).includes(MOCKS_BACKFILL_ENTRY) && serverVersionNow() >= MOCKS_MIN_SERVER;
  // F8-03: lists the server refused for the plan stay here while longer than its cap.
  const refusedCaps = mocksOn && dirty.collections.length > 0 ? refusedMocksCapsFor(workspaceId) : {};
  for (const c of sortParentsFirst(dirty.collections)) {
    sent.set(`collection:${c.id}`, c.updatedAt);
    // Over the caps (legacy data): pushed without `mocks`, they stay on this device.
    const list = mocksOn && !c.deletedAt ? pushableMocks(c.mocks) : null;
    const mocks = list && mocksFitRefusedCap(list, refusedCaps[c.id]) ? list : null;
    if (mocks) sentMocks.add(c.id);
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
              ...(mocks ? { mocks } : {}),
            },
          },
      c.name,
    );
  }
  for (const r of dirty.requests) {
    sent.set(`request:${r.id}`, r.updatedAt);
    if (r.deletedAt) requestDeletes.add(r.id);
    // F4-review DM1: hashes of the sent values, for the ack's dirty_fields
    // rebase. Only rows with a group list (NULL = whole row needs none).
    else if (r.dirtyFields != null) sentGroups.set(r.id, groupHashes(r));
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
  // F3-00: registry tables, only once the server speaks their version.
  for (const { desc, row } of dirty.docs ?? []) {
    if (serverVersionNow() < desc.minServer) continue;
    sent.set(`${desc.table}:${row.id}`, row.updated_at);
    yield serializeChange<SyncChange>(
      row.deleted_at
        ? { op: 'delete', table: desc.table, rowId: row.id }
        : { op: 'upsert', table: desc.table, rowId: row.id, data: desc.toWire(row) },
      desc.label(row),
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
  if (needsVersionCheck(workspaceId)) {
    const stored = serverVersionNow();
    await pullWorkspaceLocked(workspaceId);
    // The server's version dropped: nothing is sent this pass; the next tick
    // sends what this server takes (the legacy rows).
    if (serverVersionNow() < stored) return;
  }
  let conflicts = 0;
  let pushedAny = false;
  let parkedAny = false;
  let moreAfterRoom = false;
  let retriedAfterRoom = false;
  const oversize: OversizeChange[] = [];
  try {
    for (;;) {
      // Always read the CURRENT base revision under the lock; a pull that ran
      // just before us may have advanced it.
      const wsRow = listWorkspaces().find((w) => w.id === workspaceId);
      if (!wsRow || !canPush(wsRow)) return;
      let baseRevision = wsRow.remoteRevision;
      oversize.length = 0;
      let outcome: 'done' | 'conflict' | 'parked' = 'done';
      // Rebuilt on every pass (incl. after a 409) from a fresh dirty snapshot.
      const sent = new Map<string, number>();
      const sentMocks = new Set<string>();
      const requestDeletes = new Set<string>();
      const sentGroups = new Map<string, Record<RequestFieldGroup, string>>();

      for (const chunk of packChunks(dirtyChanges(workspaceId, sent, sentMocks, requestDeletes, sentGroups), (o) => oversize.push(o))) {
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
          // F3: the server refused one row for a per-workspace cap (e.g. the
          // 201st chain board). Keep that row on this device and resend the
          // rest from a fresh dirty snapshot; anything else still surfaces.
          if (res.status === 400 && err.serverCode === ROW_LIMIT_CODE && err.table && err.rowId) {
            if (parkRefusedRow(workspaceId, err.table, err.rowId)) {
              parkedAny = true;
              outcome = 'parked';
              break;
            }
          }
          // F1-02: our stored role is stale. One workspace-list refresh stores
          // the new role; the error itself parks the workspace (no loop).
          if (res.status === 403 && err.serverCode === VIEWER_READ_ONLY_CODE) onViewerRejected(workspaceId);
          // F8-04: the plan lapsed. One refresh stores `readOnly`; the error
          // parks the workspace like a viewer's (rows stay dirty, no loop).
          if (res.status === 403 && err.serverCode === PLAN_READ_ONLY_CODE) onPlanReadOnly(workspaceId);
          // F2: removed from the team (or team deleted) by someone else. The
          // server answers 404/403 WORKSPACE_NOT_FOUND; one refresh drops the
          // workspace or turns it into an offline copy (same as the leave path).
          if ((res.status === 404 || res.status === 403) && err.serverCode === 'WORKSPACE_NOT_FOUND') {
            onAccessLost(workspaceId);
          }
          throw err;
        }
        const result = (await res.json()) as SyncPushOutput;
        // F8-03: rows refused for a plan limit stay on this device (parked
        // before the ack, so the workspace dirty flag is recounted after).
        // A refused collection was applied without its mocks.
        const allRefused = result.refused ?? [];
        // F6-02: a read-only folder is not a plan limit: the row is replaced by
        // the server's copy and our edit is kept as a conflict.
        const folderRefused = allRefused.filter((r) => r.limit === FOLDER_READ_ONLY_LIMIT);
        const refused = allRefused.filter((r) => r.limit !== FOLDER_READ_ONLY_LIMIT);
        const mocksRefused = new Set(refused.filter((r) => r.table === 'collection').map((r) => r.rowId));
        if (refused.length > 0) {
          applyPushRefusals(workspaceId, refused);
          parkedAny = true;
        }
        if (folderRefused.length > 0) {
          const lost = applyFolderRefusals(workspaceId, folderRefused);
          if (lost.length > 0) {
            recordPulledConflicts(
              workspaceId,
              lost.map((c) => ({ ...c, byName: FOLDER_REFUSAL_BY })),
            );
          }
          parkedAny = true;
        }
        const mocksAcked = (a: { table: string; rowId: string }) =>
          a.table === 'collection' && sentMocks.has(a.rowId) && !mocksRefused.has(a.rowId);
        const me = currentUser();
        clearDirtyFlags(
          workspaceId,
          result.applied.map((a) => ({
            ...a,
            updatedAt: sent.get(`${a.table}:${a.rowId}`),
            ...(mocksAcked(a) ? { mocks: true } : {}),
            ...(a.table === 'request' && sentGroups.has(a.rowId) ? { groups: sentGroups.get(a.rowId) } : {}),
          })),
          me ? { id: me.id, name: me.name ?? null } : null,
        );
        ackRefusedMocksFor(workspaceId, result.applied.filter(mocksAcked).map((a) => a.rowId));
        // Request deletes made room: as many requests kept on this device go
        // out again (oldest first), never all of them (review 2nd pass #6).
        const freed = result.applied.filter((a) => a.table === 'request' && requestDeletes.has(a.rowId)).length;
        if (freed > 0 && unparkRefusedRequests(workspaceId, freed) > 0) {
          moreAfterRoom = true;
        }
        for (const c of chunk) {
          sent.delete(`${c.table}:${c.rowId}`);
          if (c.table === 'request') sentGroups.delete(c.rowId);
        }
        setWorkspaceRemoteRevision(workspaceId, result.newRevision);
        baseRevision = result.newRevision;
        pushedAny = true;
      }

      // Requests unparked after a delete: one more pass sends them now.
      if (outcome === 'done' && moreAfterRoom && !retriedAfterRoom) {
        retriedAfterRoom = true;
        moreAfterRoom = false;
        continue;
      }
      if (outcome === 'done') break;
      // Each park clears one dirty row, so this ends.
      if (outcome === 'parked') continue;
      // Stale baseRevision: someone pushed first. Pull what we missed (from OUR
      // revision, never jump ahead or we'd skip their rows), then rebuild the
      // still-dirty list and continue.
      conflicts += 1;
      await pullWorkspaceLocked(workspaceId);
      if (conflicts >= MAX_CONFLICTS_PER_RUN) return; // busy teammate; the next tick retries
    }
  } finally {
    if (pushedAny) lastSyncedAt = Date.now();
    // Once per run, not per chunk. A parked row shows "stays on this device".
    if (pushedAny || parkedAny) emitDataChanged(workspaceId);
  }

  const [firstOversize] = oversize;
  if (firstOversize) {
    const more = oversize.length > 1 ? ` (+${oversize.length - 1} more)` : '';
    // Permanent: the row stays dirty, the workspace is parked until a new edit.
    throw new PushHttpError(413, null, formatOversize(firstOversize) + more);
  }
  settleState('synced');
}

/** Banner wording for an edit replaced by a read-only folder ("overwritten by a read-only folder"). */
const FOLDER_REFUSAL_BY = 'a read-only folder';

/** Server code of a push refused for a per-workspace cap; `table`/`rowId` name the row. */
const ROW_LIMIT_CODE = 'SYNC_ROW_LIMIT';

async function pushHttpError(
  res: Response,
): Promise<PushHttpError & { serverCode?: string; table?: string; rowId?: string }> {
  let detail = '';
  let serverCode: string | undefined;
  let table: string | undefined;
  let rowId: string | undefined;
  try {
    const body = (await res.json()) as { error?: { code?: string; message?: string }; table?: unknown; rowId?: unknown };
    detail = body?.error?.message ?? body?.error?.code ?? '';
    serverCode = body?.error?.code;
    if (typeof body?.table === 'string') table = body.table;
    if (typeof body?.rowId === 'string') rowId = body.rowId;
  } catch {
    /* not JSON */
  }
  const err = new PushHttpError(
    res.status,
    parseRetryAfter(res.headers.get('retry-after')),
    `Push failed: ${res.status}${detail ? ` (${detail})` : ''}`,
  );
  return Object.assign(err, { serverCode, table, rowId });
}

// ─────────────────────────────────────────────────────────
// F1-02: viewer workspaces (docs/decisions/F1.md)
// ─────────────────────────────────────────────────────────

const VIEWER_READ_ONLY_CODE = 'TEAM_VIEWER_READ_ONLY';
const PLAN_READ_ONLY_CODE = 'PLAN_READ_ONLY';
// F8-04: workspaces whose push got PLAN_READ_ONLY: one refresh each until the
// plan is renewed (list) or stopSync. Bounded by the workspace count.
const planRejected = new Set<string>();

function onPlanReadOnly(workspaceId: string) {
  if (planRejected.has(workspaceId)) return;
  planRejected.add(workspaceId);
  void refreshRemoteWorkspaces()
    .then(() => {
      const ws = listWorkspaces().find((w) => w.id === workspaceId);
      if (ws?.planReadOnly) {
        pushRetry.delete(workspaceId);
        if (currentState === 'error' && !outstandingPushError()) settleState('synced');
        else emitStateChanged();
      }
    })
    .catch((err) => console.warn('[sync] workspace refresh after PLAN_READ_ONLY failed:', (err as Error).message));
}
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
  return new Set(listWorkspaces().filter((w) => w.role === 'VIEWER' || w.planReadOnly).map((w) => w.id));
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

/** Unpushed rows in viewer workspaces: shown as "N local changes can't sync (view only)".
 *  `plan` (F8-04): the same for plan read-only workspaces ("(plan limit)"). */
function getViewOnlyPending(plan = false): { count: number; workspaceIds: string[] } {
  let count = 0;
  const workspaceIds: string[] = [];
  for (const w of listWorkspaces()) {
    if (w.localOnly || !w.dirty) continue;
    if (plan ? w.role === 'VIEWER' || !w.planReadOnly : w.role !== 'VIEWER') continue;
    // COUNT queries only: runs on every sync:status read (review 2nd pass #7).
    const n = countUnpushedRows(w.id);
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

  // F3-00: always name the tables; an old backend ignores the parameter.
  const res = await authedFetch(
    `/api/sync/pull?workspaceId=${workspaceId}&since=${since}&tables=${pullTables().join(',')}`,
  );
  if (!res.ok) {
    if (res.status === 401) {
      // Session expired — stop syncing
      stopSync();
      return;
    }
    throw new Error(`Pull failed: ${res.status}`);
  }
  const data = (await res.json()) as SyncPullOutput;
  rememberServerVersion(typeof data.syncVersion === 'number' ? data.syncVersion : 1);
  // F3-03: before this workspace's first changes with mocks are applied, note
  // which collections hold local mocks, so pulls union instead of overwrite.
  if (serverVersionNow() >= MOCKS_MIN_SERVER && !backfillDone(workspaceId).includes(MOCKS_BACKFILL_ENTRY)) {
    seedMocksPending(workspaceId);
  }
  const hasNew = data.changes.length > 0 || data.currentRevision !== since;
  const merges: PulledMerge[] = [];
  const conflicts = hasNew ? applyChanges(workspaceId, data.changes, merges) : [];
  if (hasNew) setWorkspaceRemoteRevision(workspaceId, data.currentRevision);
  // R2: the overwrites just applied are recorded (and the UI told) before the
  // backfill, which may throw "unreachable": otherwise they would be lost.
  if (conflicts.length > 0) recordPulledConflicts(workspaceId, conflicts);
  // F4-04: one "Merged" notice per pull batch (merges that took a teammate's value).
  emitMerged(workspaceId, merges);
  // After the regular changes, so its (newer) rows are applied last. A full
  // pull (since=0, e.g. a workspace just joined) already carried every table
  // the backfill would fetch again (R5).
  let backfilled: Awaited<ReturnType<typeof backfillLocked>>;
  try {
    backfilled = await backfillLocked(workspaceId, since === '0' ? data : undefined);
  } catch (err) {
    // Rows were applied (round 3, #3): the UI still has to reload them.
    if (hasNew && conflicts.length === 0) emitDataChanged(workspaceId);
    throw err;
  }
  if (backfilled && backfilled.conflicts.length > 0) recordPulledConflicts(workspaceId, backfilled.conflicts);
  if (!hasNew && !backfilled) {
    settleState(currentState === 'conflict' ? 'conflict' : 'synced');
    return; // nothing new
  }
  if (conflicts.length === 0 && !backfilled?.conflicts.length) {
    lastSyncedAt = Date.now();
    settleState('synced');
  }
  emitDataChanged(workspaceId);
}

/** Local copy of the overwrites (the server logs them too; the banner works offline). */
function recordPulledConflicts(workspaceId: string, conflicts: PulledConflict[]) {
  // We don't know overwrittenByName here without an extra fetch; fall back to "Teammate"
  for (const c of conflicts) {
    recordConflict({
      workspaceId,
      table: c.table,
      rowId: c.rowId,
      previousState: c.previousState,
      overwrittenByName: c.byName ?? 'A teammate',
      overwrittenByUserId: c.byUserId ?? '00000000-0000-0000-0000-000000000000',
      overwrittenAt: Date.now(),
    });
    emitConflict(workspaceId, c.table, c.rowId, c.byName ?? 'A teammate');
  }
  setState('conflict');
  emitDataChanged(workspaceId);
}

type PulledConflict = {
  table: Exclude<SyncTable, 'history'>;
  rowId: string;
  previousState: object;
  /** F4-04: the teammate whose value a merge overwrote (from the pulled row). */
  byName?: string | null;
  byUserId?: string | null;
};

function applyChanges(
  workspaceId: string,
  changes: SyncPullOutput['changes'],
  merges: PulledMerge[] = [],
): PulledConflict[] {
  const conflicts: PulledConflict[] = [];
  // F3-03: the pending mocks merge, read once per pull (viewers never merge).
  let mocksPending: MocksPending | null = null;
  if (serverVersionNow() >= MOCKS_MIN_SERVER && changes.some((c) => c.table === 'collection')) {
    const ws = listWorkspaces().find((w) => w.id === workspaceId);
    if (ws && ws.role !== 'VIEWER') {
      const p = readMocksPending();
      if (Object.keys(p).length > 0) mocksPending = p;
    }
  }
  for (const change of changes) {
    // History is device-private; ignore any that an older client uploaded.
    if (change.table === 'history') continue;
    const result = applyPulledChange(workspaceId, change, mocksPending);
    if (result.merge) merges.push(result.merge);
    if (result.conflict) {
      conflicts.push({
        table: change.table,
        rowId: change.rowId,
        previousState: result.conflict.previousState,
        ...(result.merge ? { byName: result.merge.byName, byUserId: result.merge.byUserId } : {}),
      });
    }
  }
  return conflicts;
}

const BACKFILL_KEY = 'sync.backfill.';

/** Entries of `sync.backfill.<wsId>` (registry tables, `mocks`) that are done. */
function backfillDone(workspaceId: string): string[] {
  try {
    const parsed = JSON.parse(getState(BACKFILL_KEY + workspaceId) ?? '[]') as unknown;
    return Array.isArray(parsed) ? parsed.filter((t): t is string => typeof t === 'string') : [];
  } catch {
    return [];
  }
}

/**
 * F3-00 backfill: the first time this desktop sees a server version that
 * syncs a registry table, pull that table once from revision 0 (rows written
 * before the upgrade, or while an older build skipped them). Runs under the
 * caller's workspace lock and does not move remote_revision. The app_state
 * key `sync.backfill.<wsId>` lists the tables that are done. Returns null when
 * there was nothing to do; a failure leaves the tables for the next pull.
 *
 * F3-03 rides on the same request: the first time, `collection` is added and
 * only the pulled `mocks` are applied (applyMocksBackfill: union with the
 * pending local mocks, the server's list elsewhere). Entry `mocks` marks it done.
 */
async function backfillLocked(
  workspaceId: string,
  fullPull?: SyncPullOutput,
): Promise<{ conflicts: PulledConflict[] } | null> {
  const done = backfillDone(workspaceId);
  const todo: string[] = SYNC_REGISTRY.filter((d) => serverVersionNow() >= d.minServer && !done.includes(d.table)).map(
    (d) => d.table,
  );
  const mocksTodo = serverVersionNow() >= MOCKS_MIN_SERVER && !done.includes(MOCKS_BACKFILL_ENTRY);
  // F6-02: rows pulled before this build never carried `editors`.
  const editorsTodo = serverVersionNow() >= FOLDER_ACL_MIN_SERVER && !done.includes(EDITORS_BACKFILL_ENTRY);
  if (todo.length === 0 && !mocksTodo && !editorsTodo) return null;
  const tables = mocksTodo || editorsTodo ? [...todo, 'collection'] : todo;
  try {
    let data: SyncPullOutput;
    let conflicts: PulledConflict[];
    if (fullPull) {
      // R5: the since=0 pull just applied every row of these tables; only the
      // mocks step (pending rows the server lacks -> dirty) is left.
      data = fullPull;
      conflicts = [];
    } else {
      const res = await authedFetch(`/api/sync/pull?workspaceId=${workspaceId}&since=0&tables=${tables.join(',')}`);
      if (!res.ok) throw new Error(`Backfill pull failed: ${res.status}`);
      data = (await res.json()) as SyncPullOutput;
      conflicts = applyChanges(
        workspaceId,
        data.changes.filter((c) => c.table !== 'collection'),
      );
    }
    if (mocksTodo) {
      // A row with the user's own edits keeps its mocks (no conflict to record).
      applyMocksBackfill(
        workspaceId,
        data.changes.filter((c) => c.table === 'collection'),
      );
    }
    if (editorsTodo) {
      applyEditorsBackfillFor(
        workspaceId,
        data.changes.filter((c) => c.table === 'collection'),
      );
    }
    setAppState(
      BACKFILL_KEY + workspaceId,
      JSON.stringify([
        ...done,
        ...todo,
        ...(mocksTodo ? [MOCKS_BACKFILL_ENTRY] : []),
        ...(editorsTodo ? [EDITORS_BACKFILL_ENTRY] : []),
      ]),
    );
    return { conflicts };
  } catch (err) {
    if (isBackendUnreachable(err)) throw err;
    console.warn(`[sync] backfill failed for ${workspaceId} (retried on the next pull):`, (err as Error).message);
    return null;
  }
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
      collabHub.workspaceGone(workspaceId); // F5: its connection id and presence are stale now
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

const COLLAB_EVENTS = new Set(['comments', 'notify', 'presence', 'presence:snapshot', 'hello', 'gone']);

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
    } else if (parsed.type === 'account') {
      // F8-04: the plan state changed (payment, seats, membership).
      requestAccountRefresh();
    } else if (COLLAB_EVENTS.has(parsed.type)) {
      // F5: comments, notify, presence, hello, gone. State only, no timers.
      collabHub.handleEvent(workspaceId, parsed);
    }
    // heartbeat: do nothing, keep connection alive
  } catch {
    /* ignore malformed */
  }
}

/**
 * F8-04: one workspace-list refresh per burst of SSE `account` events (every
 * open stream of the account gets one). A request during a refresh runs one
 * more afterwards, so a change committed mid-refresh is not missed.
 */
let accountRefresh: Promise<unknown> | null = null;
let accountRefreshAgain = false;
function requestAccountRefresh() {
  if (accountRefresh) {
    accountRefreshAgain = true;
    return;
  }
  accountRefresh = refreshRemoteWorkspaces()
    .catch((err) => {
      if (isBackendUnreachable(err)) recordUnreachable();
      else console.warn('[sync] refresh after account event failed:', (err as Error).message);
    })
    .finally(() => {
      accountRefresh = null;
      if (accountRefreshAgain) {
        accountRefreshAgain = false;
        requestAccountRefresh();
      }
    });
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
    .filter((w) => canPush(w))
    .reduce((sum, w) => {
      if (!w.dirty) return sum;
      return sum + dirtyCount(listDirtyRows(w.id), true);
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
  // F3-00: one event per registry table (globals, chain_board, …).
  for (const d of SYNC_REGISTRY) broadcast({ type: 'data:changed', workspaceId, table: d.table });
}

function emitConflict(workspaceId: string, table: string, rowId: string, byName = 'A teammate') {
  broadcast({
    type: 'sync:conflictDetected',
    workspaceId,
    rowId,
    table,
    overwrittenByName: byName,
  });
}

/**
 * F4-04: one event per pull batch for the "Merged" toast: only merges that
 * actually took a teammate's value (an overlap-only merge shows the banner).
 * Desktop-only event type; carries names, never values.
 */
function emitMerged(workspaceId: string, merges: readonly PulledMerge[]) {
  const taken = merges.filter((m) => m.fromRemote.length > 0);
  if (taken.length === 0) return;
  const first = taken[0]!;
  broadcast({
    type: 'sync:merged',
    workspaceId,
    count: taken.length,
    requestId: first.rowId,
    requestName: first.name,
    byName: first.byName,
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
    // F8 (desktop-only): account plan, rows kept on this device by a plan
    // limit, and unpushed rows in plan read-only workspaces.
    plan: getPlanStatus(),
  };
}

function getPlanStatus() {
  const user = currentUser();
  if (!user || !currentSessionToken()) return null;
  return {
    account: readAccountFor(user.id),
    refused: listPlanRefusals(),
    pending: getViewOnlyPending(true),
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

// ─────────────────────────────────────────────────────────
// F4-03: restore a version from the server change history
// ─────────────────────────────────────────────────────────

export type RestoreErrorCode =
  | 'SIGNED_OUT'
  | 'OFFLINE'
  | 'VIEWER'
  | 'PLAN_READ_ONLY'
  | 'PLAN_LIMIT'
  | 'CONFLICT'
  | 'UNAVAILABLE'
  | 'UNSUPPORTED'
  | 'PENDING_EDITS'
  | 'ERROR';

export type RestoreResult = { ok: true } | { ok: false; code: RestoreErrorCode; message?: string };

/** Why a restore cannot start, checked before any request (null = it can). */
export function restoreBlockedBy(
  ws: { localOnly: boolean; role: string; planReadOnly?: boolean } | undefined,
  signedIn: boolean,
  offline: boolean,
): RestoreErrorCode | null {
  if (!signedIn) return 'SIGNED_OUT';
  if (!ws || ws.localOnly) return 'UNSUPPORTED';
  if (ws.role === 'VIEWER') return 'VIEWER';
  if (ws.planReadOnly) return 'PLAN_READ_ONLY';
  if (offline) return 'OFFLINE';
  return null;
}

/** Restore response -> result (402/403/409/422 have their own wording in the panel). */
export async function restoreResultFor(res: Response): Promise<RestoreResult> {
  if (res.ok) return { ok: true };
  let code: string | undefined;
  let message: string | undefined;
  try {
    const body = (await res.json()) as { error?: { code?: string; message?: string } } | null;
    code = body?.error?.code;
    message = body?.error?.message;
  } catch {
    /* not JSON */
  }
  if (res.status === 401) return { ok: false, code: 'SIGNED_OUT' };
  if (res.status === 402) return { ok: false, code: 'PLAN_LIMIT', message };
  if (res.status === 403) {
    if (code === PLAN_READ_ONLY_CODE) return { ok: false, code: 'PLAN_READ_ONLY' };
    if (code === VIEWER_READ_ONLY_CODE || code === 'FORBIDDEN' || code === 'INSUFFICIENT_ROLE') return { ok: false, code: 'VIEWER' };
    return { ok: false, code: 'VIEWER', message };
  }
  // HISTORY_STALE (row moved since this device saw it) and REVISION_CONFLICT
  // (a teammate's push raced the restore) read the same: refresh and retry.
  if (res.status === 409) return { ok: false, code: 'CONFLICT' };
  if (res.status === 422) return { ok: false, code: 'UNAVAILABLE', message };
  if (res.status === 404) {
    // Nest's plain 404 = a server without the route; HISTORY_NOT_FOUND = entry or row gone.
    if (!code || code === 'HTTP_404') return { ok: false, code: 'UNSUPPORTED' };
    if (code === 'HISTORY_NOT_FOUND') return { ok: false, code: 'UNAVAILABLE' };
  }
  return { ok: false, code: 'ERROR', message };
}

const RESTORE_TIMEOUT_MS = 60_000;

/**
 * "Restore this version": under the workspace lock, push this workspace's own
 * pending edits first (otherwise the restored row would be overwritten by our
 * dirty fields on the next push), then POST the restore, then pull so the
 * restored row lands locally. One request each; no retry loop, no timer.
 */
export async function restoreFromHistory(input: {
  workspaceId: string;
  table: 'request' | 'collection';
  rowId: string;
  asOf: string;
}): Promise<RestoreResult> {
  const ws = listWorkspaces().find((w) => w.id === input.workspaceId);
  const blocked = restoreBlockedBy(ws, !!currentSessionToken(), breakerTripped);
  if (blocked) return { ok: false, code: blocked };
  return withWorkspaceLock(input.workspaceId, async (): Promise<RestoreResult> => {
    try {
      const current = listWorkspaces().find((w) => w.id === input.workspaceId);
      if (current?.dirty) {
        await pushWorkspaceLocked(input.workspaceId);
        pushRetry.delete(input.workspaceId);
      }
      // Still unpushed (busy teammates, a refused row): the restore would be undone by it.
      const row = input.table === 'request' ? getRequest(input.rowId) : getCollection(input.rowId);
      if (row?.dirty) return { ok: false, code: 'PENDING_EDITS' };
      // The row version this device has (after our own push): a teammate's
      // newer write answers 409 HISTORY_STALE instead of being replaced unseen.
      const expectedRevision = row && row.remoteRevision !== '0' ? row.remoteRevision : undefined;
      const res = await authedFetch('/api/sync/history/restore', {
        method: 'POST',
        body: JSON.stringify({ ...input, ...(expectedRevision ? { expectedRevision } : {}) }),
        signal: AbortSignal.timeout(RESTORE_TIMEOUT_MS),
      });
      const result = await restoreResultFor(res);
      if (!result.ok) {
        if (result.code === 'SIGNED_OUT') stopSync();
        return result;
      }
      recordReachable();
      try {
        await pullWorkspaceLocked(input.workspaceId);
      } catch (err) {
        // Restored on the server; the next pull (SSE or 30 s) brings it here.
        console.warn('[sync] pull after restore failed:', (err as Error).message);
      }
      return { ok: true };
    } catch (err) {
      if (isBackendUnreachable(err) || isFetchFailure(err)) return { ok: false, code: 'OFFLINE' };
      return { ok: false, code: 'ERROR', message: (err as Error).message };
    }
  });
}

/** A push that failed for a server reason leaves the rows dirty (the caller checks); only unreachable rethrows. */
async function pushBestEffort(push: () => Promise<void>): Promise<boolean> {
  try {
    await push();
    return true;
  } catch (err) {
    if (isBackendUnreachable(err) || isFetchFailure(err)) throw err;
    console.warn('[sync] push before fork call failed:', (err as Error).message);
    return false;
  }
}

/**
 * F6b fork and merge: one server call under the lock of the workspace it
 * touches. Pending local edits of the named workspaces are pushed first (the
 * fork copy and the merge must see them), `requireClean` workspaces that are
 * still dirty afterwards refuse the call, and the locked workspace is pulled
 * once after a call that changed it. No timer, no retry loop.
 */
export async function withForkSync<T>(
  opts: { lockWorkspaceId: string; pushIds: string[]; requireClean: string[]; pullAfter: boolean },
  fn: () => Promise<{ ok: true; data: T } | { ok: false; code: string }>,
): Promise<{ ok: true; data: T } | { ok: false; code: string }> {
  if (!currentSessionToken()) return { ok: false, code: 'SIGNED_OUT' };
  if (breakerTripped) return { ok: false, code: 'OFFLINE' };
  const known = (id: string) => listWorkspaces().find((w) => w.id === id);
  const lockWs = known(opts.lockWorkspaceId);
  if (!lockWs || lockWs.localOnly) return { ok: false, code: 'UNSUPPORTED' };
  try {
    // Other workspaces take their own lock (never nested with ours).
    for (const id of new Set(opts.pushIds)) {
      if (id === opts.lockWorkspaceId) continue;
      const ws = known(id);
      if (ws && !ws.localOnly && ws.dirty && ws.role !== 'VIEWER' && workspaceHasUnpushed(id)) {
        // Keep the park/backoff state a failed push just set.
        if (await pushBestEffort(() => pushWorkspace(id))) pushRetry.delete(id);
      }
    }
    return await withWorkspaceLock(opts.lockWorkspaceId, async () => {
      if (opts.pushIds.includes(opts.lockWorkspaceId) && workspaceHasUnpushed(opts.lockWorkspaceId)) {
        if (await pushBestEffort(() => pushWorkspaceLocked(opts.lockWorkspaceId))) pushRetry.delete(opts.lockWorkspaceId);
      }
      if (opts.requireClean.some((id) => workspaceHasUnpushed(id))) return { ok: false as const, code: 'PENDING_EDITS' };
      const res = await fn();
      if (!res.ok) {
        if (res.code === 'SIGNED_OUT') stopSync();
        return res;
      }
      recordReachable();
      if (opts.pullAfter) {
        try {
          await pullWorkspaceLocked(opts.lockWorkspaceId);
        } catch (err) {
          // Done on the server; the next pull (SSE or 30 s) brings it here.
          console.warn('[sync] pull after fork call failed:', (err as Error).message);
        }
      }
      return res;
    });
  } catch (err) {
    if (isBackendUnreachable(err) || isFetchFailure(err)) return { ok: false, code: 'OFFLINE' };
    return { ok: false, code: 'ERROR' };
  }
}

function isFetchFailure(err: unknown): boolean {
  const e = err as { name?: string; message?: string } | null;
  return e?.name === 'TypeError' && /fetch failed/i.test(e.message ?? '');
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
  pullWorkspace,
  status: () => ({ state: currentState, lastError }),
  serverVersion: () => serverVersionNow(),
  planRejected,
  syncStatus: () => getSyncStatus(),
};
