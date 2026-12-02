# F3 architecture review (2026-12-02)

**Verdict: approve with required fixes.** Scope: `git diff main` plus untracked files on `feat/team-phase-3`, without build output or `test-ui/`. "Verified" means I read the code path. "Inferred" means I reasoned about it and did not execute it.

## Deviations
| Item | Verdict |
|---|---|
| F3-01 flag `migrate.globals.workspace.v1` | Accepted |
| F3-01 `volt.globals.get` returns text | Accepted (same as Postman). Mention it in the release notes |
| F3-01 disabled shared key wins over a local value | Accepted (same rule as environments) |
| F3-01 Globals tab reuses the GlobalsModal editor | Accepted |
| F3-02 stale guard on `updated_at` (`baseUpdatedAt`) | Accepted. See R7 |
| F3-02 local `node_count`/`edge_count` | Accepted |
| F3-02 in-memory placeholder, persisted on first edit | Accepted |
| F3-02 device-only legacy copies | Accepted. See R4 |
| F3-02 chunked import, `setImmediate`, renderer fingerprint | Accepted |
| F3-02 server 200-board cap | Accepted. Enforcement path = defect (a) |
| F3-02 serialized saves; pinned LRU may go over 8 | Accepted. Follow-up F1 |
| F3-02 one `data:changed` event per registry table | Accepted. Follow-up F2 |
| F3-03 per-workspace merge in `sync.backfill.<ws>` | Accepted |
| F3-03 backfill re-fetches collections, applies only `mocks` | Accepted. Cost: see R5 |
| F3-03 no `mocks` push before the merge ran | Accepted in principle. The gate is wrong: R1 |
| F3-03 `mocks.pending` id → updated_at | Accepted |
| F3-03 over-cap lists stay on the device; no `mocks` without `tables` | Accepted |
| F3-03 `mock:setWorkspace` plus `invalidateMockRoutes()` | Accepted |

## Required fixes (by severity)
**R1 High, silent mock loss (verified).** `engine.ts` `dirtyChanges`: `mocksOn` reads the in-memory `serverVersion`, which is 1 after start and after `stopSync`. `startSync` runs the push tick at 5 s. Existing workspaces are first pulled only at the 30 s tick or on an SSE event. So a mock edit pushed in that window (or an offline edit) goes out without `mocks`, `clearDirtyFlags` acks the row clean, and the next pull of that collection overwrites the local list through `planPulledMocks` (row not pending), with no conflict. **Fix:** persist the last seen `syncVersion` in app_state (one key) and initialise `serverVersion` from it. Base `mocksOn` on the persisted `mocks` entry of `sync.backfill.<ws>`, not on the in-memory number.

**R2 High, lost conflict record (verified).** `pullWorkspaceLocked`: the regular changes are applied and `remote_revision` moves first. Then `backfillLocked` can rethrow an unreachable error, so `recordConflict` and `emitDataChanged` never run for the overwrites that were just applied. **Fix:** record conflicts and emit before the backfill, or make `backfillLocked` never throw (return null).

**R3 Medium-high, server disk (verified).** `sync.service.ts` `upsertRow`/`deleteRow` `default:` call `logConflict` on every update of an existing row. Every autosave push of a board therefore writes up to 512 KB to `conflict_log` (rule 3.3-8). **Fix, in the not-yet-deployed migration:** add `updated_by UUID NULL` to both new tables, set it on upsert and delete, and log only when `existing.updatedBy !== userId`. Expand-only, no extra query.

**R4 Medium, local data loss (verified).** `refreshRemoteWorkspaces` `hasUnpushed` counts only `dirty=1`. When access to a workspace is lost, its device-only boards (`dirty=0`, `remote_revision '0'`) are hard-deleted, and they exist nowhere else in SQLite. **Fix:** count live device-only boards as unpushed and keep the workspace as an offline copy.

**R5 Medium, first sync cost (verified path, size inferred).** For a newly joined workspace (`since=0`) the backfill downloads every board and every collection a second time. On the first v3 pull, the regular pull also fetches the tables the backfill fetches again. **Fix:** after a `since=0` pull, mark the registry entries done and run the mocks step on the same response (the "pending rows the server lacks → dirty" pass). Otherwise, leave tables still waiting for backfill out of the regular pull's `tables`.

**R6 Medium, budget (defect d, measured by tester).** 178 ms in one block is over the 100 ms budget and breaks rule 3.3-3. **Decision: restructure the apply, keep the payload.** `applyChanges` runs in chunks (about 1,500 nodes or 2 MB of change data), each chunk in one transaction (also faster than one transaction per change), with a one-shot `setImmediate` between chunks. The workspace lock stays held throughout. Conflicts are recorded per chunk, and `setWorkspaceRemoteRevision` runs only after the last chunk. Why this stays consistent: push and pull are still serialized. A crash re-pulls from the old `since` and the re-apply is idempotent (the `same` check). An edit made during a yield makes its row dirty, and the next chunk records it as a normal LWW conflict. The ~106 MB transient heap is accepted for Phase 3 under the caps and goes in the phase report. Only pagination removes it.

**R7 Low (verified).** `applyPulledDoc` writes `updated_at = Date.now()`. Local writes use `nextTs`, which can run ahead of the clock, so a pull can write the renderer's base value back and the stale guard misses it. **Fix:** on a content change, use `max(ts, existing.updated_at + 1)`.

## Known defects: how to fix
(a) The server returns a distinct `CHAIN_LIMIT` code. The desktop then turns the batch's never-synced new boards into device-only copies (newest first), retries once, and shows the "stays on this device" strip. No protocol change and no parking. (b) Sanitise node by node: drop invalid nodes and their edges, import the rest as device-only, never drop the whole board. The legacy key stays as the backup. (c) A row that carries the user's own edits (pending mark 0, or dirty and not pending) keeps local on the same id. This applies in `planPulledMocks` and in the non-pending dirty branch of `applyMocksBackfill`, which today also replaces the whole local list.

## Pagination decision
Not in Phase 3. It must land before F4-01/F5-01 add growing registry rows and before any cap is raised. Shape: optional `limit` on pull. The server returns a revision-ordered prefix with `hasMore` and `currentRevision` = the last revision included. The desktop loops under the lock and saves `remote_revision` per page. Old desktops are unchanged. The server builds the same up-to-100 MB response in memory for any VIEWER's `since=0`, so the server side also needs it.

## Follow-ups (later phase)
F1 Pin only the current workspace's active board in the LRU. Today every workspace's active board is pinned. F2 Emit `data:changed` only for tables that changed; today one pull triggers 5 `sync-status` invalidations. F3 Rollback runbook: after the down SQL and a redeploy, desktops never re-upload (backfill done, rows clean), so a `SYNC_VERSION` bump that re-marks rows dirty is needed. F4 `request:send` without `workspaceId` writes globals to `guessActiveWorkspace()`. F5 The renderer hashes the raw legacy keys on every start until the key is removed. F6 `conflict_log` retention (F4-01). Not executed by anyone: `queries.ts` (better-sqlite3 ABI) and the IPC handlers. R1, R2 and R4 sit in those paths.
