import { z } from 'zod';

// ─────────────────────────────────────────────────────────
// F3-02: request-chain boards (docs/decisions/F3.md, "F3-02").
//
// One synced row per board. The wire/persisted board holds the graph and the
// two run settings; pan/zoom (`viewport`), the active chain and run results
// stay on the device and are not part of this schema.
// ─────────────────────────────────────────────────────────

/** Board wire JSON cap (a board always fits a 1 MB push chunk, alone if needed). */
export const CHAIN_BOARD_MAX_BYTES = 512 * 1024;
export const CHAIN_BOARD_MAX_NODES = 300;
/** Live (not deleted) boards per workspace; enforced in main (create, restore) and on the server (push). */
export const CHAIN_BOARDS_MAX_PER_WORKSPACE = 200;
export const CHAIN_NAME_MAX = 200;
/** UI-NAV-01: longest group ("folder") name of a chain. */
export const CHAIN_FOLDER_MAX = 100;

/** Error code prefixes main raises on chain writes (renderer matches on them). */
export const CHAIN_ERRORS = {
  stale: 'CHAIN_STALE',
  tooLarge: 'CHAIN_BOARD_TOO_LARGE',
  limit: 'CHAIN_LIMIT',
  notFound: 'CHAIN_NOT_FOUND',
} as const;

const jsonBytes = (v: unknown) => new TextEncoder().encode(JSON.stringify(v)).length;

export const ChainExtractRule = z.object({
  id: z.string().max(100),
  /** Dot/bracket JSON path into the response body. */
  path: z.string().max(2000),
  /** Global variable the value is written to. */
  variable: z.string().max(500),
});

/** A params / headers row, same shape the request editor stores. */
export const ChainOverrideRow = z.object({
  id: z.string().max(100),
  key: z.string(),
  value: z.string(),
  enabled: z.boolean().optional(),
  description: z.string().optional(),
  kind: z.enum(['text', 'file']).optional(),
});

/** Chain-only data for one node; a missing field uses the saved request. */
export const ChainNodeOverrides = z.object({
  queryParams: z.array(ChainOverrideRow).optional(),
  headers: z.array(ChainOverrideRow).optional(),
  /** Same shape as a saved request's body. */
  body: z.object({ type: z.string() }).passthrough().optional(),
});

export const ChainNodeSchema = z.object({
  id: z.string().max(100),
  requestId: z.string().max(100),
  x: z.number().finite(),
  y: z.number().finite(),
  extracts: z.array(ChainExtractRule).max(100),
  overrides: ChainNodeOverrides.optional(),
});

export const ChainEdgeSchema = z.object({
  id: z.string().max(100),
  source: z.string().max(100),
  target: z.string().max(100),
});

/**
 * Board shape without the caps. Only main's legacy hand-over uses it on its
 * own: a pre-F3-02 board over the caps is kept as a local copy, never synced.
 * Boards of builds older than the run settings lack the two flags: they
 * default to true (the old store's defaults).
 */
export const ChainBoardShape = z.object({
  nodes: z.array(ChainNodeSchema),
  edges: z.array(ChainEdgeSchema),
  stopOnFailure: z.boolean().default(true),
  failOnHttpError: z.boolean().default(true),
});

/** The synced board: graph + run settings (no viewport). */
export const ChainBoardData = ChainBoardShape.extend({
  nodes: z.array(ChainNodeSchema).max(CHAIN_BOARD_MAX_NODES, {
    message: `A chain can have at most ${CHAIN_BOARD_MAX_NODES} nodes.`,
  }),
  edges: z.array(ChainEdgeSchema).max(CHAIN_BOARD_MAX_NODES * 4),
}).refine((b) => jsonBytes(b) <= CHAIN_BOARD_MAX_BYTES, {
  message: `A chain is larger than ${CHAIN_BOARD_MAX_BYTES / 1024} KB.`,
});
export type ChainBoardData = z.infer<typeof ChainBoardData>;

/** Local-only pan/zoom of a board. */
export const ChainViewport = z.object({ x: z.number().finite(), y: z.number().finite(), zoom: z.number().finite() });
export type ChainViewport = z.infer<typeof ChainViewport>;

export const ChainName = z.string().trim().min(1).max(CHAIN_NAME_MAX);

/** One-level group name (no nesting). Groups are implicit: they exist while a live chain has the name. */
export const ChainFolder = z.string().trim().min(1).max(CHAIN_FOLDER_MAX);

/**
 * Wire payload of a `chain_board` upsert: `{ id, name, board, folder }`. Absent
 * fields keep the stored value (server `toData`); `folder: null` clears it.
 */
export const ChainBoardWire = z.object({
  id: z.string().uuid().optional(),
  name: ChainName.optional(),
  board: ChainBoardData.optional(),
  folder: ChainFolder.nullable().optional(),
});
export type ChainBoardWire = z.infer<typeof ChainBoardWire>;

/** What `chain:list` returns per board (summaries only, never the graph). */
export const ChainSummarySchema = z.object({
  id: z.string(),
  workspaceId: z.string(),
  name: z.string(),
  updatedAt: z.number().int(),
  nodeCount: z.number().int(),
  edgeCount: z.number().int(),
  /** Group name; null or absent = ungrouped. */
  folder: z.string().nullable().optional(),
  /** Kept on this device only (over the caps, or refused by the server's 200 cap); not synced. */
  localOnly: z.boolean().optional(),
});
export type ChainSummary = z.infer<typeof ChainSummarySchema>;

/**
 * One chain of the pre-F3-02 renderer store (localStorage
 * `volt:chain-boards`), as handed to `chain:importLegacy`. Validated per
 * chain in main; an invalid chain is skipped, never half-written.
 */
export const LegacyChainSchema = z.object({
  id: z.string().min(1).max(200),
  workspaceId: z.string().min(1).max(100),
  /** Repaired in main (a number becomes text, anything else a default name). */
  name: z.unknown(),
  createdAt: z.number().optional(),
  updatedAt: z.number().optional(),
  board: z.unknown(),
});
export type LegacyChain = z.infer<typeof LegacyChainSchema>;
