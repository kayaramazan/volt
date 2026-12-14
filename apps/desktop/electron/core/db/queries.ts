// High-level DB queries used by IPC handlers.
//
// Every mutation sets `dirty = 1` and `updatedAt = now` so the sync engine
// can pick up changes via a single query: WHERE dirty = 1.
//
// Reads return rows with JSON fields already parsed.

import { and, asc, desc, eq, gt, isNull, like, or, sql } from 'drizzle-orm';
import type { MockDefinition, SyncRefusedRow, SyncTable, WorkspaceAccount } from '@volt/shared';

import { getDb } from './connection';
import {
  HISTORY_BODY_CLEANUP_FLAG,
  bodyForHistory,
  createPruneCounter,
  pruneHistoryBodies,
  runHistoryBodyCleanup,
} from './history-body';
import { discardLocalChangesTx, ignoreReadOnly, type WorkspaceRoleValue } from './readonly';
import {
  effectiveGlobals,
  globalsView,
  readWorkspaceGlobals,
  saveWorkspaceGlobals,
  setLocalGlobal,
} from './globals';
import { ackDoc, applyPulledDoc, countDeviceOnlyDocs, countDirtyDocs, listDirtyDocs, parkDoc } from '../sync/registry';
import {
  ackRefusedMocks,
  applyRefusals,
  clearRefusals,
  countDeviceOnlyRequests,
  readAccount,
  readRefusals,
  refusedMocksCaps,
  writeAccount,
  type PlanRefusals,
} from '../sync/plan';
import {
  ackMocksPending,
  applyMocksBackfill as applyMocksBackfillRaw,
  assertMocksEdit,
  countDeviceOnlyMocks,
  listEnabledMocks as listEnabledMocksRaw,
  planPulledMocks,
  invalidateMockRoutes,
  readMocksPending as readMocksPendingRaw,
  seedMocksPending as seedMocksPendingRaw,
  writeMocksPending,
  type MocksPending,
} from './mocks-sync';
import {
  createChainBoard,
  deleteChainBoard,
  getChainBoard,
  importLegacyChainsChunked,
  listChainBoards,
  restoreChainBoard,
  saveChainBoard,
  setChainBoardFolder,
  setChainViewport,
} from './chain-boards';
import {
  applyLocalPlan,
  applyScriptEnvWrites,
  copyCollectionLocalValues,
  deleteLocalValuesFor,
  planLocalWrite,
  preserveLocalOnPull,
  readLocalValues,
  withLocalValues,
  type LocalScope,
  type VariableRow,
} from './variable-local';
import {
  changedGroups,
  editedAtFrom,
  nextDirtyFields,
  overlapValues,
  parseDirtyFields,
  planRequestMerge,
  rebaseDirtyFields,
  serializeDirtyFields,
  type RequestCols,
  type RequestFieldGroup,
} from './request-merge';
import { parseEditors, encodeEditors } from '../../../src/lib/folder-acl';
import { parseForkId } from './fork-column';
import { SERVER_VERSION_STATE_KEY, applyEditorsBackfill, folderAclHonoured } from './folder-acl';
import {
  apiRequests,
  collections,
  conflictLog,
  environments,
  historyEntries,
  workspaces,
} from './schema';

const now = () => Date.now();
const uuid = () =>
  // RFC 4122 v4 — nanoid alphabet would be too short, we want canonical hex form
  // because backend Prisma stores as @db.Uuid.
  crypto.randomUUID();

// ─────────────────────────────────────────────────────────
// Workspaces
// ─────────────────────────────────────────────────────────

export function createWorkspace(input: {
  name: string;
  localOnly?: boolean;
  ownerUserId?: string | null;
  ownerTeamId?: string | null;
  /** Optional explicit id (used to match a backend-created cloud workspace). */
  id?: string;
}) {
  const db = getDb();
  const id = input.id ?? uuid();
  const ts = now();
  db.insert(workspaces)
    .values({
      id,
      name: input.name,
      localOnly: input.localOnly ?? true,
      ownerUserId: input.ownerUserId ?? null,
      ownerTeamId: input.ownerTeamId ?? null,
      remoteRevision: '0',
      dirty: !(input.localOnly ?? true), // mark dirty for sync if cloud workspace
      activeEnvironmentId: null,
      createdAt: ts,
      updatedAt: ts,
    })
    .run();
  return getWorkspace(id);
}

export function listWorkspaces() {
  return getDb().select().from(workspaces).all();
}

export function getWorkspace(id: string) {
  return getDb().select().from(workspaces).where(eq(workspaces.id, id)).get();
}

export function renameWorkspace(id: string, name: string) {
  getDb()
    .update(workspaces)
    .set({ name, dirty: true, updatedAt: now() })
    .where(eq(workspaces.id, id))
    .run();
  return getWorkspace(id);
}

/**
 * Apply workspace metadata that changed on the server (rename by a teammate,
 * moved to a team, access lost). Does NOT mark the row dirty — this is the
 * server's state, not a local edit.
 */
export function updateWorkspaceFromRemote(
  id: string,
  patch: { name?: string; ownerTeamId?: string | null; ownerUserId?: string | null; localOnly?: boolean },
) {
  const set: Record<string, unknown> = { updatedAt: now() };
  if (patch.name !== undefined) set.name = patch.name;
  if (patch.ownerTeamId !== undefined) set.ownerTeamId = patch.ownerTeamId;
  if (patch.ownerUserId !== undefined) set.ownerUserId = patch.ownerUserId;
  if (patch.localOnly !== undefined) set.localOnly = patch.localOnly;
  else set.localOnly = false;
  getDb().update(workspaces).set(set).where(eq(workspaces.id, id)).run();
  return getWorkspace(id);
}

/** Tables whose rows carry `remote_revision` ('0' = the server never saw the row). */
const SYNCED_ROW_TABLES = ['collections', 'api_requests', 'environments', 'workspace_globals', 'chain_boards'] as const;

/**
 * True when neither the workspace nor any of its rows has ever been on the
 * server. Only such a workspace can be uploaded with "Sync this workspace":
 * an offline copy of a workspace this account lost access to still holds row
 * ids that live in that other workspace on the server, which refuses them.
 */
export function isNeverSyncedWorkspace(id: string): boolean {
  const ws = getWorkspace(id);
  if (!ws || ws.remoteRevision !== '0') return false;
  const db = getRawDb();
  return SYNCED_ROW_TABLES.every((table) => {
    const row = db
      .prepare(`SELECT 1 AS x FROM ${table} WHERE workspace_id = ? AND remote_revision <> '0' LIMIT 1`)
      .all(id)[0];
    return row === undefined;
  });
}

/**
 * "Sync this workspace": a workspace created while signed out becomes this
 * account's synced personal workspace. The caller has registered it on the
 * server under the same id. Every live collection, request and environment is
 * marked dirty as a whole row (no field list: the server has none of them), so
 * the next push uploads them. Registry rows (globals, chain boards) were
 * already written dirty, except boards kept on this device for their size,
 * which stay that way. Tombstones are dropped: the server never had those rows.
 */
export function promoteWorkspaceToCloud(id: string, ownerUserId: string) {
  const ts = now();
  getDb().transaction((tx) => {
    tx.update(workspaces)
      .set({ localOnly: false, ownerUserId, ownerTeamId: null, dirty: true, updatedAt: ts })
      .where(eq(workspaces.id, id))
      .run();
    tx.delete(apiRequests).where(and(eq(apiRequests.workspaceId, id), sql`${apiRequests.deletedAt} IS NOT NULL`)).run();
    tx.delete(collections).where(and(eq(collections.workspaceId, id), sql`${collections.deletedAt} IS NOT NULL`)).run();
    tx.delete(environments).where(and(eq(environments.workspaceId, id), sql`${environments.deletedAt} IS NOT NULL`)).run();
    tx.update(collections).set({ dirty: true }).where(eq(collections.workspaceId, id)).run();
    tx.update(apiRequests).set({ dirty: true, dirtyFields: null }).where(eq(apiRequests.workspaceId, id)).run();
    tx.update(environments).set({ dirty: true }).where(eq(environments.workspaceId, id)).run();
  });
  invalidateMockRoutes(); // dropped collection tombstones may have held mocks
  return getWorkspace(id);
}

export function deleteWorkspaceLocal(id: string) {
  // Hard delete locally — cascade clears child rows.
  // For cloud workspaces, the sync engine will issue a server-side soft delete
  // before this is called (separate flow).
  getDb().transaction(() => {
    // F1-04: the local-values table has no FK, so drop this workspace's rows here.
    const raw = getRawDb();
    const ids = (table: 'environments' | 'collections') =>
      (raw.prepare(`SELECT id FROM ${table} WHERE workspace_id = ?`).all(id) as Array<{ id: string }>).map(
        (r) => r.id,
      );
    deleteLocalValuesFor(raw, 'environment', ids('environments'));
    const collectionIds = ids('collections');
    deleteLocalValuesFor(raw, 'collection', collectionIds);
    // F3-03: this workspace's ids in the pending mocks merge.
    ackMocksPending(raw, collectionIds);
    // F3-01: this device's globals of the workspace (the shared row cascades).
    deleteLocalValuesFor(raw, 'global', [id]);
    raw.prepare('DELETE FROM app_state WHERE key = ?').run(`sync.backfill.${id}`);
    getDb().delete(workspaces).where(eq(workspaces.id, id)).run();
  });
  invalidateMockRoutes();
}

export function setActiveEnvironment(workspaceId: string, environmentId: string | null) {
  // activeEnvironmentId is NOT synced — purely local user preference.
  getDb()
    .update(workspaces)
    .set({ activeEnvironmentId: environmentId, updatedAt: now() })
    .where(eq(workspaces.id, workspaceId))
    .run();
}

export function getActiveEnvironment(workspaceId: string): string | null {
  const ws = getWorkspace(workspaceId);
  return ws?.activeEnvironmentId ?? null;
}

