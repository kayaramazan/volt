// F3-02: request-chain boards in SQLite, synced (docs/decisions/F3.md, "F3-02").
//
// Main owns the boards. One row per board in `chain_boards`, synced through
// the registry (sync/registry.ts, `chain_board`) with whole-board
// last-write-wins. Local-only columns:
//   - viewport   pan/zoom; writing it changes neither `dirty` nor `updated_at`
//   - legacy_id  the pre-F3-02 renderer id (`chain-xxxx`), for the one-off
//                hand-over from localStorage (UNIQUE per workspace)
//   - node_count, edge_count  derived from `board` on every write, so
//                `chain:list` never parses board JSON
// The renderer keeps summaries plus at most 8 open boards.
//
// Written against the minimal SQL interface of variable-local.ts so it runs
// on better-sqlite3 in the app and on node:sqlite in unit tests.

import {
  CHAIN_BOARDS_MAX_PER_WORKSPACE,
  CHAIN_BOARD_MAX_NODES,
  CHAIN_ERRORS,
  CHAIN_NAME_MAX,
  CHAIN_BOARD_MAX_BYTES,
  ChainBoardData,
  ChainBoardShape,
  ChainFolder,
  ChainViewport,
  LegacyChainSchema,
  type ChainSummary,
} from '@volt/shared';

import { legacyName, repairLegacyBoard } from './chain-legacy-repair';
import { WorkspaceReadOnlyError } from './readonly';
import type { LocalSqlDb } from './variable-local';

export const CHAIN_BOARDS_DDL = `
  CREATE TABLE IF NOT EXISTS chain_boards (
    id TEXT PRIMARY KEY,
    workspace_id TEXT NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
    name TEXT NOT NULL,
    board TEXT NOT NULL,
    node_count INTEGER NOT NULL DEFAULT 0,
    edge_count INTEGER NOT NULL DEFAULT 0,
    folder TEXT,
    viewport TEXT,
    legacy_id TEXT,
    dirty INTEGER NOT NULL DEFAULT 0,
    remote_revision TEXT NOT NULL DEFAULT '0',
    deleted_at INTEGER,
    created_at INTEGER NOT NULL,
    updated_at INTEGER NOT NULL
  );
  CREATE INDEX IF NOT EXISTS chain_boards_ws_idx ON chain_boards(workspace_id, deleted_at);
  CREATE INDEX IF NOT EXISTS chain_boards_dirty_idx ON chain_boards(workspace_id, dirty);
  CREATE UNIQUE INDEX IF NOT EXISTS chain_boards_legacy_idx ON chain_boards(workspace_id, legacy_id);
`;

/** Create the table (idempotent) and add columns a pre-release build did not have. */
export function migrateChainBoards(db: LocalSqlDb): void {
  db.exec(CHAIN_BOARDS_DDL);
  const cols = db.prepare(`PRAGMA table_info('chain_boards')`).all() as Array<{ name: string }>;
  if (!cols.some((c) => c.name === 'edge_count')) {
    db.exec(`ALTER TABLE chain_boards ADD COLUMN edge_count INTEGER NOT NULL DEFAULT 0`);
  }
  // UI-NAV-01: group name (synced); null = ungrouped.
  if (!cols.some((c) => c.name === 'folder')) {
    db.exec(`ALTER TABLE chain_boards ADD COLUMN folder TEXT`);
  }
}

/**
 * app_state flag of the localStorage hand-over (value = timestamp). Checked:
 * no build and no CLI reads app_state by a `chain` prefix (older builds and
 * the CLI scan only `globals.*`), so it cannot pass for user data.
 */
export const CHAIN_MIGRATION_FLAG = 'chain.migrated.v1';

export class ChainError extends Error {
  constructor(
    readonly code: (typeof CHAIN_ERRORS)[keyof typeof CHAIN_ERRORS],
    message: string,
  ) {
    super(`${code}: ${message}`);
    this.name = 'ChainError';
  }
}

