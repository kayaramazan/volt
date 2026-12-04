# F6b review (F6-03 fork and merge)

## Desktop

Scope: `electron/core/fork/{client,input,ipc}.ts`, `engine.ts` `withForkSync`, `db/fork-column.ts` + schema/connection/queries, `ForkDialog`, `ForkMergeDialog`, `lib/fork*.ts`, `DiffBlocks` extraction, `PublicPageSection`, notifications `docs_offline`. Checked against F6.md "F6-03" + "User decisions for F6b" and F6-ui.md section 3, and against `apps/backend/src/sync/{sync.controller,fork.service}.ts` as they stand.

### Must-fix

None. What was checked and holds:
- **Local edits are not lost in a merge.** `withForkSync` (`engine.ts:1766`) pushes the other side under that side's own lock first. It then takes only the target lock and pushes the target inside it. If the target is still dirty it refuses with `PENDING_EDITS`; otherwise it merges and then pulls the target, all under that one lock. The desktop never holds two locks at once, so lock order cannot deadlock. A push made after the preview moves the revision, so the merge answers 409 `MERGE_STALE` instead of overwriting. Edits made while the merge runs stay dirty and go through the normal pull path, which applies the F4-04 field merge. The other side is never written. `pushWorkspaceLocked` already pulls and retries on 409.
- **`fork_id` is never pushed.** The collection push payload is an explicit field list (`engine.ts:683-695`). The pull stores it through `parseForkId` (UUID or null).
- **The IPC surface is fixed.** `fork:call` accepts only a zod discriminated union with 6 ops. Every id is a UUID, revisions match `^\d{1,19}$`, picks and directions are enums, and the group regex accepts `_row`. Paths use `encodeURIComponent`.
- **Resolutions go out only when complete.** Merge is enabled only when `canMerge` holds (every conflict group picked), the preview is not `tooLarge`, nothing in `blockedText` applies and the user confirms. `resolutionsFor` sends picks for this preview's conflicts only.
- **No secrets are sent.** `create` sends ids plus a `forkId`; `merge` sends revisions and picks.
- **Resource rules hold.** No timer and no polling. The ResizeObserver lives only while a row is expanded and is disconnected. All 3 keyed requests are aborted on unmount and on `onCollabReset`. The in-flight map is capped at 8. Preview rows are cut to 500 in main and the list is windowed, with one row expanded at a time (two values in memory). Both dialogs are lazy chunks mounted only while open.
- **The F4 history dialog is unchanged.** `DiffBlocks.tsx` is a verbatim move (checked by diffing the removed lines against the new file).
- **Paths and codes match the backend.** The 5 assumed paths match `sync.controller.ts:119-164`. FORK_NOT_FOUND, FORK_DETACHED, MERGE_STALE, MERGE_TOO_LARGE, MERGE_UNRESOLVED, FORK_TOO_LARGE, FORK_LIMIT, FORK_TARGET_INVALID, FOLDER_READ_ONLY and RATE_LIMITED all map to their dialog states, and an unknown route's `HTTP_404` maps to UNSUPPORTED.

### Should-fix (medium)
1. **A retried fork creates a second fork.** `client.ts` `create` makes `forkId: randomUUID()` on every attempt. If the 60 s timeout or a network drop hits after the server committed, the user sees "offline" or "Couldn't fork". Clicking Fork again then copies up to 2,000 more rows and uses another of the 20 fork slots. Fix: the renderer makes one `forkId` per open dialog and passes it in `create`, validated with `uuid` in `input.ts`.
2. **Refused rows never show a reason.** The backend sends refusals as `{table,rowId,limit,max}` (`fork.service.ts:371`), but `parseRefused` and `refusalText` (`lib/fork.ts`) read only `reason`. Every refused row shows "Not allowed." Fix: also read `limit` (the folder read-only limit means a locked folder; anything else is a plan cap).
3. **A failed push loses its backoff.** `withForkSync` calls `pushRetry.delete(id)` even when `pushBestEffort` swallowed a server error. That drops the park or backoff state the failed push just set, for example a 413 oversize. Fix: delete it only when the push did not throw.

### Should-fix (low, known gaps)
- **`PENDING_EDITS` can be permanent.** If the target holds a row that can never push (an oversize 413 stays dirty, per `engine.ts:921`), the merge is refused forever while the message says "Wait for the sync and try again".
- **The failure message can be wrong after a timeout.** A merge that times out (60 s) or drops after the server committed shows "Couldn't merge. Nothing was changed." For `OFFLINE` and `ERROR` on merge, say the result is unknown and refresh the preview.
- **Very large merges fail with a generic error.** `input.ts` caps resolutions at 2,500, but the shared `MERGE_MAX_RESOLUTIONS` is 5,000. 500 rows times 11 groups can exceed 2,500, and the parse failure surfaces only as `ERROR`. Align the cap with the shared one.
- **The fork marker never clears.** On an existing row, the pull keeps the local `forkId` when the field is absent, and the server omits it when it is null (`sync.service.ts:917`). A cleared `fork_id` would never clear locally. Harmless today because the server never clears it.
- **A docs_offline notification can open the wrong item.** Its `rowId` falls back to the workspace id when `subjectId` is null (`notification.service.ts:144`), so the dialog opens `collection-docs` with a non-collection id.
- **Accepted gaps.** No Detach action, no fork name input (the server names the copy), and the docs list now loads on non-Pro plans when the docs modal opens (one request on open, not polling).

## Backend