// ─────────────────────────────────────────────────────────
// Collections
// ─────────────────────────────────────────────────────────

export function createCollection(input: {
  workspaceId: string;
  parentId: string | null;
  name: string;
  description?: string;
  auth?: unknown;
  headers?: unknown;
}) {
  const id = uuid();
  const ts = now();
  // Append after the current siblings (Postman behaviour). sortOrder 0 would
  // jump a new folder to the top of a reordered list.
  const maxSibling = getDb()
    .select({ m: sql<number | null>`max(${collections.sortOrder})` })
    .from(collections)
    .where(
      and(
        eq(collections.workspaceId, input.workspaceId),
        input.parentId === null ? isNull(collections.parentId) : eq(collections.parentId, input.parentId),
        isNull(collections.deletedAt),
      ),
    )
    .get();
  getDb()
    .insert(collections)
    .values({
      id,
      workspaceId: input.workspaceId,
      parentId: input.parentId,
      name: input.name,
      description: input.description ?? '',
      sortOrder: (maxSibling?.m ?? -1) + 1,
      variables: '[]',
      auth: JSON.stringify(input.auth ?? { type: 'inherit' }),
      headers: JSON.stringify(input.headers ?? []),
      dirty: true,
      remoteRevision: '0',
      deletedAt: null,
      createdAt: ts,
      updatedAt: ts,
    })
    .run();
  markWorkspaceDirty(input.workspaceId);
  return getCollection(id);
}

export function getCollection(id: string) {
  const row = getDb().select().from(collections).where(eq(collections.id, id)).get();
  return row ? withLocal('collection', [parseCollection(row, folderAclHonoured(getState(SERVER_VERSION_STATE_KEY)))])[0]! : null;
}

export function listCollections(workspaceId: string) {
  const rows = getDb()
    .select()
    .from(collections)
    .where(and(eq(collections.workspaceId, workspaceId), isNull(collections.deletedAt)))
    .orderBy(asc(collections.sortOrder), asc(collections.name))
    .all();
  const aclOn = folderAclHonoured(getState(SERVER_VERSION_STATE_KEY));
  return withLocal('collection', rows.map((r) => parseCollection(r, aclOn)));
}

export function updateCollection(
  id: string,
  patch: {
    name?: string;
    parentId?: string | null;
    description?: string;
    sortOrder?: number;
    variables?: unknown;
    mocks?: unknown;
    auth?: unknown;
    headers?: unknown;
  },
) {
  const existing = getDb().select().from(collections).where(eq(collections.id, id)).get();
  if (!existing) return null;
  // F3-03: refuse an edit that would grow mocks past the sync caps.
  if (patch.mocks !== undefined) assertMocksEdit(patch.mocks, existing.mocks);

  const next = {
    name: patch.name ?? existing.name,
    parentId: patch.parentId === undefined ? existing.parentId : patch.parentId,
    description: patch.description ?? existing.description,
    sortOrder: patch.sortOrder ?? existing.sortOrder,
    variables: existing.variables,
    mocks: patch.mocks !== undefined ? JSON.stringify(patch.mocks) : existing.mocks,
    auth: patch.auth !== undefined ? JSON.stringify(patch.auth) : existing.auth,
    headers: patch.headers !== undefined ? JSON.stringify(patch.headers) : existing.headers,
  };
  // F1-04: secret values and `localValue` go to the local table only.
  const local = planLocalWrite(getRawDb(), 'collection', id, existing.variables, patch.variables);
  if (local) next.variables = local.json;
  const unchanged =
    next.name === existing.name &&
    next.parentId === existing.parentId &&
    next.description === existing.description &&
    next.sortOrder === existing.sortOrder &&
    next.mocks === existing.mocks &&
    next.auth === existing.auth &&
    next.headers === existing.headers &&
    (!local || local.sameShared);
  getDb().transaction(() => {
    if (local) applyLocalPlan(getRawDb(), 'collection', id, local.plan);
    // Only this device's values changed: leave the synced row alone (no dirty,
    // no push; allowed in viewer workspaces).
    if (unchanged) return;
    getDb()
      .update(collections)
      .set({ ...next, dirty: true, updatedAt: now() })
      .where(eq(collections.id, id))
      .run();
  });
  if (!unchanged) {
    markWorkspaceDirty(existing.workspaceId);
    invalidateMockRoutes(); // F3-03: mocks (or the row) may have changed
  }
  return getCollection(id);
}

export function softDeleteCollection(id: string) {
  const existing = getDb().select().from(collections).where(eq(collections.id, id)).get();
  if (!existing) return;
  // Cascade to every descendant folder and the requests inside them.
  // Without this the children stay "alive" (listed by apiRequest:list,
  // searchable, syncable) while being unreachable from the tree.
  const ids = collectDescendantCollectionIds(existing.workspaceId, id);
  const ts = now();
  getDb().transaction((tx) => {
    for (const cid of ids) {
      tx.update(collections)
        .set({ deletedAt: ts, dirty: true, updatedAt: ts })
        .where(and(eq(collections.id, cid), isNull(collections.deletedAt)))
        .run();
      tx.update(apiRequests)
        .set({ deletedAt: ts, dirty: true, dirtyFields: null, updatedAt: ts })
        .where(and(eq(apiRequests.collectionId, cid), isNull(apiRequests.deletedAt)))
        .run();
    }
  });
  markWorkspaceDirty(existing.workspaceId);
  invalidateMockRoutes();
}

/** `rootId` plus every live collection nested under it, depth-first. */
function collectDescendantCollectionIds(workspaceId: string, rootId: string): string[] {
  const all = getDb()
    .select({ id: collections.id, parentId: collections.parentId })
    .from(collections)
    .where(and(eq(collections.workspaceId, workspaceId), isNull(collections.deletedAt)))
    .all();
  const byParent = new Map<string | null, string[]>();
  for (const c of all) {
    const key = c.parentId ?? null;
    if (!byParent.has(key)) byParent.set(key, []);
    byParent.get(key)!.push(c.id);
  }
  const out: string[] = [];
  const seen = new Set<string>();
  const stack = [rootId];
  while (stack.length) {
    const cur = stack.pop()!;
    if (seen.has(cur)) continue;
    seen.add(cur);
    out.push(cur);
    for (const child of byParent.get(cur) ?? []) stack.push(child);
  }
  return out;
}

// ─────────────────────────────────────────────────────────
// Requests
// ─────────────────────────────────────────────────────────

export function createRequest(input: {
  workspaceId: string;
  collectionId: string | null;
  name: string;
  method: string;
  url: string;
  headers?: unknown;
  queryParams?: unknown;
  pathVariables?: unknown;
  bodyType?: string;
  body?: unknown;
  auth?: unknown;
  preRequestScript?: string;
  postResponseScript?: string;
  description?: string;
  examples?: unknown;
  sortOrder?: number;
  /** Explicit id (used by duplicate). */
  id?: string;
}) {
  const id = input.id ?? uuid();
  const ts = now();
  // Default to "append after siblings" so a new request lands at the bottom
  // of its folder instead of jumping to the top of a reordered list.
  let sortOrder = input.sortOrder;
  if (sortOrder === undefined) {
    const maxSibling = getDb()
      .select({ m: sql<number | null>`max(${apiRequests.sortOrder})` })
      .from(apiRequests)
      .where(
        and(
          eq(apiRequests.workspaceId, input.workspaceId),
          input.collectionId === null
            ? isNull(apiRequests.collectionId)
            : eq(apiRequests.collectionId, input.collectionId),
          isNull(apiRequests.deletedAt),
        ),
      )
      .get();
    sortOrder = (maxSibling?.m ?? -1) + 1;
  }
  getDb()
    .insert(apiRequests)
    .values({
      id,
      workspaceId: input.workspaceId,
      collectionId: input.collectionId,
      name: input.name,
      method: input.method,
      url: input.url,
      headers: JSON.stringify(input.headers ?? []),
      queryParams: JSON.stringify(input.queryParams ?? []),
      pathVariables: JSON.stringify(input.pathVariables ?? []),
      bodyType: input.bodyType ?? 'none',
      body: JSON.stringify(input.body ?? { type: 'none' }),
      auth: JSON.stringify(input.auth ?? { type: 'inherit' }), // new requests follow their folder
      preRequestScript: input.preRequestScript ?? '',
      postResponseScript: input.postResponseScript ?? '',
      description: input.description ?? '',
      examples: JSON.stringify(input.examples ?? []),
      sortOrder,
      dirty: true,
      remoteRevision: '0',
      deletedAt: null,
      createdAt: ts,
      updatedAt: ts,
    })
    .run();
  markWorkspaceDirty(input.workspaceId);
  return getRequest(id);
}

export function getRequest(id: string) {
  const row = getDb().select().from(apiRequests).where(eq(apiRequests.id, id)).get();
  return row ? parseRequest(row) : null;
}

export function listRequests(workspaceId: string, collectionId?: string | null) {
  const conditions = [eq(apiRequests.workspaceId, workspaceId), isNull(apiRequests.deletedAt)];
  if (collectionId !== undefined) {
    conditions.push(
      collectionId === null
        ? isNull(apiRequests.collectionId)
        : eq(apiRequests.collectionId, collectionId),
    );
  }
  const rows = getDb()
    .select()
    .from(apiRequests)
    .where(and(...conditions))
    .orderBy(asc(apiRequests.sortOrder), asc(apiRequests.name))
    .all();
  return rows.map(parseRequest);
}