export interface ChainBoardRow {
  id: string;
  workspace_id: string;
  name: string;
  board: string;
  node_count: number;
  edge_count: number;
  folder: string | null;
  viewport: string | null;
  legacy_id: string | null;
  dirty: number;
  remote_revision: string;
  deleted_at: number | null;
  created_at: number;
  updated_at: number;
}

export const EMPTY_BOARD_JSON = JSON.stringify(
  ChainBoardData.parse({ nodes: [], edges: [], stopOnFailure: true, failOnHttpError: true }),
);

/**
 * Board → canonical JSON (schema key order, viewport and unknown keys
 * dropped). Throws CHAIN_BOARD_TOO_LARGE on a cap breach or invalid shape.
 */
export function canonicalBoard(board: unknown): { json: string; nodeCount: number; edgeCount: number } {
  const nodes = (board as { nodes?: unknown } | null)?.nodes;
  if (Array.isArray(nodes) && nodes.length > CHAIN_BOARD_MAX_NODES) {
    throw new ChainError(
      CHAIN_ERRORS.tooLarge,
      `This chain is too large to sync (max ${CHAIN_BOARD_MAX_NODES} nodes).`,
    );
  }
  const parsed = ChainBoardData.safeParse(board);
  if (!parsed.success) {
    throw new ChainError(CHAIN_ERRORS.tooLarge, parsed.error.errors[0]?.message ?? 'Invalid chain.');
  }
  return { json: JSON.stringify(parsed.data), nodeCount: parsed.data.nodes.length, edgeCount: parsed.data.edges.length };
}

type CanonicalBoard = { json: string; nodeCount: number; edgeCount: number };

/** Board → canonical JSON without the caps (device-only copies). Throws on an invalid shape. */
function uncappedBoard(board: unknown): CanonicalBoard {
  const parsed = ChainBoardShape.safeParse(board);
  if (!parsed.success) {
    throw new ChainError(CHAIN_ERRORS.tooLarge, parsed.error.errors[0]?.message ?? 'Invalid chain.');
  }
  return { json: JSON.stringify(parsed.data), nodeCount: parsed.data.nodes.length, edgeCount: parsed.data.edges.length };
}

const byteLength = (s: string) => Buffer.byteLength(s, 'utf8');

/** Within the sync caps (node count and wire size). */
const fitsCaps = (b: CanonicalBoard) => b.nodeCount <= CHAIN_BOARD_MAX_NODES && byteLength(b.json) <= CHAIN_BOARD_MAX_BYTES;

/**
 * A device-only copy: imported over the caps (or over the 200-boards cap),
 * never pushed (dirty = 0) and unknown to the server (remote_revision '0').
 */
const isLocalOnly = (row: Pick<ChainBoardRow, 'dirty' | 'remote_revision'>) =>
  !Number(row.dirty) && String(row.remote_revision) === '0';

/** Live boards that sync (the 200 cap the server also enforces). */
function syncedCount(db: LocalSqlDb, workspaceId: string): number {
  const r = db
    .prepare(
      `SELECT COUNT(*) AS n FROM chain_boards WHERE workspace_id = ? AND deleted_at IS NULL
         AND NOT (dirty = 0 AND remote_revision = '0')`,
    )
    .all(workspaceId)[0] as { n: number };
  return Number(r.n);
}

function liveCount(db: LocalSqlDb, workspaceId: string): number {
  const r = db
    .prepare(`SELECT COUNT(*) AS n FROM chain_boards WHERE workspace_id = ? AND deleted_at IS NULL`)
    .all(workspaceId)[0] as { n: number };
  return Number(r.n);
}

const limitError = () =>
  new ChainError(CHAIN_ERRORS.limit, `This workspace has the maximum of ${CHAIN_BOARDS_MAX_PER_WORKSPACE} chains.`);

function workspaceRole(db: LocalSqlDb, workspaceId: string): string | null {
  const r = db.prepare(`SELECT role FROM workspaces WHERE id = ?`).all(workspaceId)[0] as { role: string | null } | undefined;
  return r?.role ?? null;
}

