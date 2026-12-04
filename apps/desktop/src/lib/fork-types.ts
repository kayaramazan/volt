// F6b fork and merge (docs/decisions/F6.md "F6-03"): shapes shared by main
// (electron/core/fork) and the renderer (fork dialog, merge dialog). Types
// and constants only: no React, no runtime state.

import type {
  ForkDiff,
  ForkMergeOutput,
  ForkPreview,
  ForkPreviewRow,
  ForkStatus,
  ForkView,
} from '@volt/shared';

export type ForkDirection = 'toSource' | 'fromSource';
export type ForkPick = 'fork' | 'source';
export type ForkTable = 'request' | 'collection';

export type ForkErrorCode =
  | 'SIGNED_OUT'
  | 'OFFLINE'
  | 'UNSUPPORTED' // old server: no fork route
  | 'FORBIDDEN' // not allowed on one side (role, ACL)
  | 'NOT_FOUND' // fork or source gone
  | 'ROOT_DELETED' // 409: the fork's own folder or workspace was deleted
  | 'PLAN_LIMIT' // plan lacks forks or a cap is reached (402)
  | 'PLAN_READ_ONLY'
  | 'FORK_CAP' // 20 forks per source workspace
  | 'TOO_LARGE_TO_FORK' // 2,000 rows
  | 'WRONG_COMPANY' // target is not in the same company
  | 'MERGE_STALE' // 409: a side moved since the preview
  | 'MERGE_TOO_LARGE' // 422: over 500 rows
  | 'UNRESOLVED' // 422: a conflict group has no pick
  | 'REFUSED' // a row was refused (folder lock, plan cap); nothing changed
  | 'PENDING_EDITS' // local edits could not be pushed first
  | 'RATE_LIMITED'
  | 'ABORTED'
  | 'ERROR';

/** A top-level subfolder with its changed-row count (merge a subfolder). */
export interface ForkSubfolder {
  rowId: string;
  name: string;
  count: number;
}

export interface ForkRefusal {
  table?: string;
  rowId?: string;
  reason?: string;
  /** Backend refusal: which limit stopped the row (folder read-only, or a plan cap) and its max. */
  limit?: string;
  max?: number;
}

export type ForkResult<T> =
  | { ok: true; data: T }
  | { ok: false; code: ForkErrorCode; status?: number; refused?: ForkRefusal[]; subfolders?: ForkSubfolder[] };

export type { ForkDiff, ForkMergeOutput, ForkPreview, ForkPreviewRow, ForkStatus, ForkView };
/** One merge row as the dialog lists it. */
export type PreviewRow = ForkPreviewRow;
export type ForkRowDiff = ForkDiff;
export type ForkMerged = ForkMergeOutput;
/** `POST /sync/forks` answer. */
export type ForkCreated = ForkView;

export interface ForkResolution {
  rowId: string;
  /** A group name, or `_row` for delete versus change. */
  group: string;
  pick: ForkPick;
}

export type ForkCall =
  | { op: 'create'; sourceWorkspaceId: string; collectionId: string; targetWorkspaceId: string; forkId: string }
  | { op: 'status'; key: string; forkId: string }
  | { op: 'preview'; key: string; forkId: string; sourceWorkspaceId: string; forkWorkspaceId: string; direction: ForkDirection; scopeCollectionId?: string }
  | { op: 'diff'; key: string; forkId: string; rowId: string; scopeCollectionId?: string }
  | {
      op: 'merge';
      forkId: string;
      sourceWorkspaceId: string;
      forkWorkspaceId: string;
      direction: ForkDirection;
      sourceRevision: string;
      forkRevision: string;
      resolutions: ForkResolution[];
      scopeCollectionId?: string;
    }
  | { op: 'abort'; key: string };

/** Caps: rows per merge (preview list), rows per fork copy, forks per source workspace. */
export { FORK_MAX_PER_WORKSPACE, FORK_MAX_ROWS, MERGE_MAX_ROWS } from '@volt/shared';