export function updateRequest(
  id: string,
  patch: Partial<{
    name: string;
    collectionId: string | null;
    method: string;
    url: string;
    headers: unknown;
    queryParams: unknown;
    pathVariables: unknown;
    bodyType: string;
    body: unknown;
    auth: unknown;
    preRequestScript: string;
    postResponseScript: string;
    description: string;
    examples: unknown;
    sortOrder: number;
  }>,
) {
  const existing = getDb().select().from(apiRequests).where(eq(apiRequests.id, id)).get();
  if (!existing) return null;

  const next = {
    name: patch.name ?? existing.name,
    collectionId: patch.collectionId === undefined ? existing.collectionId : patch.collectionId,
    method: patch.method ?? existing.method,
    url: patch.url ?? existing.url,
    headers: patch.headers !== undefined ? JSON.stringify(patch.headers) : existing.headers,
    queryParams:
      patch.queryParams !== undefined ? JSON.stringify(patch.queryParams) : existing.queryParams,
    pathVariables:
      patch.pathVariables !== undefined
        ? JSON.stringify(patch.pathVariables)
        : existing.pathVariables,
    bodyType: patch.bodyType ?? existing.bodyType,
    body: patch.body !== undefined ? JSON.stringify(patch.body) : existing.body,
    auth: patch.auth !== undefined ? JSON.stringify(patch.auth) : existing.auth,
    preRequestScript: patch.preRequestScript ?? existing.preRequestScript,
    postResponseScript: patch.postResponseScript ?? existing.postResponseScript,
    description: patch.description ?? existing.description,
    examples: patch.examples !== undefined ? JSON.stringify(patch.examples) : existing.examples,
    sortOrder: patch.sortOrder ?? existing.sortOrder,
  };
  // F4-04: the renderer sends full patches, so only groups whose value really
  // changed are recorded. A move (folder or order) is not merged: whole row.
  const moved = next.collectionId !== existing.collectionId || next.sortOrder !== existing.sortOrder;
  const dirtyFields = moved
    ? null
    : nextDirtyFields(
        existing.dirty,
        parseDirtyFields(existing.dirtyFields),
        existing,
        changedGroups(existing, next),
      );

  getDb()
    .update(apiRequests)
    .set({
      ...next,
      dirtyFields: serializeDirtyFields(dirtyFields),
      dirty: true,
      updatedAt: now(),
    })
    .where(eq(apiRequests.id, id))
    .run();
  markWorkspaceDirty(existing.workspaceId);
  return getRequest(id);
}

export function softDeleteRequest(id: string) {
  const existing = getDb().select().from(apiRequests).where(eq(apiRequests.id, id)).get();
  if (!existing) return;
  getDb()
    .update(apiRequests)
    .set({ deletedAt: now(), dirty: true, dirtyFields: null, updatedAt: now() })
    .where(eq(apiRequests.id, id))
    .run();
  markWorkspaceDirty(existing.workspaceId);
}

/**
 * Deep-copy a collection: the folder itself, every nested sub-folder and
 * every request (with examples/scripts/docs). The copy is placed right after
 * the source among its siblings and named "<name> (copy)". Returns the new
 * root collection, or null if the source doesn't exist.
 */
export function duplicateCollection(sourceId: string) {
  const db = getDb();
  const source = db.select().from(collections).where(eq(collections.id, sourceId)).get();
  if (!source || source.deletedAt) return null;
  const ts = now();
  const newRootId = uuid();

  db.transaction((tx) => {
    // Make room right after the source so the copy sits next to it.
    tx.update(collections)
      .set({ sortOrder: sql`${collections.sortOrder} + 1`, dirty: true, updatedAt: ts })
      .where(
        and(
          eq(collections.workspaceId, source.workspaceId),
          source.parentId === null
            ? isNull(collections.parentId)
            : eq(collections.parentId, source.parentId),
          isNull(collections.deletedAt),
          gt(collections.sortOrder, source.sortOrder),
        ),
      )
      .run();

    const copyTree = (fromId: string, toId: string, toParentId: string | null, nameSuffix: string) => {
      const row = tx.select().from(collections).where(eq(collections.id, fromId)).get();
      if (!row) return;
      tx.insert(collections)
        .values({
          id: toId,
          workspaceId: row.workspaceId,
          parentId: toParentId,
          name: `${row.name}${nameSuffix}`,
          description: row.description,
          sortOrder: fromId === sourceId ? row.sortOrder + 1 : row.sortOrder,
          variables: row.variables,
          mocks: row.mocks,
          auth: row.auth,
          headers: row.headers,
          dirty: true,
          remoteRevision: '0',
          updatedBy: null,
          updatedByName: null,
          editedAt: null,
          deletedAt: null,
          createdAt: ts,
          updatedAt: ts,
        })
        .run();
      // Secret values live only in variable_local_values (never synced): carry
      // them to the copy so its secrets don't blank out on first save. The raw
      // handle shares the transaction's connection.
      copyCollectionLocalValues(getRawDb(), fromId, toId, ts);

      const reqs = tx
        .select()
        .from(apiRequests)
        .where(and(eq(apiRequests.collectionId, fromId), isNull(apiRequests.deletedAt)))
        .all();
      for (const r of reqs) {
        tx.insert(apiRequests)
          .values({
            ...r,
            id: uuid(),
            collectionId: toId,
            dirty: true,
            dirtyFields: null,
            updatedBy: null,
            updatedByName: null,
            editedAt: null,
            remoteRevision: '0',
            deletedAt: null,
            createdAt: ts,
            updatedAt: ts,
          })
          .run();
      }

      const children = tx
        .select({ id: collections.id })
        .from(collections)
        .where(and(eq(collections.parentId, fromId), isNull(collections.deletedAt)))
        .all();
      for (const child of children) copyTree(child.id, uuid(), toId, '');
    };

    copyTree(sourceId, newRootId, source.parentId, ' (copy)');
  });

  markWorkspaceDirty(source.workspaceId);
  invalidateMockRoutes(); // the copies carry the source's mocks
  return getCollection(newRootId);
}

// ─────────────────────────────────────────────────────────
// Environments
// ─────────────────────────────────────────────────────────

export function createEnvironment(input: { workspaceId: string; name: string }) {
  const id = uuid();
  const ts = now();
  getDb()
    .insert(environments)
    .values({
      id,
      workspaceId: input.workspaceId,
      name: input.name,
      sortOrder: 0,
      variables: '[]',
      dirty: true,
      remoteRevision: '0',
      deletedAt: null,
      createdAt: ts,
      updatedAt: ts,
    })
    .run();
  markWorkspaceDirty(input.workspaceId);
  return getEnvironment(id);
}

export function getEnvironment(id: string) {
  const row = getDb().select().from(environments).where(eq(environments.id, id)).get();
  return row ? withLocal('environment', [parseEnvironment(row)])[0]! : null;
}

export function listEnvironments(workspaceId: string) {
  const rows = getDb()
    .select()
    .from(environments)
    .where(and(eq(environments.workspaceId, workspaceId), isNull(environments.deletedAt)))
    .orderBy(asc(environments.sortOrder), asc(environments.name))
    .all();
  return withLocal('environment', rows.map(parseEnvironment));
}

export function updateEnvironment(
  id: string,
  patch: Partial<{ name: string; sortOrder: number; variables: unknown }>,
) {
  const existing = getDb().select().from(environments).where(eq(environments.id, id)).get();
  if (!existing) return null;

  const next = {
    name: patch.name ?? existing.name,
    sortOrder: patch.sortOrder ?? existing.sortOrder,
    variables: existing.variables,
  };
  // F1-04: secret values and `localValue` go to the local table only.
  const local = planLocalWrite(getRawDb(), 'environment', id, existing.variables, patch.variables);
  if (local) next.variables = local.json;
  const unchanged =
    next.name === existing.name && next.sortOrder === existing.sortOrder && (!local || local.sameShared);
  getDb().transaction(() => {
    if (local) applyLocalPlan(getRawDb(), 'environment', id, local.plan);
    // Only this device's values changed: leave the synced row alone (no dirty,
    // no push; allowed in viewer workspaces).
    if (unchanged) return;
    getDb()
      .update(environments)
      .set({ ...next, dirty: true, updatedAt: now() })
      .where(eq(environments.id, id))
      .run();
  });
  if (!unchanged) markWorkspaceDirty(existing.workspaceId);
  return getEnvironment(id);
}

/**
 * F1-04: persist a script's pm.environment.set/unset. Values go to the local
 * table; the synced row is written only when a key is created, removed or
 * re-enabled. In a viewer workspace that row write is refused by the
 * read-only trigger and only the local values are kept. Returns true when the
 * synced row changed (the caller notifies the sync engine).
 */
export function applyScriptEnvChanges(environmentId: string, changes: Record<string, string | null>): boolean {
  const existing = getDb().select().from(environments).where(eq(environments.id, environmentId)).get();
  if (!existing) return false;
  if (applyScriptEnvWrites(getRawDb(), environmentId, changes, now()) !== 'shared') return false;
  markWorkspaceDirty(existing.workspaceId);
  return true;
}

export function softDeleteEnvironment(id: string) {
  const existing = getDb().select().from(environments).where(eq(environments.id, id)).get();
  if (!existing) return;
  getDb()
    .update(environments)
    .set({ deletedAt: now(), dirty: true, updatedAt: now() })
    .where(eq(environments.id, id))
    .run();
  markWorkspaceDirty(existing.workspaceId);
}

// ─────────────────────────────────────────────────────────
// History
// ─────────────────────────────────────────────────────────