const pick = (o: Record<string, unknown>, keys: readonly string[]) => {
  const out: Record<string, unknown> = {};
  for (const k of keys) if (o[k] !== undefined) out[k] = o[k];
  return out;
};
const isRec = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v);
const NODE_KEYS = ['id', 'requestId', 'x', 'y', 'extracts', 'overrides'] as const;
const EXTRACT_KEYS = ['id', 'path', 'variable'] as const;
const ROW_KEYS = ['id', 'key', 'value', 'enabled', 'description', 'kind'] as const;
const EDGE_KEYS = ['id', 'source', 'target'] as const;

/**
 * Pulled board → JSON in schema key order without unknown keys, i.e. what
 * `JSON.stringify(ChainBoardShape.parse(b))` gives for a valid board, at a
 * fraction of the cost: the server already validated it, so this only
 * reorders (no zod per node; the pull of 200 x 300-node boards spent ~125 ms
 * in zod). null = not the expected shape (the caller then stores it as sent).
 */
export function canonicalPulledBoardJson(board: unknown): string | null {
  if (!isRec(board) || !Array.isArray(board.nodes) || !(board.edges === undefined || Array.isArray(board.edges))) return null;
  const nodes: unknown[] = [];
  for (const n of board.nodes) {
    if (!isRec(n) || !Array.isArray(n.extracts)) return null;
    const node = pick(n, NODE_KEYS);
    node.extracts = n.extracts.map((x) => (isRec(x) ? pick(x, EXTRACT_KEYS) : x));
    if (isRec(n.overrides)) {
      const o = n.overrides;
      const ov: Record<string, unknown> = {};
      for (const k of ['queryParams', 'headers'] as const) {
        if (Array.isArray(o[k])) ov[k] = (o[k] as unknown[]).map((r) => (isRec(r) ? pick(r, ROW_KEYS) : r));
        else if (o[k] !== undefined) return null;
      }
      if (isRec(o.body)) {
        // passthrough: `type` first, then the other keys as sent (zod's order)
        const { type, ...rest } = o.body;
        ov.body = { type, ...rest };
      } else if (o.body !== undefined) return null;
      node.overrides = ov;
    }
    nodes.push(node);
  }
  return JSON.stringify({
    nodes,
    edges: (board.edges ?? []).map((e) => (isRec(e) ? pick(e, EDGE_KEYS) : e)),
    stopOnFailure: board.stopOnFailure ?? true,
    failOnHttpError: board.failOnHttpError ?? true,
  });
}

function cleanName(name: unknown): string {
  const n = typeof name === 'string' ? name.trim().slice(0, CHAIN_NAME_MAX) : '';
  return n || 'Untitled chain';
}

/** A captured (already validated) group name: anything unusable becomes ungrouped. */
function cleanFolderLenient(folder: unknown): string | null {
  const r = ChainFolder.safeParse(folder);
  return r.success ? r.data : null;
}

function parseJson(text: string | null): unknown {
  if (!text) return null;
  try {
    return JSON.parse(text) as unknown;
  } catch {
    return null;
  }
}

function getRow(db: LocalSqlDb, id: string): ChainBoardRow | undefined {
  return db.prepare(`SELECT * FROM chain_boards WHERE id = ?`).all(id)[0] as ChainBoardRow | undefined;
}

function liveRow(db: LocalSqlDb, id: string): ChainBoardRow {
  const row = getRow(db, id);
  if (!row || row.deleted_at != null) throw new ChainError(CHAIN_ERRORS.notFound, 'This chain no longer exists.');
  return row;
}

