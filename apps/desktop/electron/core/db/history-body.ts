// History body cap + per-workspace body budget (F0.5 P-04).
//
// - Bodies larger than HISTORY_BODY_CAP are not stored: response_body NULL,
//   response_size_bytes kept. NULL body + size > 0 is the "not stored" mark
//   the viewer shows as "Body not stored (<size> exceeds the <cap> limit)".
// - Each workspace keeps at most HISTORY_BODY_BUDGET bytes of unpinned bodies;
//   older ones beyond it get their body NULLed. Rows are never deleted and
//   pinned rows keep their bodies.
// - A one-off cleanup applies both rules to an existing DB in small batches,
//   yielding between batches. It is idempotent (a re-run changes nothing) and
//   resumes on the next start if the app quits midway (flag set only at the end).
//
// Written against a minimal SQL interface so it runs on better-sqlite3 in the
// app and on node:sqlite in unit tests. No electron import.

import { HISTORY_BODY_BUDGET, HISTORY_BODY_CAP } from '@volt/shared';

export interface SqlDb {
  prepare(sql: string): {
    run(...params: unknown[]): { changes: number | bigint };
    all(...params: unknown[]): unknown[];
  };
}

export const HISTORY_BODY_CLEANUP_FLAG = 'history.bodyCap.v1';
export const HISTORY_PRUNE_EVERY = 50;
export const HISTORY_CLEANUP_BATCH = 50;

/** The body to store for a response, or null when it is over the cap. No copy. */
export function bodyForHistory(body: Buffer | null, cap = HISTORY_BODY_CAP): Buffer | null {
  if (!body) return null;
  return body.length > cap ? null : body;
}

/**
 * NULL the bodies of the oldest unpinned rows of a workspace whose running
 * body total (newest first) exceeds `budget`. `limit` bounds one call (batched
 * cleanup); returns the number of rows changed.
 */
export function pruneHistoryBodies(
  db: SqlDb,
  workspaceId: string,
  budget = HISTORY_BODY_BUDGET,
  limit = -1,
): number {
  const r = db
    .prepare(
      `UPDATE history_entries SET response_body = NULL
       WHERE id IN (
         SELECT id FROM (
           SELECT id, SUM(LENGTH(response_body)) OVER (
             ORDER BY started_at DESC, id DESC ROWS UNBOUNDED PRECEDING
           ) AS running
           FROM history_entries
           WHERE workspace_id = ? AND pinned = 0 AND response_body IS NOT NULL
         )
         WHERE running > ?
         LIMIT ?
       )`,
    )
    .run(workspaceId, budget, limit);
  return Number(r.changes);
}

/** NULL up to `limit` unpinned bodies over the cap; returns rows changed. */
export function dropOversizedBodies(db: SqlDb, cap = HISTORY_BODY_CAP, limit = HISTORY_CLEANUP_BATCH): number {
  const r = db
    .prepare(
      `UPDATE history_entries SET response_body = NULL
       WHERE id IN (
         SELECT id FROM history_entries
         WHERE pinned = 0 AND response_body IS NOT NULL AND LENGTH(response_body) > ?
         LIMIT ?
       )`,
    )
    .run(cap, limit);
  return Number(r.changes);
}

function historyWorkspaces(db: SqlDb): string[] {
  return (
    db.prepare(`SELECT DISTINCT workspace_id AS id FROM history_entries WHERE response_body IS NOT NULL`).all() as Array<{
      id: string;
    }>
  ).map((r) => r.id);
}

/**
 * Counts inserts per workspace and prunes on every HISTORY_PRUNE_EVERY-th
 * one. Bounded by the number of workspaces.
 */
export function createPruneCounter(every = HISTORY_PRUNE_EVERY) {
  const counts = new Map<string, number>();
  return {
    /** True when this insert should run the budget prune. */
    tick(workspaceId: string): boolean {
      const n = (counts.get(workspaceId) ?? 0) + 1;
      if (n >= every) {
        counts.delete(workspaceId);
        return true;
      }
      counts.set(workspaceId, n);
      return false;
    },
  };
}

export interface CleanupOptions {
  cap?: number;
  budget?: number;
  batch?: number;
  getFlag: () => string | null;
  setFlag: (value: string) => void;
  /** Yield between batches (setImmediate in the app). */
  yieldFn?: () => Promise<void>;
}

/**
 * One-off cleanup of an existing DB. Returns rows changed, or -1 when the flag
 * says it already ran. Each batch is one UPDATE (atomic on its own).
 */
export async function runHistoryBodyCleanup(db: SqlDb, opts: CleanupOptions): Promise<number> {
  if (opts.getFlag()) return -1;
  const cap = opts.cap ?? HISTORY_BODY_CAP;
  const budget = opts.budget ?? HISTORY_BODY_BUDGET;
  const batch = opts.batch ?? HISTORY_CLEANUP_BATCH;
  const yieldFn = opts.yieldFn ?? (() => new Promise<void>((r) => setImmediate(r)));
  let total = 0;
  for (;;) {
    const n = dropOversizedBodies(db, cap, batch);
    total += n;
    if (n < batch) break;
    await yieldFn();
  }
  for (const ws of historyWorkspaces(db)) {
    for (;;) {
      await yieldFn();
      const n = pruneHistoryBodies(db, ws, budget, batch);
      total += n;
      if (n < batch) break;
    }
  }
  opts.setFlag(new Date().toISOString());
  return total;
}