export function recordHistory(input: {
  workspaceId: string;
  requestId: string | null;
  method: string;
  url: string;
  requestSnapshot: object;
  statusCode: number | null;
  responseHeaders: [string, string][] | null;
  responseBody: Buffer | null;
  responseSizeBytes: number | null;
  id?: string;
  responseContentType: string | null;
  startedAt: number;
  durationMs: number;
  errorCode: string | null;
}) {
  // Callers may pass the responseId they already handed the renderer so the
  // body can be reloaded from this row later (F0.5 P-02).
  const id = input.id ?? uuid();
  // History is device-private and never synced (it holds resolved auth
  // headers and tokens). Never mark it dirty.
  const dirty = false;
  // F0.5 P-04: bodies over HISTORY_BODY_CAP are not stored (size is kept);
  // the Buffer is bound as is, no copy.
  const responseBody = bodyForHistory(input.responseBody);
  const prune = responseBody ? historyPruneCounter.tick(input.workspaceId) : false;
  const insert = () => getDb()
    .insert(historyEntries)
    .values({
      id,
      workspaceId: input.workspaceId,
      requestId: input.requestId,
      method: input.method,
      url: input.url,
      requestSnapshot: JSON.stringify(input.requestSnapshot),
      statusCode: input.statusCode,
      responseHeaders: input.responseHeaders ? JSON.stringify(input.responseHeaders) : null,
      responseBody,
      responseSizeBytes: input.responseSizeBytes,
      responseContentType: input.responseContentType,
      startedAt: input.startedAt,
      durationMs: input.durationMs,
      errorCode: input.errorCode,
      dirty,
      remoteRevision: '0',
      deletedAt: null,
      pinned: false,
    })
    .run();
  if (!prune) {
    insert();
    return id;
  }
  // Every HISTORY_PRUNE_EVERY inserts: keep the workspace's unpinned bodies
  // within HISTORY_BODY_BUDGET, in the same transaction as the insert.
  const raw = getRawDb();
  raw.transaction(() => {
    insert();
    pruneHistoryBodies(raw, input.workspaceId);
  })();
  return id;
}

const historyPruneCounter = createPruneCounter();

/** Just what the response-body reload needs (no headers / snapshot). */
export function getHistoryBody(id: string):
  | { body: Buffer | null; contentType: string | null; size: number | null }
  | undefined {
  const row = getRawDb()
    .prepare(
      'SELECT response_body AS body, response_content_type AS contentType, response_size_bytes AS size FROM history_entries WHERE id = ?',
    )
    .get(id) as { body: Buffer | null; contentType: string | null; size: number | null } | undefined;
  return row;
}

let historyCleanupStarted = false;

/**
 * One-off: drop stored history bodies over the cap and apply the per-workspace
 * budget to an existing DB (flag `history.bodyCap.v1`). Batched with
 * setImmediate between batches; call after the first window is shown.
 */
export function scheduleHistoryBodyCleanup() {
  if (historyCleanupStarted) return;
  historyCleanupStarted = true;
  setImmediate(() => {
    runHistoryBodyCleanup(getRawDb(), {
      getFlag: () => getState(HISTORY_BODY_CLEANUP_FLAG),
      setFlag: (v) => setState(HISTORY_BODY_CLEANUP_FLAG, v),
    })
      .then((n) => {
        if (n > 0) console.log(`[history] body cleanup: ${n} bodies dropped`);
      })
      .catch((e) => console.error('[history] body cleanup failed:', e));
  });
}

export function listHistory(input: {
  workspaceId: string;
  limit: number;
  cursor?: number;  // startedAt cursor for pagination
  search?: string;
}) {
  const conditions = [
    eq(historyEntries.workspaceId, input.workspaceId),
    isNull(historyEntries.deletedAt),
  ];
  if (input.cursor !== undefined) {
    conditions.push(sql`${historyEntries.startedAt} < ${input.cursor}`);
  }
  if (input.search) {
    conditions.push(
      or(
        like(historyEntries.url, `%${input.search}%`),
        like(historyEntries.method, `%${input.search.toUpperCase()}%`),
      )!,
    );
  }
  const rows = getDb()
    .select({
      id: historyEntries.id,
      requestId: historyEntries.requestId,
      workspaceId: historyEntries.workspaceId,
      method: historyEntries.method,
      url: historyEntries.url,
      requestSnapshot: historyEntries.requestSnapshot,
      statusCode: historyEntries.statusCode,
      startedAt: historyEntries.startedAt,
      durationMs: historyEntries.durationMs,
      errorCode: historyEntries.errorCode,
      pinned: historyEntries.pinned,
    })
    .from(historyEntries)
    .where(and(...conditions))
    .orderBy(desc(historyEntries.startedAt))
    .limit(input.limit)
    .all();
  return rows;
}

export function getHistoryEntry(id: string) {
  return getDb().select().from(historyEntries).where(eq(historyEntries.id, id)).get();
}

export function clearHistory(workspaceId: string) {
  // For cloud workspaces, soft-delete + mark dirty so the deletions propagate
  // to backend via the sync engine. For local-only workspaces, hard delete is
  // fine — there's nothing to sync to.
  if (isCloudWorkspace(workspaceId)) {
    const result = getDb()
      .update(historyEntries)
      .set({ deletedAt: now(), dirty: true })
      .where(and(eq(historyEntries.workspaceId, workspaceId), isNull(historyEntries.deletedAt)))
      .run();
    return result.changes;
  }
  const result = getDb()
    .delete(historyEntries)
    .where(eq(historyEntries.workspaceId, workspaceId))
    .run();
  return result.changes;
}

// ─────────────────────────────────────────────────────────
// Conflict log
// ─────────────────────────────────────────────────────────

export function recordConflict(input: {
  workspaceId: string;
  table: Exclude<SyncTable, 'history'>;
  rowId: string;
  previousState: object;
  overwrittenByName: string;
  overwrittenByUserId: string;
  overwrittenAt: number;
}) {
  const id = uuid();
  getDb()
    .insert(conflictLog)
    .values({
      id,
      workspaceId: input.workspaceId,
      table: input.table,
      rowId: input.rowId,
      previousState: JSON.stringify(input.previousState),
      overwrittenByName: input.overwrittenByName,
      overwrittenByUserId: input.overwrittenByUserId,
      overwrittenAt: input.overwrittenAt,
      dismissedAt: null,
    })
    .run();
  return id;
}

export function listActiveConflicts(workspaceId: string) {
  return getDb()
    .select()
    .from(conflictLog)
    .where(and(eq(conflictLog.workspaceId, workspaceId), isNull(conflictLog.dismissedAt)))
    .orderBy(desc(conflictLog.overwrittenAt))
    .all();
}

export function getConflictById(id: string) {
  return getDb()
    .select()
    .from(conflictLog)
    .where(eq(conflictLog.id, id))
    .get();
}

export function dismissConflict(id: string) {
  getDb()
    .update(conflictLog)
    .set({ dismissedAt: now() })
    .where(eq(conflictLog.id, id))
    .run();
}

// ─────────────────────────────────────────────────────────
// Sync helpers
// ─────────────────────────────────────────────────────────

export function listDirtyRows(workspaceId: string) {
  const [colls, reqs, envs, hist] = [
    getDb()
      .select()
      .from(collections)
      .where(and(eq(collections.workspaceId, workspaceId), eq(collections.dirty, true)))
      .all(),
    getDb()
      .select()
      .from(apiRequests)
      .where(and(eq(apiRequests.workspaceId, workspaceId), eq(apiRequests.dirty, true)))
      .all(),
    getDb()
      .select()
      .from(environments)
      .where(and(eq(environments.workspaceId, workspaceId), eq(environments.dirty, true)))
      .all(),
    getDb()
      .select()
      .from(historyEntries)
      .where(and(eq(historyEntries.workspaceId, workspaceId), eq(historyEntries.dirty, true)))
      .all(),
  ];
  // F3-00: registry tables (globals, …), raw rows with their descriptor.
  const docs = listDirtyDocs(getRawDb(), workspaceId);
  return { collections: colls, requests: reqs, environments: envs, history: hist, docs };
}

/**
 * Check whether a workspace participates in cloud sync (not local-only).
 * Returns false if the workspace doesn't exist — fail safe to local.
 */
function isCloudWorkspace(workspaceId: string): boolean {
  const ws = getDb().select().from(workspaces).where(eq(workspaces.id, workspaceId)).get();
  return !!ws && !ws.localOnly;
}

export function clearDirtyFlags(
  workspaceId: string,
  applied: Array<{
    table: string;
    rowId: string;
    revision: string;
    updatedAt?: number;
    mocks?: boolean;
    /** F4-review DM1: group hashes of the request values this push sent. */
    groups?: Partial<Record<RequestFieldGroup, string>>;
  }>,
  /** F4-02: the signed-in user; the server row now reads "last edited by" them. */
  actor?: { id: string; name: string | null } | null,
) {
  const ackedAt = now();
  // After server confirms push, write remoteRevision on the applied rows and
  // clear dirty=0 only where updatedAt still equals the value that was sent:
  // a row edited while the push was in flight stays dirty for the next run.
  // History never syncs and has no updatedAt, so it is not handled here.
  const db = getDb();
  db.transaction((tx) => {
    for (const a of applied) {
      const table =
        a.table === 'collection'
          ? collections
          : a.table === 'request'
            ? apiRequests
            : a.table === 'environment'
              ? environments
              : null;
      if (!table) {
        ackDoc(getRawDb(), a); // F3-00: registry tables
        continue;
      }
      // F4-02: "last edited by" columns only (mocks untouched: no route rebuild).
      const ackMeta = actor ? { updatedBy: actor.id, updatedByName: actor.name, editedAt: ackedAt } : null;
      if (ackMeta && table === apiRequests) {
        tx.update(apiRequests).set({ remoteRevision: a.revision, ...ackMeta }).where(eq(apiRequests.id, a.rowId)).run();
      } else if (ackMeta && table === collections) {
        tx.update(collections).set({ remoteRevision: a.revision, ...ackMeta }).where(eq(collections.id, a.rowId)).run();
      } else {
        tx.update(table).set({ remoteRevision: a.revision }).where(eq(table.id, a.rowId)).run();
      }
      if (a.updatedAt === undefined) continue; // unknown sent version: keep dirty
      // F4-04: dirty_fields goes with dirty, on the same updatedAt check.
      if (table === apiRequests) {
        const cleared = tx
          .update(apiRequests)
          .set({ dirty: false, dirtyFields: null })
          .where(and(eq(apiRequests.id, a.rowId), eq(apiRequests.updatedAt, a.updatedAt)))
          .run();
        // F4-review DM1: edited while the push was in flight. The server now
        // holds the sent values, so they become the base of each listed group
        // (a group still equal to what was sent leaves the list); otherwise a
        // later merge would read a teammate's newer edit as an overlap.
        if (Number(cleared.changes ?? 0) === 0 && a.groups) {
          const row = tx.select().from(apiRequests).where(eq(apiRequests.id, a.rowId)).get();
          if (row?.dirty && row.dirtyFields != null) {
            const rebased = rebaseDirtyFields(parseDirtyFields(row.dirtyFields), row, a.groups);
            tx
              .update(apiRequests)
              .set({ dirtyFields: serializeDirtyFields(rebased) })
              .where(eq(apiRequests.id, a.rowId))
              .run();
          }
        }
        continue;
      }
      tx
        .update(table)
        .set({ dirty: false })
        .where(and(eq(table.id, a.rowId), eq(table.updatedAt, a.updatedAt)))
        .run();
    }
    // F3-03: a collection whose push carried its mocks leaves the pending merge.
    ackMocksPending(
      getRawDb(),
      applied.filter((a) => a.table === 'collection' && a.mocks).map((a) => a.rowId),
    );
    // Workspace dirty flag stays on if any other tables still have dirty=1.
    const stillDirty = countDirtyTx(tx, workspaceId);
    if (stillDirty === 0) {
      tx.update(workspaces).set({ dirty: false }).where(eq(workspaces.id, workspaceId)).run();
    }
  });
}