/** Summaries of a workspace's live boards, most recently edited first. One indexed read, no JSON parse. */
export function listChainBoards(db: LocalSqlDb, workspaceId: string): ChainSummary[] {
  return (
    db
      .prepare(
        `SELECT id, workspace_id, name, updated_at, node_count, edge_count, folder,
           (dirty = 0 AND remote_revision = '0') AS local_only FROM chain_boards
         WHERE workspace_id = ? AND deleted_at IS NULL ORDER BY updated_at DESC`,
      )
      .all(workspaceId) as Array<
      Pick<ChainBoardRow, 'id' | 'workspace_id' | 'name' | 'updated_at' | 'node_count' | 'edge_count' | 'folder'> & {
        local_only: number;
      }
    >
  ).map((r) => ({
    id: r.id,
    workspaceId: r.workspace_id,
    name: r.name,
    updatedAt: Number(r.updated_at),
    nodeCount: Number(r.node_count),
    edgeCount: Number(r.edge_count),
    ...(r.folder ? { folder: r.folder } : {}),
    ...(Number(r.local_only) ? { localOnly: true } : {}),
  }));
}

export function getChainBoard(db: LocalSqlDb, id: string) {
  const row = getRow(db, id);
  if (!row || row.deleted_at != null) return null;
  const vp = ChainViewport.safeParse(parseJson(row.viewport));
  return {
    id: row.id,
    workspaceId: row.workspace_id,
    name: row.name,
    board: parseJson(row.board),
    viewport: vp.success ? vp.data : null,
    createdAt: Number(row.created_at),
    updatedAt: Number(row.updated_at),
  };
}

/** A write's `updated_at`: never equal to the previous one (the stale guard compares it). */
const nextTs = (prev: number, ts: number) => Math.max(ts, Number(prev) + 1);

/**
 * Explicit board edit. Rejects with CHAIN_STALE when a pull changed the clean
 * row since the renderer loaded it (`updated_at` moved, row not dirty); a
 * dirty row is this device's own unpushed edit and is overwritten. Unchanged
 * name and JSON = no write (not dirty). Viewers: the read-only trigger
 * rejects the write (WORKSPACE_READ_ONLY).
 *
 * A device-only copy (legacy board imported over the caps) keeps saving
 * locally as long as it does not grow past its own size; it starts to sync
 * (dirty = 1) once it fits the caps and the workspace has a free synced slot.
 */
export function saveChainBoard(
  db: LocalSqlDb,
  input: { id: string; name?: string; board?: unknown; baseUpdatedAt: number },
  ts = Date.now(),
): { updatedAt: number; changed: boolean; workspaceId: string; localOnly: boolean } {
  const row = liveRow(db, input.id);
  if (Number(row.updated_at) !== input.baseUpdatedAt && !row.dirty) {
    throw new ChainError(CHAIN_ERRORS.stale, 'A teammate changed this chain since it was opened.');
  }
  const localOnly = isLocalOnly(row);
  const name = input.name === undefined ? row.name : cleanName(input.name);
  const kept: CanonicalBoard = { json: row.board, nodeCount: Number(row.node_count), edgeCount: Number(row.edge_count) };
  let next: CanonicalBoard;
  if (input.board === undefined) next = kept;
  else if (!localOnly) next = canonicalBoard(input.board);
  else {
    next = uncappedBoard(input.board);
    const grows =
      next.nodeCount > Math.max(CHAIN_BOARD_MAX_NODES, kept.nodeCount) ||
      byteLength(next.json) > Math.max(CHAIN_BOARD_MAX_BYTES, byteLength(kept.json));
    if (grows) canonicalBoard(input.board); // throws CHAIN_BOARD_TOO_LARGE with the cap message
  }
  if (name === row.name && next.json === row.board) {
    return { updatedAt: Number(row.updated_at), changed: false, workspaceId: row.workspace_id, localOnly };
  }
  let dirty = 1;
  if (localOnly) {
    // dirty = 0 writes are not covered by the read-only trigger.
    if (workspaceRole(db, row.workspace_id) === 'VIEWER') throw new WorkspaceReadOnlyError();
    dirty = fitsCaps(next) && syncedCount(db, row.workspace_id) < CHAIN_BOARDS_MAX_PER_WORKSPACE ? 1 : 0;
  }
  const updatedAt = nextTs(row.updated_at, ts);
  db.prepare(
    `UPDATE chain_boards SET name = ?, board = ?, node_count = ?, edge_count = ?, dirty = ?, updated_at = ? WHERE id = ?`,
  ).run(name, next.json, next.nodeCount, next.edgeCount, dirty, updatedAt, row.id);
  return { updatedAt, changed: true, workspaceId: row.workspace_id, localOnly: dirty === 0 };
}

