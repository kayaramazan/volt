// Pure helpers for the chunked push (docs/decisions/F0.5.md, P-01):
// chunk packing, request-body assembly, failure classification and backoff.
// No I/O and no timers here, so the engine stays the only stateful part.

import {
  PUSH_CHUNK_MAX_BYTES,
  PUSH_CHUNK_MAX_CHANGES,
  PUSH_SINGLE_CHANGE_MAX_BYTES,
} from '@volt/shared';

/** A change serialized exactly once; `json` is reused verbatim in the body. */
export interface SerializedChange {
  table: string;
  rowId: string;
  /** Human label for error messages (request/collection name). */
  label: string;
  json: string;
  bytes: number;
}

export interface OversizeChange {
  table: string;
  rowId: string;
  label: string;
  bytes: number;
}

export interface ChunkLimits {
  maxChanges: number;
  maxBytes: number;
  singleMaxBytes: number;
}

export const DEFAULT_CHUNK_LIMITS: ChunkLimits = {
  maxChanges: PUSH_CHUNK_MAX_CHANGES,
  maxBytes: PUSH_CHUNK_MAX_BYTES,
  singleMaxBytes: PUSH_SINGLE_CHANGE_MAX_BYTES,
};

export function serializeChange<T extends { table: string; rowId: string }>(
  change: T,
  label: string,
): SerializedChange {
  const json = JSON.stringify(change);
  return { table: change.table, rowId: change.rowId, label, json, bytes: Buffer.byteLength(json) };
}

/**
 * Lazily packs serialized changes into chunks of at most `maxChanges` changes
 * and `maxBytes` bytes, keeping input order. A change bigger than `maxBytes`
 * (but within `singleMaxBytes`) travels alone. Changes over `singleMaxBytes`
 * are reported through `onOversize` and never sent. Lazy so only one chunk of
 * strings is alive at a time when the input is lazy too.
 */
export function* packChunks(
  items: Iterable<SerializedChange>,
  onOversize: (c: OversizeChange) => void,
  limits: ChunkLimits = DEFAULT_CHUNK_LIMITS,
): Generator<SerializedChange[]> {
  let chunk: SerializedChange[] = [];
  let bytes = 0;
  for (const item of items) {
    if (item.bytes > limits.singleMaxBytes) {
      onOversize({ table: item.table, rowId: item.rowId, label: item.label, bytes: item.bytes });
      continue;
    }
    if (chunk.length > 0 && (chunk.length >= limits.maxChanges || bytes + item.bytes > limits.maxBytes)) {
      yield chunk;
      chunk = [];
      bytes = 0;
    }
    chunk.push(item);
    bytes += item.bytes;
  }
  if (chunk.length > 0) yield chunk;
}

/** Assembles the push body from pre-serialized changes (no second stringify). */
export function buildPushBody(workspaceId: string, baseRevision: string, chunk: SerializedChange[]): string {
  return (
    `{"workspaceId":${JSON.stringify(workspaceId)},"baseRevision":${JSON.stringify(baseRevision)},` +
    // F8-03: this build parks rows refused for a plan limit; older servers
    // strip the unknown key.
    `"changes":[${chunk.map((c) => c.json).join(',')}],"refusals":true}`
  );
}

/**
 * Orders dirty collections so every parent that is itself dirty comes before
 * its children (the server resolves parentId against rows it already has).
 * Stable for siblings; tolerates cycles and missing parents.
 */
export function sortParentsFirst<T extends { id: string; parentId: string | null }>(rows: T[]): T[] {
  const byId = new Map(rows.map((r) => [r.id, r]));
  const depth = new Map<string, number>();
  const depthOf = (r: T): number => {
    const known = depth.get(r.id);
    if (known !== undefined) return known;
    depth.set(r.id, 0); // cycle guard
    const parent = r.parentId ? byId.get(r.parentId) : undefined;
    const d = parent ? depthOf(parent) + 1 : 0;
    depth.set(r.id, d);
    return d;
  };
  return rows
    .map((r, i) => ({ r, i, d: depthOf(r) }))
    .sort((a, b) => a.d - b.d || a.i - b.i)
    .map((x) => x.r);
}

// ─────────────────────────────────────────────────────────
// Failure classification
// ─────────────────────────────────────────────────────────

export type PushFailureKind = 'conflict' | 'auth' | 'permanent' | 'transient';

/** 409 = pull-then-retry, 401 = stop sync, other 4xx (but 429) = park, 5xx/429 = backoff. */
export function classifyPushStatus(status: number): PushFailureKind {
  if (status === 409) return 'conflict';
  if (status === 401) return 'auth';
  if (status === 429 || status >= 500) return 'transient';
  if (status >= 400) return 'permanent';
  return 'transient';
}

export class PushHttpError extends Error {
  readonly kind: PushFailureKind;
  constructor(
    readonly status: number,
    readonly retryAfterMs: number | null,
    message?: string,
  ) {
    super(message ?? `Push failed: ${status}`);
    this.name = 'PushHttpError';
    this.kind = classifyPushStatus(status);
  }
}

/** Retry-After as seconds or an HTTP date; null when absent or unparseable. */
export function parseRetryAfter(value: string | null | undefined, now = Date.now()): number | null {
  if (!value) return null;
  const secs = Number(value);
  if (Number.isFinite(secs)) return Math.max(0, secs * 1000);
  const at = Date.parse(value);
  return Number.isNaN(at) ? null : Math.max(0, at - now);
}

export const BACKOFF_BASE_MS = 5_000;
export const BACKOFF_MAX_MS = 5 * 60_000;
export const ERROR_AFTER_FAILURES = 3;

/** min(5 s * 2^(failures-1), 5 min) +-20 % jitter; `failures` counts this one. */
export function backoffDelayMs(failures: number, random: () => number = Math.random): number {
  const base = Math.min(BACKOFF_BASE_MS * 2 ** Math.max(0, failures - 1), BACKOFF_MAX_MS);
  return Math.round(base * (0.8 + 0.4 * random()));
}

export interface PushRetryState {
  failures: number;
  nextAttemptAt: number;
  parked: boolean;
  reason?: string;
  /** Parked because the caller is a viewer (TEAM_VIEWER_READ_ONLY): not shown as an error. */
  viewerBlocked?: boolean;
}

/** Next retry state after a transient failure. */
export function nextTransientState(
  prev: PushRetryState | undefined,
  now: number,
  retryAfterMs: number | null,
  reason: string,
  random: () => number = Math.random,
): PushRetryState {
  const failures = (prev?.failures ?? 0) + 1;
  const delay = Math.max(backoffDelayMs(failures, random), retryAfterMs ?? 0);
  return { failures, nextAttemptAt: now + Math.min(delay, BACKOFF_MAX_MS), parked: false, reason };
}

export function formatOversize(c: OversizeChange): string {
  const what = c.table === 'request' ? 'Request' : c.table === 'collection' ? 'Collection' : 'Environment';
  return `${what} "${c.label}" too large to sync, ${(c.bytes / (1024 * 1024)).toFixed(1)} MB`;
}