/**
 * True when the workspace has rows the push would send. A workspace-level
 * `dirty` flag with no dirty row behind it (an edit that was refused and
 * replaced, a no-op edit) is stale: it is cleared here when nothing else is
 * dirty, so it cannot block a fork call for good.
 */
export function workspaceHasUnpushed(workspaceId: string): boolean {
  if (countUnpushedRows(workspaceId) > 0) return true;
  const ws = getDb().select().from(workspaces).where(eq(workspaces.id, workspaceId)).get();
  if (ws?.dirty) {
    getDb().transaction((tx) => {
      if (countDirtyTx(tx, workspaceId) === 0) tx.update(workspaces).set({ dirty: false }).where(eq(workspaces.id, workspaceId)).run();
    });
  }
  return false;
}

/**
 * Unpushed rows of a workspace (what the push would send, history excluded):
 * COUNT queries only, no row bodies. Used by the view-only / plan pending
 * figures that `sync:status` reads after every edit (review 2nd pass #7).
 */
export function countUnpushedRows(workspaceId: string): number {
  const db = getRawDb();
  let n = 0;
  for (const table of ['collections', 'api_requests', 'environments']) {
    const r = db.prepare(`SELECT COUNT(*) AS n FROM ${table} WHERE workspace_id = ? AND dirty = 1`).all(workspaceId)[0] as
      | { n: number }
      | undefined;
    n += Number(r?.n ?? 0);
  }
  return n + countDirtyDocs(db, workspaceId);
}

type DbTx = Parameters<Parameters<ReturnType<typeof getDb>['transaction']>[0]>[0];

function countDirtyTx(tx: DbTx, workspaceId: string): number {
  const c1 = tx
    .select({ count: sql<number>`COUNT(*)` })
    .from(collections)
    .where(and(eq(collections.workspaceId, workspaceId), eq(collections.dirty, true)))
    .get();
  const c2 = tx
    .select({ count: sql<number>`COUNT(*)` })
    .from(apiRequests)
    .where(and(eq(apiRequests.workspaceId, workspaceId), eq(apiRequests.dirty, true)))
    .get();
  const c3 = tx
    .select({ count: sql<number>`COUNT(*)` })
    .from(environments)
    .where(and(eq(environments.workspaceId, workspaceId), eq(environments.dirty, true)))
    .get();
  const c4 = tx
    .select({ count: sql<number>`COUNT(*)` })
    .from(historyEntries)
    .where(and(eq(historyEntries.workspaceId, workspaceId), eq(historyEntries.dirty, true)))
    .get();
  const c5 = countDirtyDocs(getRawDb(), workspaceId);
  return (c1?.count ?? 0) + (c2?.count ?? 0) + (c3?.count ?? 0) + (c4?.count ?? 0) + c5;
}