/** Group name → trimmed text or null (blank = ungrouped). Throws on an over-long name. */
function cleanFolder(folder: unknown): string | null {
  if (folder === null || folder === undefined) return null;
  if (typeof folder === 'string' && !folder.trim()) return null;
  const r = ChainFolder.safeParse(folder);
  if (!r.success) throw new ChainError(CHAIN_ERRORS.tooLarge, r.error.errors[0]?.message ?? 'Invalid group name.');
  return r.data;
}

/**
 * Move a board into a group (null = ungrouped). Marks the row dirty so it
 * syncs; the board JSON is not touched. Same name = no write. A device-only
 * copy keeps the group locally (dirty stays 0). Viewers: the read-only
 * trigger rejects a synced row; a device-only row is refused here.
 */
export function setChainBoardFolder(
  db: LocalSqlDb,
  id: string,
  folder: string | null,
  ts = Date.now(),
): { updatedAt: number; changed: boolean; workspaceId: string; localOnly: boolean } {
  const row = liveRow(db, id);
  const next = cleanFolder(folder);
  const localOnly = isLocalOnly(row);
  if (next === (row.folder ?? null)) {
    return { updatedAt: Number(row.updated_at), changed: false, workspaceId: row.workspace_id, localOnly };
  }
  if (localOnly && workspaceRole(db, row.workspace_id) === 'VIEWER') throw new WorkspaceReadOnlyError();
  const updatedAt = nextTs(row.updated_at, ts);
  db.prepare(`UPDATE chain_boards SET folder = ?, dirty = ?, updated_at = ? WHERE id = ?`).run(
    next,
    localOnly ? 0 : 1,
    updatedAt,
    id,
  );
  return { updatedAt, changed: !localOnly, workspaceId: row.workspace_id, localOnly };
}

/** New board (dirty). CHAIN_LIMIT at 200 live boards per workspace. */
export function createChainBoard(
  db: LocalSqlDb,
  input: { workspaceId: string; name: string; board?: unknown; id?: string; folder?: string | null },
  ts = Date.now(),
): ChainSummary & { createdAt: number } {
  if (liveCount(db, input.workspaceId) >= CHAIN_BOARDS_MAX_PER_WORKSPACE) throw limitError();
  const { json, nodeCount, edgeCount } =
    input.board === undefined ? { json: EMPTY_BOARD_JSON, nodeCount: 0, edgeCount: 0 } : canonicalBoard(input.board);
  const id = input.id ?? globalThis.crypto.randomUUID();
  const name = cleanName(input.name);
  const folder = cleanFolder(input.folder);
  db.prepare(
    `INSERT INTO chain_boards (id, workspace_id, name, board, node_count, edge_count, folder, viewport, legacy_id, dirty,
       remote_revision, deleted_at, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, NULL, NULL, 1, '0', NULL, ?, ?)`,
  ).run(id, input.workspaceId, name, json, nodeCount, edgeCount, folder, ts, ts);
  return { id, workspaceId: input.workspaceId, name, updatedAt: ts, nodeCount, edgeCount, folder, createdAt: ts };
}

/** Soft delete (dirty, so the delete syncs). Returns the workspace id. */
export function deleteChainBoard(db: LocalSqlDb, id: string, ts = Date.now()): string | null {
  const row = getRow(db, id);
  if (!row || row.deleted_at != null) return null;
  db.prepare(`UPDATE chain_boards SET deleted_at = ?, dirty = 1, updated_at = ? WHERE id = ?`).run(
    ts,
    nextTs(row.updated_at, ts),
    id,
  );
  return row.workspace_id;
}

