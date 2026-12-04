// F6b `fork:call` input validation (no electron import: unit-testable). Fixed
// ops only, every id a UUID, revisions decimal strings, picks and directions
// enums, resolutions bounded to the merge cap.

import { MERGE_MAX_RESOLUTIONS } from '@volt/shared';
import { z } from 'zod';

const uuid = z.string().uuid();
const key = z.string().max(64);
const revision = z.string().regex(/^\d{1,19}$/);
const direction = z.enum(['toSource', 'fromSource']);
// A group name is a short identifier from the shared field groups.
const group = z.string().regex(/^[A-Za-z_][A-Za-z0-9_]{0,39}$/);

export const ForkInput = z.discriminatedUnion('op', [
  z.object({
    op: z.literal('create'),
    sourceWorkspaceId: uuid,
    collectionId: uuid,
    targetWorkspaceId: uuid,
    // One id per dialog: a retry after a timeout is an idempotent repeat, not a second fork.
    forkId: uuid,
  }),
  z.object({ op: z.literal('status'), key, forkId: uuid }),
  z.object({
    op: z.literal('preview'),
    key,
    forkId: uuid,
    sourceWorkspaceId: uuid,
    forkWorkspaceId: uuid,
    direction,
    scopeCollectionId: uuid.optional(),
  }),
  z.object({ op: z.literal('diff'), key, forkId: uuid, rowId: uuid, scopeCollectionId: uuid.optional() }),
  z.object({
    op: z.literal('merge'),
    forkId: uuid,
    sourceWorkspaceId: uuid,
    forkWorkspaceId: uuid,
    direction,
    sourceRevision: revision,
    forkRevision: revision,
    scopeCollectionId: uuid.optional(),
    // Same cap as the server (500 rows x ~11 groups).
    resolutions: z
      .array(z.object({ rowId: uuid, group, pick: z.enum(['fork', 'source']) }))
      .max(MERGE_MAX_RESOLUTIONS),
  }),
  z.object({ op: z.literal('abort'), key }),
]);