export function applyPulledChange(
  workspaceId: string,
  change: {
    op: 'upsert' | 'delete';
    table: SyncTable;
    rowId: string;
    revision: string;
    data?: Record<string, unknown>;
  } & PulledEditMeta,
  /** F3-03: pending mocks merge (engine loads it once per pull); mutated and persisted here. */
  mocksPending?: MocksPending | null,
): { conflict: { previousState: object } | null; merge?: PulledMerge } {
  // Apply a change received from server pull.
  // If local row has dirty=1 and revision < incoming, this is an overwrite
  // (the conflict log on backend already captured prior state, but we also
  // record locally so the UI can show banner).
  const db = getDb();
  return db.transaction((tx) => {
    let conflict: { previousState: object } | null = null;
    let merge: PulledMerge | undefined;

    if (change.table === 'collection') {
      // F3-03: a pulled collection may carry new or changed mocks.
      invalidateMockRoutes();
      const existing = tx
        .select()
        .from(collections)
        .where(eq(collections.id, change.rowId))
        .get();
      const ts = now();
      const d = change.data ?? {};
      // F3-03: mocks of a pulled upsert (keep ours when the field is absent;
      // union with ours while the row is in the pending merge).
      const mocksPlan =
        existing && change.op !== 'delete'
          ? planPulledMocks(
              { id: existing.id, mocks: existing.mocks, dirty: existing.dirty, updatedAt: existing.updatedAt },
              d.mocks,
              mocksPending,
              ts,
              refusedMocksCaps(getRawDb(), workspaceId)[change.rowId],
            )
          : null;
      const mergeOnlyDirty =
        mocksPlan?.mergeOnlyDirty ??
        (!!existing?.dirty && !!mocksPending?.[change.rowId] && mocksPending[change.rowId] === existing.updatedAt);
      if (existing?.dirty && !mergeOnlyDirty) {
        conflict = { previousState: parseCollection(existing) };
      }
      if (mocksPlan?.pendingChanged && mocksPending) writeMocksPending(getRawDb(), mocksPending);
      if (change.op === 'delete') {
        if (mocksPending?.[change.rowId] !== undefined) {
          delete mocksPending[change.rowId];
          writeMocksPending(getRawDb(), mocksPending);
        }
        tx
          .update(collections)
          .set({ deletedAt: now(), dirty: false, remoteRevision: change.revision })
          .where(eq(collections.id, change.rowId))
          .run();
      } else {
        if (existing) {
          // F1-04: keep this device's secret values before the overwrite.
          preserveLocalOnPull(getRawDb(), 'collection', change.rowId, existing.variables, d.variables);
          tx
            .update(collections)
            .set({
              parentId: (d.parentId as string | null) ?? null,
              name: (d.name as string) ?? existing.name,
              description: (d.description as string | undefined) ?? existing.description ?? '',
              sortOrder: (d.sortOrder as number) ?? existing.sortOrder,
              variables: JSON.stringify(d.variables ?? []),
              // Older backends don't send folder auth/headers; keep ours then.
              auth: d.auth !== undefined ? JSON.stringify(d.auth) : existing.auth,
              headers: d.headers !== undefined ? JSON.stringify(d.headers) : existing.headers,
              mocks: mocksPlan?.mocks ?? existing.mocks,
              // F6-02: server-managed folder allowlist; an absent field keeps ours.
              // From v4 an absent `editors` means the rule was removed.
              ...(d.editors !== undefined || folderAclHonoured(getState(SERVER_VERSION_STATE_KEY))
                ? { editors: encodeEditors(d.editors) }
                : {}),
              // F6b: server-managed fork link of a fork root; absent = keep ours, null = not a fork.
              ...(d.forkId !== undefined ? { forkId: parseForkId(d.forkId) } : {}),
              dirty: mocksPlan?.dirty ?? false,
              remoteRevision: change.revision,
              deletedAt: null,
              updatedAt: ts,
              ...editMeta(change),
            })
            .where(eq(collections.id, change.rowId))
            .run();
          if (mocksPlan?.dirty) {
            tx.update(workspaces).set({ dirty: true }).where(eq(workspaces.id, workspaceId)).run();
          }
        } else {
          tx
            .insert(collections)
            .values({
              id: change.rowId,
              workspaceId,
              parentId: (d.parentId as string | null) ?? null,
              name: (d.name as string) ?? 'Untitled',
              description: (d.description as string | undefined) ?? '',
              sortOrder: (d.sortOrder as number) ?? 0,
              variables: JSON.stringify(d.variables ?? []),
              auth: JSON.stringify(d.auth ?? { type: 'inherit' }),
              headers: JSON.stringify(d.headers ?? []),
              mocks: Array.isArray(d.mocks) ? JSON.stringify(d.mocks) : '[]',
              editors: encodeEditors(d.editors),
              forkId: parseForkId(d.forkId),
              dirty: false,
              remoteRevision: change.revision,
              deletedAt: null,
              createdAt: ts,
              updatedAt: ts,
              ...editMeta(change),
            })
            .run();
        }
      }
    } else if (change.table === 'request') {
      const existing = tx
        .select()
        .from(apiRequests)
        .where(eq(apiRequests.id, change.rowId))
        .get();
      const d = change.data ?? {};
      // F4-04: a dirty row with a group list is merged instead of overwritten
      // (not in a read-only workspace: its rows can never be pushed).
      const dirtyList =
        existing?.dirty && change.op !== 'delete' ? parseDirtyFields(existing.dirtyFields) : null;
      const mergeable = dirtyList !== null && workspaceWritableTx(tx, workspaceId);
      if (existing?.dirty && !mergeable) {
        conflict = { previousState: parseRequest(existing) };
      }
      if (change.op === 'delete') {
        tx
          .update(apiRequests)
          .set({ deletedAt: now(), dirty: false, dirtyFields: null, remoteRevision: change.revision })
          .where(eq(apiRequests.id, change.rowId))
          .run();
      } else {
        if (existing) {
          const remote: RequestCols = {
            name: (d.name as string) ?? existing.name,
            method: (d.method as string) ?? existing.method,
            url: (d.url as string) ?? existing.url,
            headers: JSON.stringify(d.headers ?? []),
            queryParams: JSON.stringify(d.queryParams ?? []),
            // Older peers/backends don't send pathVariables; keep ours then.
            pathVariables:
              d.pathVariables !== undefined
                ? JSON.stringify(d.pathVariables)
                : existing.pathVariables,
            bodyType: (d.bodyType as string) ?? existing.bodyType,
            body: JSON.stringify(d.body ?? {}),
            auth: JSON.stringify(d.auth ?? { type: 'none' }),
            preRequestScript:
              (d.preRequestScript as string | undefined) ?? existing.preRequestScript ?? '',
            postResponseScript:
              (d.postResponseScript as string | undefined) ?? existing.postResponseScript ?? '',
            description:
              (d.description as string | undefined) ?? existing.description ?? '',
            examples: JSON.stringify(d.examples ?? safeJsonParse(existing.examples, [])),
          };
          const placement = {
            collectionId: (d.collectionId as string | null) ?? null,
            sortOrder: (d.sortOrder as number) ?? existing.sortOrder,
          };
          const meta = editMeta(change);
          if (mergeable && dirtyList) {
            const plan = planRequestMerge(existing, remote, dirtyList);
            tx
              .update(apiRequests)
              .set({
                ...plan.cols,
                // Not merged: the folder and order always follow the server.
                ...placement,
                dirty: true,
                dirtyFields: serializeDirtyFields(plan.dirtyFields),
                remoteRevision: change.revision,
                deletedAt: null,
                // Moves past the open editor's base even when the clock lags.
                updatedAt: Math.max(now(), existing.updatedAt + 1),
                ...meta,
              })
              .where(eq(apiRequests.id, change.rowId))
              .run();
            merge = {
              rowId: change.rowId,
              name: plan.cols.name,
              byUserId: meta.updatedBy,
              byName: meta.updatedByName,
              fromRemote: plan.fromRemote,
              overlap: plan.overlap,
            };
            if (plan.overlap.length > 0) {
              // The teammate's overwritten values (only the overlapping groups),
              // so "Restore" in the conflicts modal brings back just those.
              conflict = {
                previousState: {
                  ...overlapValues(remote, plan.overlap),
                  [MERGE_REPLACED_KEY]: plan.overlap,
                  [MERGE_LABEL_KEY]: plan.cols.name,
                },
              };
            }
          } else {
            tx
              .update(apiRequests)
              .set({
                ...remote,
                ...placement,
                dirty: false,
                dirtyFields: null,
                remoteRevision: change.revision,
                deletedAt: null,
                updatedAt: now(),
                ...meta,
              })
              .where(eq(apiRequests.id, change.rowId))
              .run();
          }
        } else {
          tx
            .insert(apiRequests)
            .values({
              id: change.rowId,
              workspaceId,
              collectionId: (d.collectionId as string | null) ?? null,
              name: (d.name as string) ?? 'Untitled',
              method: (d.method as string) ?? 'GET',
              url: (d.url as string) ?? '',
              headers: JSON.stringify(d.headers ?? []),
              queryParams: JSON.stringify(d.queryParams ?? []),
              pathVariables: JSON.stringify(d.pathVariables ?? []),
              bodyType: (d.bodyType as string) ?? 'none',
              body: JSON.stringify(d.body ?? {}),
              auth: JSON.stringify(d.auth ?? { type: 'none' }),
              preRequestScript: (d.preRequestScript as string | undefined) ?? '',
              postResponseScript: (d.postResponseScript as string | undefined) ?? '',
              description: (d.description as string | undefined) ?? '',
              examples: JSON.stringify(d.examples ?? []),
              sortOrder: (d.sortOrder as number) ?? 0,
              dirty: false,
              remoteRevision: change.revision,
              deletedAt: null,
              createdAt: now(),
              updatedAt: now(),
              ...editMeta(change),
            })
            .run();
        }
      }
    } else if (change.table === 'environment') {
      const existing = tx
        .select()
        .from(environments)
        .where(eq(environments.id, change.rowId))
        .get();
      if (existing?.dirty) {
        conflict = { previousState: parseEnvironment(existing) };
      }
      if (change.op === 'delete') {
        tx
          .update(environments)
          .set({ deletedAt: now(), dirty: false, remoteRevision: change.revision })
          .where(eq(environments.id, change.rowId))
          .run();
      } else {
        const d = change.data ?? {};
        if (existing) {
          // F1-04: keep this device's secret values before the overwrite.
          preserveLocalOnPull(getRawDb(), 'environment', change.rowId, existing.variables, d.variables);
          tx
            .update(environments)
            .set({
              name: (d.name as string) ?? existing.name,
              sortOrder: (d.sortOrder as number) ?? existing.sortOrder,
              variables: JSON.stringify(d.variables ?? []),
              dirty: false,
              remoteRevision: change.revision,
              deletedAt: null,
              updatedAt: now(),
            })
            .where(eq(environments.id, change.rowId))
            .run();
        } else {
          tx
            .insert(environments)
            .values({
              id: change.rowId,
              workspaceId,
              name: (d.name as string) ?? 'Environment',
              sortOrder: (d.sortOrder as number) ?? 0,
              variables: JSON.stringify(d.variables ?? []),
              dirty: false,
              remoteRevision: change.revision,
              deletedAt: null,
              createdAt: now(),
              updatedAt: now(),
            })
            .run();
        }
      }
    } else if (change.table === 'history') {
      // History rows are mostly append-only; pinned flag is the only edit.
      // Response body bytes are never round-tripped through the backend, so
      // existing local responseBody (if any) is preserved on update.
      const existing = tx
        .select()
        .from(historyEntries)
        .where(eq(historyEntries.id, change.rowId))
        .get();
      if (change.op === 'delete') {
        tx
          .update(historyEntries)
          .set({ deletedAt: now(), dirty: false, remoteRevision: change.revision })
          .where(eq(historyEntries.id, change.rowId))
          .run();
      } else {
        const d = change.data ?? {};
        if (existing) {
          tx
            .update(historyEntries)
            .set({
              pinned: Boolean(d.pinned ?? existing.pinned),
              dirty: false,
              remoteRevision: change.revision,
              deletedAt: null,
            })
            .where(eq(historyEntries.id, change.rowId))
            .run();
        } else {
          tx
            .insert(historyEntries)
            .values({
              id: change.rowId,
              workspaceId,
              requestId: (d.requestId as string | null) ?? null,
              method: (d.method as string) ?? 'GET',
              url: (d.url as string) ?? '',
              requestSnapshot: JSON.stringify(d.requestSnapshot ?? {}),
              statusCode: (d.statusCode as number | null) ?? null,
              responseHeaders:
                d.responseHeaders != null ? JSON.stringify(d.responseHeaders) : null,
              // Body bytes aren't synced.
              responseBody: null,
              responseSizeBytes: (d.responseSizeBytes as number | null) ?? null,
              responseContentType: (d.responseContentType as string | null) ?? null,
              startedAt: (d.startedAt as number) ?? Date.now(),
              durationMs: (d.durationMs as number) ?? 0,
              errorCode: (d.errorCode as string | null) ?? null,
              pinned: Boolean(d.pinned ?? false),
              dirty: false,
              remoteRevision: change.revision,
              deletedAt: null,
            })
            .run();
        }
      }
    } else {
      // F3-00: registry tables (globals, …), same transaction.
      conflict = applyPulledDoc(getRawDb(), workspaceId, change).conflict;
    }

    return merge ? { conflict, merge } : { conflict };
  });
}

/** F4-04: what a pull merged into a dirty request (engine: one toast per batch). */
export interface PulledMerge {
  rowId: string;
  name: string;
  byUserId: string | null;
  byName: string | null;
  fromRemote: RequestFieldGroup[];
  overlap: RequestFieldGroup[];
}

/** Keys of a merge conflict record's previousState (not request fields). */
export const MERGE_REPLACED_KEY = '_replaced';
export const MERGE_LABEL_KEY = '_label';

/**
 * F4-02: "last edited by" from a pulled change (`updatedBy` {id, name} and
 * `updatedAt` sit next to `data`). A server without them (pre-F4), or an
 * unknown writer: null, so the line hides rather than keep a stale "you".
 */
function editMeta(change: PulledEditMeta) {
  const by = change.updatedBy;
  if (!by || typeof by.id !== 'string') return { updatedBy: null, updatedByName: null, editedAt: null };
  return {
    updatedBy: by.id,
    updatedByName: typeof by.name === 'string' ? by.name : null,
    editedAt: editedAtFrom(change.updatedAt),
  };
}

/** F4: last writer of a pulled row (absent from older backends). */
export interface PulledEditMeta {
  updatedBy?: { id: string; name?: string | null } | null;
  updatedAt?: string | number;
}

function workspaceWritableTx(tx: DbTx, workspaceId: string): boolean {
  const ws = tx
    .select({ role: workspaces.role, planReadOnly: workspaces.planReadOnly })
    .from(workspaces)
    .where(eq(workspaces.id, workspaceId))
    .get();
  return !!ws && ws.role !== 'VIEWER' && !ws.planReadOnly;
}

// ─────────────────────────────────────────────────────────
// F3-03: one-off mocks merge (electron/core/db/mocks-sync.ts)
// ─────────────────────────────────────────────────────────

export function readMocksPending(): MocksPending {
  return readMocksPendingRaw(getRawDb());
}

export function seedMocksPending(workspaceId: string): number {
  return seedMocksPendingRaw(getRawDb(), workspaceId);
}