/** Local pan/zoom only: `dirty` and `updated_at` stay as they are. */
export function setChainViewport(db: LocalSqlDb, id: string, viewport: unknown): void {
  const vp = ChainViewport.parse(viewport);
  db.prepare(`UPDATE chain_boards SET viewport = ? WHERE id = ?`).run(JSON.stringify(vp), id);
}

/**
 * "Restore mine" from the conflict log: re-apply the captured wire form
 * `{ id, name, board }` as a fresh local edit (dirty), un-deleting the row.
 * Bringing a board back (deleted or missing row) is refused with CHAIN_LIMIT
 * when the workspace already has 200 live boards.
 */
export function restoreChainBoard(
  db: LocalSqlDb,
  workspaceId: string,
  rowId: string,
  prev: { name?: unknown; board?: unknown; folder?: unknown },
  ts = Date.now(),
): void {
  const { json, nodeCount, edgeCount } = canonicalBoard(prev.board ?? JSON.parse(EMPTY_BOARD_JSON));
  const name = cleanName(prev.name);
  const hasFolder = prev.folder !== undefined;
  const folder = hasFolder ? cleanFolderLenient(prev.folder) : null;
  const row = getRow(db, rowId);
  if ((!row || row.deleted_at != null) && liveCount(db, workspaceId) >= CHAIN_BOARDS_MAX_PER_WORKSPACE) {
    throw limitError();
  }
  if (row) {
    db.prepare(
      `UPDATE chain_boards SET name = ?, board = ?, node_count = ?, edge_count = ?, folder = ?, dirty = 1,
         deleted_at = NULL, updated_at = ? WHERE id = ?`,
    ).run(name, json, nodeCount, edgeCount, hasFolder ? folder : (row.folder ?? null), nextTs(row.updated_at, ts), rowId);
  } else {
    db.prepare(
      `INSERT INTO chain_boards (id, workspace_id, name, board, node_count, edge_count, folder, dirty, remote_revision,
         created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, 1, '0', ?, ?)`,
    ).run(rowId, workspaceId, name, json, nodeCount, edgeCount, folder, ts, ts);
  }
}

// ─────────────────────────────────────────────────────────
// One-off hand-over from the renderer's localStorage
// ─────────────────────────────────────────────────────────

export interface LegacyImportResult {
  imported: number;
  updated: number;
  skipped: number;
  /** Imported as a device-only copy (over the node/size caps or the 200 cap): kept, not synced. */
  localOnly: number;
  /**
   * Entries not imported (not boards at all, or content a synced board cannot
   * take) plus boards imported with damaged parts left out. Chains of deleted
   * workspaces are not counted. The chain panel shows the count.
   */
  incomplete: number;
  idMap: Record<string, string>;
  /** Workspaces that got a dirty (to be pushed) board. */
  dirtyWorkspaces: string[];
}

/**
 * `chain:importLegacy`: the boards of the pre-F3-02 renderer store, in one
 * transaction. Each chain gets a fresh UUID and keeps its old id in
 * `legacy_id`; `ON CONFLICT(workspace_id, legacy_id)` the newer `updatedAt`
 * wins, so a second run changes nothing. Rows are dirty (they sync), except
 * in viewer workspaces where the board stays a local copy (dirty = 0).
 *
 * Nothing valid is lost: a board over the node/size caps, or beyond the
 * workspace's 200 synced boards, is imported as a device-only copy
 * (dirty = 0, never pushed, so it cannot block the workspace's push).
 * Damaged boards are repaired (chain-legacy-repair.ts) and counted in
 * `incomplete` when something had to be left out. Chains of workspaces that
 * no longer exist and entries that are not boards at all are skipped. Once the flag is set, only chains edited after it
 * (by a downgraded build) are taken again. The caller never touches
 * localStorage. `idMap` covers every legacy id main knows, so the renderer
 * can remap its active chain on any run.
 *
 * `setFlag: false` = one chunk of importLegacyChainsChunked (the flag is
 * written once, after the last chunk).
 */
