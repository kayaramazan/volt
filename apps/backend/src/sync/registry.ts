// F3-00: one descriptor per synced table added after F2 (docs/decisions/F3.md).
//
// `collection`, `request`, `environment` and `history` keep their
// hand-written branches in SyncService. Every other SyncTable goes through
// the `default:` branch of upsertRow/deleteRow and the pull loop, driven by
// these descriptors. Adding a type = a Prisma model + one entry below (and
// the matching desktop descriptor in apps/desktop/electron/core/sync/registry.ts).

import type { Prisma } from '@volt/db';
import {
  CHAIN_BOARDS_MAX_PER_WORKSPACE,
  CHAIN_ERRORS,
  ChainBoardWire,
  WorkspaceGlobalsData,
  type SyncRowLimitKey,
  type SyncTable,
} from '@volt/shared';
import type { ZodType } from 'zod';

import { scrubVariables } from './scrub-variables';

type Tx = Prisma.TransactionClient;

/** Columns every registry model has (besides its own payload columns). */
export interface SyncRow {
  id: string;
  workspaceId: string;
  revision: bigint;
  deletedAt: Date | null;
  [col: string]: unknown;
}

/** The Prisma delegate calls the generic path uses. */
export interface SyncModel {
  findUnique(args: { where: { id: string } }): Promise<SyncRow | null>;
  findMany(args: {
    where: { workspaceId: string; revision: { gt: bigint } };
    orderBy: { revision: 'asc' };
  }): Promise<SyncRow[]>;
  upsert(args: {
    where: { id: string };
    create: Record<string, unknown>;
    update: Record<string, unknown>;
  }): Promise<unknown>;
  update(args: { where: { id: string }; data: Record<string, unknown> }): Promise<unknown>;
  count(args: { where: { workspaceId: string; deletedAt: null } }): Promise<number>;
}

export interface ServerSyncDescriptor {
  table: SyncTable;
  /** The Prisma delegate inside a transaction (or the client for pulls). */
  model(tx: Tx): SyncModel;
  /** Wire payload schema from @volt/shared, size caps included. */
  parse: ZodType<Record<string, unknown>>;
  /** Parsed payload -> columns. Absent fields keep `existing`. Scrubs secrets. */
  toData(d: Record<string, unknown>, existing?: SyncRow | null): Record<string, unknown>;
  /** Row -> pull payload. */
  toWire(row: SyncRow): Record<string, unknown>;
  /** Extra rowId constraint (globals: rowId must equal the workspace id). */
  rowIdRule?(rowId: string, workspaceId: string): boolean;
  /** F8-03: plan limit on live rows per workspace (EntitlementService). */
  planLimit?: SyncRowLimitKey;
  /** Technical ceiling on live rows per workspace (the plan limit never
   *  exceeds it) and the 400 SYNC_ROW_LIMIT message for older desktops. */
  maxLivePerWorkspace?: { max: number; message(max: number): string };
}

/** F3-01: one row per workspace; values of secret variables never stored. */
export const globalsDescriptor: ServerSyncDescriptor = {
  table: 'globals',
  model: (tx) => tx.workspaceGlobals as unknown as SyncModel,
  parse: WorkspaceGlobalsData as unknown as ZodType<Record<string, unknown>>,
  toData: (d, existing) => ({
    variables: scrubVariables(d.variables ?? existing?.variables ?? []) as object,
  }),
  toWire: (row) => ({ id: row.id, variables: row.variables }),
  rowIdRule: (rowId, workspaceId) => rowId === workspaceId,
};

const EMPTY_BOARD = { nodes: [], edges: [], stopOnFailure: true, failOnHttpError: true };

/**
 * F3-02: one row per chain board, whole-board last-write-wins (an overwrite
 * lands in conflict_log through the generic path). The payload schema caps
 * the board at 512 KB / 300 nodes; viewport is never part of it. At most
 * 200 live boards per workspace (a push that would add the 201st is a 400).
 */
export const chainBoardDescriptor: ServerSyncDescriptor = {
  table: 'chain_board',
  model: (tx) => tx.chainBoard as unknown as SyncModel,
  parse: ChainBoardWire as unknown as ZodType<Record<string, unknown>>,
  toData: (d, existing) => ({
    name: (d.name as string | undefined) ?? (existing?.name as string | undefined) ?? 'Untitled chain',
    board: (d.board ?? existing?.board ?? EMPTY_BOARD) as object,
    // UI-NAV-01: absent keeps the stored group (older clients never send it), null clears it.
    folder: d.folder === undefined ? ((existing?.folder as string | null | undefined) ?? null) : (d.folder as string | null),
  }),
  toWire: (row) => ({ id: row.id, name: row.name, board: row.board, folder: row.folder ?? null }),
  planLimit: 'chainBoardsPerWorkspace',
  maxLivePerWorkspace: {
    max: CHAIN_BOARDS_MAX_PER_WORKSPACE,
    message: (max) => `${CHAIN_ERRORS.limit}: This workspace has the maximum of ${max} chains.`,
  },
};

export const SERVER_SYNC_REGISTRY: readonly ServerSyncDescriptor[] = [globalsDescriptor, chainBoardDescriptor];

export function serverDescriptorFor(table: string): ServerSyncDescriptor | undefined {
  return SERVER_SYNC_REGISTRY.find((d) => d.table === table);
}