/** F6-02: first-sight backfill of `editors` from a full collection pull. */
export function applyEditorsBackfillFor(
  workspaceId: string,
  changes: ReadonlyArray<{ op: string; table: string; rowId: string; data?: Record<string, unknown> }>,
) {
  return applyEditorsBackfill(getRawDb(), workspaceId, changes);
}

export function applyMocksBackfill(
  workspaceId: string,
  changes: ReadonlyArray<{ op: string; table: string; rowId: string; data?: Record<string, unknown> }>,
) {
  return applyMocksBackfillRaw(getRawDb(), workspaceId, changes, now());
}

/** Enabled mocks of a workspace's live collections, in sidebar order (mock server route table). */
export function listEnabledMocks(workspaceId: string): MockDefinition[] {
  return listEnabledMocksRaw(getRawDb(), workspaceId);
}

export { invalidateMockRoutes, mockRoutesVersion } from './mocks-sync';

export function setWorkspaceRemoteRevision(workspaceId: string, revision: string) {
  getDb()
    .update(workspaces)
    .set({ remoteRevision: revision })
    .where(eq(workspaces.id, workspaceId))
    .run();
}

// ─────────────────────────────────────────────────────────
// App state — uses raw SQLite for the single-table key-value store
// ─────────────────────────────────────────────────────────

import { getRawDb } from './connection';

export function getState(key: string): string | null {
  const stmt = getRawDb().prepare('SELECT value FROM app_state WHERE key = ?');
  const row = stmt.get(key) as { value: string } | undefined;
  return row?.value ?? null;
}
export function setState(key: string, value: string) {
  getRawDb()
    .prepare('INSERT INTO app_state(key, value) VALUES(?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value')
    .run(key, value);
}
export function deleteState(key: string) {
  getRawDb().prepare('DELETE FROM app_state WHERE key = ?').run(key);
}

// ─────────────────────────────────────────────────────────
// Globals — per workspace (F3-01, docs/decisions/F3.md; logic in globals.ts).
// The shared list syncs; script writes and chain extracts stay on this
// device. The legacy app_state `globals.*` keys are read only by the one-off
// migration (and by a downgraded build).
// ─────────────────────────────────────────────────────────

/** Effective globals of a workspace: shared (enabled) overlaid by local values. */
export function listGlobals(workspaceId: string): Record<string, string> {
  return effectiveGlobals(readWorkspaceGlobals(getRawDb(), workspaceId));
}

export function getGlobal(workspaceId: string, key: string): string | undefined {
  return listGlobals(workspaceId)[key];
}

/** GlobalsModal: the shared list (with this device's values) and the device-only keys. */
export function getGlobalsView(workspaceId: string) {
  return globalsView(readWorkspaceGlobals(getRawDb(), workspaceId));
}

/**
 * Explicit edit of the shared list. Returns true when the synced row changed
 * (the caller notifies the sync engine). Viewers: WORKSPACE_READ_ONLY unless
 * only this device's values changed.
 */
export function saveGlobals(workspaceId: string, variables: unknown): boolean {
  const changed = saveWorkspaceGlobals(getRawDb(), workspaceId, variables, now()) === 'shared';
  if (changed) markWorkspaceDirty(workspaceId);
  return changed;
}

/** Script / chain-extract write: this device only, never dirty. null = unset. */
export function setGlobal(workspaceId: string, key: string, value: string | null): void {
  setLocalGlobal(getRawDb(), workspaceId, key, value, now());
}

export function deleteGlobal(workspaceId: string, key: string): void {
  setLocalGlobal(getRawDb(), workspaceId, key, null);
}

// ─────────────────────────────────────────────────────────
// Chain boards — F3-02 (logic in chain-boards.ts). Writes mark the workspace
// dirty; viewport writes are local-only and never do.
// ─────────────────────────────────────────────────────────

export function listChains(workspaceId: string) {
  return listChainBoards(getRawDb(), workspaceId);
}

export function getChain(id: string) {
  return getChainBoard(getRawDb(), id);
}

/** Returns `changed: true` when the synced row changed (caller notifies the engine). */
export function saveChain(input: { id: string; name?: string; board?: unknown; baseUpdatedAt: number }) {
  const r = saveChainBoard(getRawDb(), input, now());
  if (r.changed) markWorkspaceDirty(r.workspaceId);
  return { updatedAt: r.updatedAt, changed: r.changed, localOnly: r.localOnly };
}

/** Move a chain into a group (null = ungrouped); dirty for sync, board JSON untouched. */
export function setChainFolder(id: string, folder: string | null) {
  const r = setChainBoardFolder(getRawDb(), id, folder, now());
  if (r.changed) markWorkspaceDirty(r.workspaceId);
  return { updatedAt: r.updatedAt, changed: r.changed, localOnly: r.localOnly };
}

export function createChain(input: { workspaceId: string; name: string; board?: unknown; id?: string; folder?: string | null }) {
  const r = createChainBoard(getRawDb(), input, now());
  markWorkspaceDirty(input.workspaceId);
  return r;
}

export function deleteChain(id: string): boolean {
  const ws = deleteChainBoard(getRawDb(), id, now());
  if (ws) markWorkspaceDirty(ws);
  return ws !== null;
}

/**
 * Pan/zoom: no dirty flag, no updated_at. A row left dirty in a workspace
 * that has since become view-only trips the read-only trigger; the viewport
 * is then simply not kept.
 */
export function setChainViewportLocal(id: string, viewport: unknown): void {
  ignoreReadOnly(() => setChainViewport(getRawDb(), id, viewport));
}

/** Chunked (no synchronous block over ~100 ms); the flag is set after the last chunk. */
export async function importLegacyChainBoards(chains: unknown[]) {
  const r = await importLegacyChainsChunked(getRawDb(), chains, now());
  for (const ws of r.dirtyWorkspaces) markWorkspaceDirty(ws);
  return { imported: r.imported, updated: r.updated, skipped: r.skipped, localOnly: r.localOnly, incomplete: r.incomplete, idMap: r.idMap };
}

/** Rows that exist only on this device (not dirty, never pushed): device-only boards and mock lists. */
export function countDeviceOnlyRows(workspaceId: string): number {
  const db = getRawDb();
  return (
    countDeviceOnlyDocs(db, workspaceId) +
    countDeviceOnlyMocks(db, workspaceId, refusedMocksCaps(db, workspaceId)) +
    countDeviceOnlyRequests(db, workspaceId)
  );
}

// ─────────────────────────────────────────────────────────
// F8-03/04: plan refusals, plan read-only, account cache (sync/plan.ts)
// ─────────────────────────────────────────────────────────

export function applyPushRefusals(workspaceId: string, refused: readonly SyncRefusedRow[]): number {
  invalidateMockRoutes();
  return applyRefusals(getRawDb(), workspaceId, refused);
}

/**
 * F6-02: the server refused these rows because the folder is read-only for
 * this user. Each is recorded as a local conflict (the banner; `previousState`
 * is our row, so the work stays recoverable) and replaced by the server's
 * current row (or deleted). One transaction per row via applyPulledChange.
 * Returns the conflicts for the caller to announce.
 */
export function applyFolderRefusals(
  workspaceId: string,
  refused: readonly SyncRefusedRow[],
): Array<{ table: 'collection' | 'request'; rowId: string; previousState: object }> {
  const out: Array<{ table: 'collection' | 'request'; rowId: string; previousState: object }> = [];
  const raw = getRawDb();
  for (const r of refused) {
    if (r.table !== 'collection' && r.table !== 'request') continue;
    const local = r.table === 'collection' ? 'collections' : 'api_requests';
    const cur = r.current;
    const wire = (cur && typeof cur.data === 'object' && cur.data ? cur.data : (cur ?? {})) as Record<string, unknown>;
    const existing = raw.prepare(`SELECT remote_revision AS rev FROM ${local} WHERE id = ? AND workspace_id = ?`).get(r.rowId, workspaceId) as
      | { rev: string }
      | undefined;
    // No server copy and not deleted: nothing safe to apply (never delete on a malformed answer).
    if (!existing) continue;
    if (!cur && r.deleted !== true) {
      // Malformed answer: keep our row, but park it (clean, never synced) so the
      // push does not retry it on every tick. The next edit marks it dirty again.
      raw.prepare(`UPDATE ${local} SET dirty = 0, remote_revision = '0' WHERE id = ? AND workspace_id = ? AND dirty = 1`).run(r.rowId, workspaceId);
      continue;
    }
    // A group-merge would keep our edit and stay dirty (a push loop): overwrite whole.
    if (r.table === 'request') raw.prepare(`UPDATE api_requests SET dirty_fields = NULL WHERE id = ?`).run(r.rowId);
    const del = r.deleted === true;
    const res = applyPulledChange(
      workspaceId,
      {
        op: del ? 'delete' : 'upsert',
        table: r.table,
        rowId: r.rowId,
        revision: typeof cur?.revision === 'string' ? cur.revision : existing.rev,
        data: wire,
        ...(cur?.updatedBy ? { updatedBy: cur.updatedBy as { id: string; name?: string | null } } : {}),
        ...(cur?.updatedAt !== undefined ? { updatedAt: cur.updatedAt as string | number } : {}),
      },
      null,
    );
    if (res.conflict) out.push({ table: r.table, rowId: r.rowId, previousState: res.conflict.previousState });
  }
  return out;
}

export function ackRefusedMocksFor(workspaceId: string, collectionIds: readonly string[]): void {
  ackRefusedMocks(getRawDb(), workspaceId, collectionIds);
}

export function refusedMocksCapsFor(workspaceId: string): Record<string, number> {
  return refusedMocksCaps(getRawDb(), workspaceId);
}

/** Workspaces with a refusal record: device-only count and the caps hit. A
 *  record whose rows all synced (or were deleted) is removed here. */