export function importLegacyChains(
  db: LocalSqlDb,
  chains: unknown[],
  ts = Date.now(),
  opts: { setFlag?: boolean } = {},
): LegacyImportResult {
  const flagRow = db.prepare(`SELECT value FROM app_state WHERE key = ?`).all(CHAIN_MIGRATION_FLAG)[0] as
    | { value: string }
    | undefined;
  const since = flagRow ? Number(flagRow.value) || 0 : null;
  const roles = new Map(
    (db.prepare(`SELECT id, role FROM workspaces`).all() as Array<{ id: string; role: string | null }>).map((w) => [
      w.id,
      w.role,
    ]),
  );

  const upsert = db.prepare(
    `INSERT INTO chain_boards (id, workspace_id, name, board, node_count, edge_count, viewport, legacy_id, dirty,
       remote_revision, deleted_at, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, '0', NULL, ?, ?)
     ON CONFLICT(workspace_id, legacy_id) DO UPDATE SET
       name = excluded.name, board = excluded.board, node_count = excluded.node_count, edge_count = excluded.edge_count,
       viewport = COALESCE(excluded.viewport, chain_boards.viewport), dirty = excluded.dirty,
       deleted_at = NULL, updated_at = excluded.updated_at
     WHERE excluded.updated_at > chain_boards.updated_at`,
  );
  const existing = db.prepare(
    `SELECT id, dirty, remote_revision, deleted_at FROM chain_boards WHERE workspace_id = ? AND legacy_id = ?`,
  );

  let imported = 0;
  let updated = 0;
  let skipped = 0;
  let localOnly = 0;
  let incomplete = 0;
  const seen: Array<{ workspaceId: string; legacyId: string }> = [];
  const dirtyWorkspaces = new Set<string>();
  /** workspace → live boards that sync (200 cap), counted once per workspace. */
  const synced = new Map<string, number>();
  db.exec('BEGIN');
  try {
    for (const raw of chains) {
      const parsed = LegacyChainSchema.safeParse(raw);
      if (!parsed.success) {
        skipped++;
        incomplete++;
        continue;
      }
      const c = parsed.data;
      if (!roles.has(c.workspaceId)) {
        skipped++; // orphan: the workspace no longer exists
        continue;
      }
      seen.push({ workspaceId: c.workspaceId, legacyId: c.id });
      const updatedAt = Number(c.updatedAt ?? 0) || 0;
      if (since !== null && updatedAt <= since) continue; // handed over already
      // Repair what is safely repairable (NaN positions, missing ids or
      // lists, numeric strings); only an entry that is not a board is skipped.
      const repaired = repairLegacyBoard(c.board);
      const named = legacyName(c.name);
      let board: CanonicalBoard;
      try {
        if (!repaired) throw new Error('not a board');
        board = uncappedBoard(repaired.board);
      } catch {
        skipped++; // not a board at all
        incomplete++;
        continue;
      }
      const viewer = roles.get(c.workspaceId) === 'VIEWER';
      const before = existing.all(c.workspaceId, c.id)[0] as
        | Pick<ChainBoardRow, 'id' | 'dirty' | 'remote_revision' | 'deleted_at'>
        | undefined;
      // Already counted among the synced boards (and known to the server, maybe).
      const counted = !!before && before.deleted_at == null && !isLocalOnly(before);
      if (counted && !viewer && !fitsCaps(board)) {
        skipped++; // a synced board cannot take content over the caps
        incomplete++;
        continue;
      }
      if (!synced.has(c.workspaceId)) synced.set(c.workspaceId, syncedCount(db, c.workspaceId));
      const slot = counted || synced.get(c.workspaceId)! < CHAIN_BOARDS_MAX_PER_WORKSPACE;
      const syncs = !viewer && fitsCaps(board) && slot;
      const vp = ChainViewport.safeParse((c.board as { viewport?: unknown } | null)?.viewport);
      const r = upsert.run(
        globalThis.crypto.randomUUID(),
        c.workspaceId,
        cleanName(named.name),
        board.json,
        board.nodeCount,
        board.edgeCount,
        vp.success ? JSON.stringify(vp.data) : null,
        c.id,
        syncs ? 1 : 0,
        Number(c.createdAt ?? updatedAt) || ts,
        updatedAt || ts,
      ) as { changes?: number | bigint };
      if (Number(r.changes ?? 0) > 0) {
        if (syncs) {
          dirtyWorkspaces.add(c.workspaceId);
          if (!counted) synced.set(c.workspaceId, synced.get(c.workspaceId)! + 1);
        } else if (!viewer) {
          localOnly++;
        }
        if (before) updated++;
        else imported++;
        if (repaired!.lossy || named.lossy) incomplete++;
      }
    }
    if (opts.setFlag !== false) setMigrationFlag(db, ts);
    db.exec('COMMIT');
  } catch (e) {
    db.exec('ROLLBACK');
    throw e;
  }

  const idMap: Record<string, string> = {};
  for (const s of seen) {
    const row = existing.all(s.workspaceId, s.legacyId)[0] as { id: string } | undefined;
    if (row) idMap[s.legacyId] = row.id;
  }
  return { imported, updated, skipped, localOnly, incomplete, idMap, dirtyWorkspaces: [...dirtyWorkspaces] };
}