Scope: `sync/fork.service.ts`, `fork-merge.ts`, `fork-ids.ts`, the `pushLocked` split in `sync.service.ts`, `sync.controller.ts` routes, `docs/docs-offline.ts` + docs/notification changes, `shared/schemas/fork.ts`, migrations `20270112100000_f6b_enum_values` and `20270112100100_fork_f6b`. Checked against F6.md "F6-03" and "User decisions for F6b". The subfolder scope was read as it landed (`scoped`, `convergedBases(..., only)`).

### Must-fix

None. What was checked and holds:
- **3-way by group hash.** One-sided change goes to that side. Both changed to different values is a conflict, and both changed to the same value converges (its base is rebased by `convergedBases`). A missing base hash counts as a conflict, the safe side. Delete versus unchanged deletes, delete versus changed is a `_row` conflict, and both deleted removes the pair. Fork-only and source-only live rows are adds with derived ids and new pairs. The base after a merge is the origin's hashes, so a group the target kept (its own change, or a conflict picked for the target) shows as a target-side change, and the next reverse merge carries it without asking again. `place` compares parents in the source id space on both sides, and the root's place is never merged. Create stores base hashes from the source row, and the fork copy hashes equal because server variables are already scrubbed and CONTENT_FIELDS cover every group column.
- **Scope.** The same `scoped()` filter is used in preview, diff and merge, and `convergedBases` is limited to in-scope pairs. Out-of-scope pending changes are therefore not rebased away.
- **Permissions.** Create checks VIEWER on the source, EDITOR on the target, team workspaces only, one non-null organization, Business on both and `assertWritable` on the target. Merge checks VIEWER on both sides (`loadFork`), EDITOR on the target and Business on both. Writes go through `pushLocked` with the caller's folder ACL, and any refusal throws inside the transaction, so the whole merge rolls back. A row id owned by another workspace throws 403 in `applyChange`, which also aborts.
- **Locks.** Create and merge take both advisory locks in ascending key order, deduplicated when the keys are equal. Every other writer takes one lock. `pushLocked` does not take a lock again. This gives no lock cycle.
- **MERGE_STALE.** Both `currentRevision`s are re-read under both locks and compared with the preview's revisions, and the plan is recomputed under the lock. The resolutions therefore apply to the same plan the user saw. The check is conservative: any write in either workspace makes the merge stale.
- **Client `forkId`.** A fork with the same id that was made by another user, or with other arguments, gets 409. Row ids are UUIDv5 of the fork id and the source id, so a client cannot aim them at another user's rows without a SHA-1 preimage. Rows from a reused id that land in another workspace hit the PK or 403, never an overwrite.
- **Secrets and data.** Only server columns are copied, and variables go through `scrubVariables`. `editors`, environments, comments and history are not copied. `fork_id` is set only on create, and no push writes it.
- **Caps.** Create allows at most 2,000 rows and 20 forks per source, and checks the plan by count (402). The source is read under its lock. Merge allows at most 500 plan rows, and the side load stops past 4,000 (422).
- **`pushLocked` split.** It is a pure move: same order (revision read, `assertWritable`, 409, apply, change log, prune, revision update) and the same broadcast after commit. Only `details.baseRevision` is now normalised through BigInt.
- **Migration.** It is expand-only and rerunnable, and the enum values are added in their own migration. `comment_id` becomes nullable, and `@@unique([userId, commentId])` lets several NULL rows coexist. The rollback note correctly says to delete `docs_offline` rows first, because the old client crashes on `n.comment` being null. Docs-offline uses a guarded UPDATE for one notification and creates nothing on a timer.

### Should-fix (medium)
1. **A delete-versus-change conflict won by the target never settles** (`fork-merge.ts:332`). When the target wins, nothing is written and the base is not updated, so every later preview in either direction shows the same `_row` conflict again. Fix: if the target kept a changed row the origin deleted, drop the pair, so the row becomes target-only and is an add the other way. If the target kept its delete, set the base to the origin's hashes, so it becomes a plain one-sided delete.
2. **Fork slots leak** (`fork.service.ts:142`). The 20-per-source count includes forks whose fork root or fork workspace was deleted (soft). There is no detach or delete, so a source can run out of forks for good. The desktop retry issue (a new `forkId` per attempt) makes this worse. Fix: count only forks whose `forkCollectionId` is live in a live workspace.
3. **Diff and status reload both whole sides on every call, with no throttle** (`fork.service.ts:251`, `:310`). That is up to about 8,000 rows plus every pair, per row expand in the dialog, per user, with no rate limit. Fix: apply `limiter` (or a looser second limiter) to `diff` and `status`. Better, have `diff` load only the pairs and the two rows it returns.
4. **A merge from a deleted fork root wipes the source subtree** (`assertLive`, `fork.service.ts:459`). If the fork root was deleted on the fork side, a `toSource` preview shows every pair as "deleted on fork, unchanged on source". Merging then deletes the whole source subtree, root included. Fix: treat a deleted fork root like detached (409) for `toSource`.

### Should-fix (low, known gaps)
- **A skipped place change is lost.** If an origin `place` change is skipped because its parent is not on the target (`fork-merge.ts:360`), the base still becomes the origin's hashes (`:374`). The next reverse merge then moves the origin row back.
- **A colliding create gives a 500.** When a create collides on row PKs (`createMany`, `fork.service.ts:219`), it surfaces as a 500. Map P2002 to 409.
- **Company is not rechecked on merge.** Merge does not check again that both workspaces are still in the same organization.
- **A notification can outlive membership.** `docs_offline` notifies `publishedBy` even if that user has since left the workspace.