export function listPlanRefusals(): Array<{ workspaceId: string; count: number; limits: PlanRefusals['limits'] }> {
  const db = getRawDb();
  const rows = db.prepare(`SELECT key FROM app_state WHERE key LIKE 'plan.refused.%'`).all() as Array<{ key: string }>;
  const out: Array<{ workspaceId: string; count: number; limits: PlanRefusals['limits'] }> = [];
  for (const { key } of rows) {
    const workspaceId = key.slice('plan.refused.'.length);
    const rec = readRefusals(db, workspaceId);
    const count = rec ? countDeviceOnlyRows(workspaceId) : 0;
    if (!rec || count === 0) {
      clearRefusals(db, workspaceId);
      continue;
    }
    out.push({ workspaceId, count, limits: rec.limits });
  }
  return out;
}

/** After `freed` request deletes made room: that many requests kept on this
 *  device go out again, oldest first (the server admits what fits and refuses
 *  the rest). Only with a refusal record. */
export function unparkRefusedRequests(workspaceId: string, freed: number): number {
  const db = getRawDb();
  if (freed <= 0 || !readRefusals(db, workspaceId)?.limits.requestsPerWorkspace) return 0;
  const r = db
    .prepare(
      `UPDATE api_requests SET dirty = 1, dirty_fields = NULL WHERE id IN (
         SELECT id FROM api_requests
         WHERE workspace_id = ? AND dirty = 0 AND remote_revision = '0' AND deleted_at IS NULL
         ORDER BY created_at, id LIMIT ?)`,
    )
    .run(workspaceId, Math.floor(freed)) as { changes?: number | bigint };
  const n = Number(r.changes ?? 0);
  if (n > 0) markWorkspaceDirty(workspaceId);
  return n;
}

export function setWorkspacePlanReadOnly(id: string, planReadOnly: boolean) {
  getDb().update(workspaces).set({ planReadOnly }).where(eq(workspaces.id, id)).run();
}

export function readAccountFor(userId: string): WorkspaceAccount | null {
  return readAccount(getRawDb(), userId);
}

export function writeAccountFor(userId: string, account: WorkspaceAccount | null): boolean {
  return writeAccount(getRawDb(), userId, account);
}

/** Push refused a registry row for a per-workspace cap: keep it on this device (see parkDoc). */
export function parkRefusedRow(workspaceId: string, table: string, rowId: string): boolean {
  return parkDoc(getRawDb(), workspaceId, table, rowId);
}

/** Conflict "Restore mine" for a chain board (dirty, pushed on the next sync). */
export function restoreChain(workspaceId: string, rowId: string, prev: { name?: unknown; board?: unknown; folder?: unknown }) {
  restoreChainBoard(getRawDb(), workspaceId, rowId, prev, now());
  markWorkspaceDirty(workspaceId);
}

// ─────────────────────────────────────────────────────────
// OAuth token cache — persisted in app_state under `oauth.<key>`.
// ─────────────────────────────────────────────────────────

const OAUTH_PREFIX = 'oauth.';
export interface OAuthToken {
  accessToken: string;
  refreshToken?: string;
  expiresAt?: number; // epoch ms
  tokenType?: string;
}
export function getOAuthToken(key: string): OAuthToken | null {
  const raw = getState(OAUTH_PREFIX + key);
  if (!raw) return null;
  try {
    return JSON.parse(raw) as OAuthToken;
  } catch {
    return null;
  }
}
export function setOAuthToken(key: string, token: OAuthToken): void {
  setState(OAUTH_PREFIX + key, JSON.stringify(token));
}
export function deleteOAuthToken(key: string): void {
  deleteState(OAUTH_PREFIX + key);
}

// ─────────────────────────────────────────────────────────
// Auto headers — globally configured defaults attached to every outgoing
// request unless the user defined the same header (case-insensitive) on the
// request itself. Stored in app_state under `settings.auto_headers`.
//
// Dynamic values: the literal string "<auto>" tells the engine to compute it
// at send time (currently used for Host + Chita-Token).
// ─────────────────────────────────────────────────────────

export interface AutoHeader {
  key: string;
  value: string;
  enabled: boolean;
  /** True for built-ins the user shouldn't rename (value/enabled still editable). */
  builtin?: boolean;
  /** Human-readable hint shown in the UI. */
  description?: string;
}

const AUTO_HEADERS_KEY = 'settings.auto_headers';

export function getAutoHeaders(): AutoHeader[] {
  const raw = getState(AUTO_HEADERS_KEY);
  if (raw) {
    try {
      const parsed = JSON.parse(raw) as AutoHeader[];
      if (Array.isArray(parsed)) {
        // Keep only well-formed rows, then append any built-in that this
        // build knows about but the stored list predates (e.g. a header
        // added in an update) so users don't silently miss new defaults.
        const items = parsed
          .filter((h) => h && typeof h.key === 'string' && typeof h.value === 'string')
          .map((h) => ({ ...h, enabled: h.enabled !== false }));
        const have = new Set(items.map((h) => h.key.toLowerCase()));
        for (const d of defaultAutoHeaders()) {
          if (!have.has(d.key.toLowerCase())) items.push(d);
        }
        return items;
      }
    } catch {
      /* fall through to defaults */
    }
  }
  return defaultAutoHeaders();
}

/** Defaults — match what Postman/Insomnia send by convention so server logs
 *  look the same. Chita-Token is per-request UUID for correlation. */
function defaultAutoHeaders(): AutoHeader[] {
  return [
    {
      key: 'User-Agent',
      value: 'Chita/0.1.0',
      enabled: true,
      builtin: true,
      description: 'Identifies this client in server logs.',
    },
    {
      key: 'Accept',
      value: '*/*',
      enabled: true,
      builtin: true,
      description: 'Server can return any content type.',
    },
    {
      key: 'Accept-Encoding',
      value: 'gzip, deflate, br',
      enabled: true,
      builtin: true,
      description: 'Compression schemes this client understands.',
    },
    {
      key: 'Connection',
      value: 'keep-alive',
      enabled: true,
      builtin: true,
      description: 'Reuse the TCP connection across requests.',
    },
    {
      key: 'Host',
      value: '<auto>',
      enabled: true,
      builtin: true,
      description: 'Computed from the request URL at send time.',
    },
    {
      key: 'Chita-Token',
      value: '<auto>',
      enabled: false,
      builtin: true,
      description: 'Per-request UUID for correlating in your server logs.',
    },
  ];
}

export function setAutoHeaders(items: AutoHeader[]): void {
  // An empty list means "reset to defaults": built-ins can't be removed from
  // the UI, so the editor can never legitimately produce an empty list.
  if (items.length === 0) {
    deleteState(AUTO_HEADERS_KEY);
    return;
  }
  setState(AUTO_HEADERS_KEY, JSON.stringify(items));
}

// ─────────────────────────────────────────────────────────
// Internals
// ─────────────────────────────────────────────────────────

function markWorkspaceDirty(workspaceId: string) {
  // Only set dirty if workspace is not localOnly (no point in tracking for unsynced)
  const ws = getDb().select().from(workspaces).where(eq(workspaces.id, workspaceId)).get();
  if (!ws || ws.localOnly) return;
  if (!ws.dirty) {
    getDb()
      .update(workspaces)
      .set({ dirty: true, updatedAt: now() })
      .where(eq(workspaces.id, workspaceId))
      .run();
  }
}

function parseCollection(row: typeof collections.$inferSelect, aclOn = true) {
  return {
    ...row,
    // F6-02: folder write allowlist; honoured only from a backend that speaks v4.
    editors: aclOn ? parseEditors(row.editors) : null,
    variables: safeJsonParse(row.variables, []),
    mocks: safeJsonParse(row.mocks, []),
    auth: safeJsonParse(row.auth, { type: 'inherit' }),
    headers: safeJsonParse(row.headers, []),
  };
}

function parseRequest(row: typeof apiRequests.$inferSelect) {
  // dirty_fields is sync bookkeeping (F4-04); the renderer never needs it.
  const { dirtyFields: _df, ...rest } = row;
  return {
    ...rest,
    headers: safeJsonParse(row.headers, []),
    queryParams: safeJsonParse(row.queryParams, []),
    pathVariables: safeJsonParse(row.pathVariables, []),
    body: safeJsonParse(row.body, { type: 'none' }),
    auth: safeJsonParse(row.auth, { type: 'none' }),
    examples: safeJsonParse(row.examples, []),
  };
}

function parseEnvironment(row: typeof environments.$inferSelect) {
  return {
    ...row,
    variables: safeJsonParse(row.variables, []),
  };
}

/** Fill `localValue` on every variable of the rows: one indexed query for all of them. */
function withLocal<T extends { id: string; variables: unknown }>(scope: LocalScope, rows: T[]): T[] {
  if (rows.length === 0) return rows;
  const local = readLocalValues(getRawDb(), scope, rows.map((r) => r.id));
  return rows.map((r) =>
    Array.isArray(r.variables)
      ? { ...r, variables: withLocalValues(r.variables as VariableRow[], local.get(r.id)) }
      : r,
  );
}

function safeJsonParse<T>(s: string, fallback: T): T {
  try {
    return JSON.parse(s) as T;
  } catch {
    return fallback;
  }
}

// ─────────────────────────────────────────────────────────
// F1-02: workspace role (viewer read-only mode)
// ─────────────────────────────────────────────────────────

/** Store the caller's role from the server workspace list. Never marks dirty. */
export function setWorkspaceRole(id: string, role: WorkspaceRoleValue) {
  getDb().update(workspaces).set({ role }).where(eq(workspaces.id, id)).run();
}

/**
 * Drop a workspace's unpushed local changes (see discardLocalChangesTx). The
 * sync engine runs this under the workspace lock, then pulls with since=0.
 */
export function discardLocalChanges(workspaceId: string): number {
  invalidateMockRoutes(); // never-synced collections may be hard-deleted
  return discardLocalChangesTx(getRawDb(), workspaceId);
}