function setMigrationFlag(db: LocalSqlDb, ts: number) {
  db.prepare(`INSERT OR REPLACE INTO app_state (key, value) VALUES (?, ?)`).run(CHAIN_MIGRATION_FLAG, String(ts));
}

/** Node budget of one import chunk (one transaction, one synchronous block). */
export const IMPORT_CHUNK_NODES = 1_500;

/** Split by node count so no chunk parses more than ~IMPORT_CHUNK_NODES nodes (at least one chain each). */
export function splitImportChunks(chains: unknown[], budget = IMPORT_CHUNK_NODES): unknown[][] {
  const out: unknown[][] = [];
  let cur: unknown[] = [];
  let nodes = 0;
  for (const c of chains) {
    const n = (c as { board?: { nodes?: unknown } } | null)?.board?.nodes;
    const weight = 1 + (Array.isArray(n) ? n.length : 0);
    if (cur.length > 0 && nodes + weight > budget) {
      out.push(cur);
      cur = [];
      nodes = 0;
    }
    cur.push(c);
    nodes += weight;
  }
  if (cur.length > 0) out.push(cur);
  return out;
}

/**
 * The IPC path: importLegacyChains in chunks, each its own transaction,
 * yielding to the event loop between chunks (one-shot setImmediate, no
 * timer). The flag is written only after the last chunk; a failure leaves
 * the earlier chunks in place (a retry upserts them unchanged) and no flag.
 */
export async function importLegacyChainsChunked(
  db: LocalSqlDb,
  chains: unknown[],
  ts = Date.now(),
  budget = IMPORT_CHUNK_NODES,
): Promise<LegacyImportResult> {
  const total: LegacyImportResult = {
    imported: 0,
    updated: 0,
    skipped: 0,
    localOnly: 0,
    incomplete: 0,
    idMap: {},
    dirtyWorkspaces: [],
  };
  const dirty = new Set<string>();
  const chunks = splitImportChunks(chains, budget);
  for (let i = 0; i < chunks.length; i++) {
    if (i > 0) await new Promise<void>((resolve) => setImmediate(resolve));
    const r = importLegacyChains(db, chunks[i]!, ts, { setFlag: false });
    total.imported += r.imported;
    total.updated += r.updated;
    total.skipped += r.skipped;
    total.localOnly += r.localOnly;
    total.incomplete += r.incomplete;
    Object.assign(total.idMap, r.idMap);
    for (const w of r.dirtyWorkspaces) dirty.add(w);
  }
  setMigrationFlag(db, ts);
  total.dirtyWorkspaces = [...dirty];
  return total;
}
