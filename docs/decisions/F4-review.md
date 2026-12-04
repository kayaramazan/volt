# F4 architect review, part 1: backend, shared, db, web

Scope: the uncommitted diff on `feat/team-phase-4` for `apps/backend`, `packages/shared`, `packages/db`, `apps/web`. The desktop is reviewed separately. Reviewed against `F4.md`, including "User decisions (approved 2026-12-03)", and dev-a's notes.

## Must-fix

**M1. A restore can silently overwrite a concurrent push. `expectedRevision` is not atomic.** (Medium, correctness.) Files: `apps/backend/src/sync/change-history.service.ts:222-250` and `apps/backend/src/sync/sync.service.ts:343-351`.
The race:
1. `restore()` reads the current row and rebuilds the values outside the workspace lock.
2. `restoreRow()` then reads `workspace.currentRevision` again and pushes with that value as the base.
3. A teammate's push that lands between steps 1 and 2 passes the 409 check.
4. The restore then writes the stale current-row values over the teammate's edit for every field that the rebuild took from `current`.

The `expectedRevision` check at line 225 has the same gap.
*Fix:* read `workspace.currentRevision` at the start of `restore()`, before `currentRow` and `valuesAt`. Pass it to `restoreRow` as an optional `baseRevision`. `restoreConflict` keeps today's behaviour. A concurrent push then answers 409 `REVISION_CONFLICT`, which the notes already document as "retry". Add a test that pushes between the rebuild and the write.

**M2. Purging old plaintext on a flip to secret misses common sequences.** (Security, approved rule "variables marked secret are never stored".) Files: `apps/backend/src/sync/change-log.ts:79-95` and `:296-306`.
`secretFlips` only reports a key that was non-secret **with a non-empty value in the row just before this push**. Two sequences leave the old plaintext in `change_log` for the whole retention window:
- `X='tok'`, then `X=''`, then mark X secret. The second entry's `before.variables` holds `tok`.
- `X='tok'`, then delete X, then re-add X as secret.

Coalescing has the same miss, because `coalesce()` only blanks `newer.flipped`.
*Fix:*
- `flipped` becomes every key that is secret in `next` and was not secret in `prev`, whether absent or non-secret, with any value.
- The bounded purge `UPDATE` also requires that an earlier entry holds a non-empty value for one of those keys (`jsonb_path_exists(before, '$.variables[*] ? (@.key == $k && @.value != "")', …)`). Adding a brand-new secret variable then does not wipe a row's variable history for nothing.
- Add both sequences to the secrets test. Its oracle stays "0 hits for every secret value".

## Should-fix (carried as known gaps unless picked up)

- **S1** `packages/shared/src/schemas/sync.ts:180`: `revisionStr` accepts 19 digits. Values above int8 max (`9999999999999999999`) reach Postgres and answer 500. Use `^\d{1,18}$`.
- **S2** `change-history.service.ts:56-62`: the read-path prune runs outside the workspace advisory lock and outside any transaction. A GET that prunes can contend with a push's flip `UPDATE` or prune on the same rows. There are lock waits, and in theory deadlocks, because the two lock rows in different orders. Run it in a short transaction behind `pg_try_advisory_xact_lock(wsKey)` and skip it when busy.
- **S3** `change-log.ts:266-278`: there is one `UPDATE` round trip per coalesced entry. A 200-change chunk that re-touches rows by the same author within 10 min (a re-sort or bulk edit) adds 200 sequential queries under the lock. That is still net fewer than the old per-row `conflict_log` inserts, but it should be one `UPDATE … FROM unnest(...)`.
- **S4** `change-log.ts:264-292`: pending entries keep references to `existing` values until the end of the push, and `createMany` is a single statement. The worst case is 500 × 256 KB, about 128 MB of transient backend heap per push. Flush the inserts when the accumulated `before` passes about 4 MB.
- **S5** `change-history.service.ts:248-249`: a restore that undeletes keeps the current `collectionId`/`parentId` even when that folder is deleted or missing. The row comes back invisible inside a deleted folder, which contradicts F4-03 "never moves a row into a deleted folder". Set the position to `null` (root) when the parent is not live.
- **S6** migration `20261220100000_change_log_f4`: add `SET lock_timeout = '5s'` at the top. Each `ALTER` takes a brief ACCESS EXCLUSIVE lock on `api_requests`, `collections`, `environments` and `conflict_log`. Queued behind a long transaction, that lock stalls every push. A timeout makes the deploy fail fast and rerun, which is safe because the migration is idempotent.
- **S7** Test gap: the design requires "initial push of 5,000 requests stays within `SYNC_PUSH_TX_TIMEOUT_MS`", and no backend test covers it. Hand it to func-f4.
- **S8** `sync.service.ts:217-242`: the pull embeds a full `{id,name}` actor in every row. A 5,000-row initial pull carries about 350 KB of duplicated names to main and the renderer. Sending ids plus one `actors` map per pull would be smaller. The desktop review will measure the cost before this is ruled on.
- **S9** Known gap: renaming a non-secret variable to a new key and marking it secret in the same edit is not linked to the old key. Rare. M2's "absent counts" rule covers re-adding under the same key.

## Accepted

- **Transactions and lock order.** The advisory lock comes first, then the workspace, the entitlements, the rows, `change_log` (lookup, insert, coalesce, flip), the prune and the revision bump, all in one transaction (`sync.service.ts:104-166`). Refused rows and `history` make no entry.
- **Hot path for a 5,000-request workspace.** Per push: one `DISTINCT ON` lookup of ≤ 500 row ids on `(workspace_id,row_id,revision DESC)`, one `createMany`, and one indexed prune. Pushes no longer write a full-row `conflict_log` snapshot per overwritten row, so the push path is lighter than before. The diff runs on stored values, so an identical autosave makes no entry. No timer, no SSE event, no dependency.
- **Scrubbing.** The diff runs on scrubbed columns for collections, environments and globals (`registry.ts:73`). `secretFlips` uses the same secret predicate as `scrubVariables`. Mocks and chain boards hold no variable values. Request auth and headers are kept in history (user decision 2).
- **Retention.** Retention is read from `EntitlementService` (grace keeps `eff.limits`). Reads filter on `at >= cutoff`. Pruning is a 500-row delete on `(workspace_id, at)`. The rebuild in `valuesAt` ignores `at`, which is safe: the `oldest - 1` window check and the per-row monotonic revision/`at` order keep pruned gaps out.
- **Permissions and IDOR.** All three endpoints call `assertRole` (VIEWER for reads, EDITOR for restore), filter `change_log` by `workspaceId`, and require `currentRow.workspaceId === workspaceId`. A row from another workspace returns empty or 404. Read-only answers 403 and a full cap answers 402 through `push()`.
- **Migration.** It is expand-only and rerunnable. The FK is inline in `CREATE TABLE IF NOT EXISTS`. `DROP NOT NULL` and `DROP CONSTRAINT` change metadata only. `ADD COLUMN` adds a nullable column with no default, so the table is not rewritten. Rollback works as stated.
- **Account deletion.** No FK remains from `conflict_log`, `change_log` or `updated_by`. `listConflicts` returns `author: null` for deleted users, and history shows "Deleted user".
- **DB growth.** The estimate holds. Fresh creates add about 250 B per row, about 1.3 MB once for 5,000 requests, pruned after the window. Coalescing slides with the latest `at` (as designed). A long continuous session by one author is therefore one entry, a known product limitation and not a cost issue.
- **Web fonts.** Local woff2 files, latin preloaded, latin-ext lazy through `unicode-range`. Same bytes as before and no build-time network.

## Rulings on dev-a's deviations

1. `entry` takes `table` and `rowId`: **accepted**, because the lookup stays on the row index.
2. An undelete by push is `op=create` with a non-null `before`: **accepted**. The UI must label it as a re-create, not a new row.
3. Restore validity is checked per field: **accepted**, because it is more precise than the note. The `oldest - 1` window check must stay, since it guards the rebuild against pruned gaps.
4. Restoring any version leaves the row live: **accepted**, together with S5.
5. `expectedRevision` → 409 `HISTORY_STALE`: **accepted**. It is only correct together with M1, which makes it atomic through the captured base revision.
6. `retentionDays`, `plan` and `accountKind` in the response: **accepted**. The account is already resolved, so there is no extra query.
7. Fonts: **accepted**. The Arial size-adjust drift (107.89% vs 107.12%) only matters during the swap period.
8. `conflict_log` tests rewritten for `change_log`, with old rows seeded for the conflict-restore path: **accepted**.

---

# Desktop (part 2)

Scope: `apps/desktop` diff — `electron/core/db/request-merge.ts`, `queries.ts`, `connection.ts`, `schema.ts`, `sync/engine.ts`, `core/history.ts`, `ipc/handlers.ts`, `preload.ts`, `src/components/history/*`, `src/lib/change-history.ts`, sidebar/editor/palette hooks. Read against F4.md, the user decisions, and dev-b's notes.

## Must-fix

**DM1. An edit made while a push is in flight leaves stale base hashes in `dirty_fields`. A teammate's later edit is then overwritten and reported as an overlap.** (Medium, data loss: recoverable only from the banner or history.)
- **Where:** `apps/desktop/electron/core/db/queries.ts:1046-1067` (`clearDirtyFlags`) and `apps/desktop/electron/core/sync/engine.ts:676,829-838`.
- **How it happens:**
  1. The user changes group A, and the push sends it.
  2. The user changes group B before the ack, so `updatedAt` no longer matches. The row stays dirty, and `dirty_fields` still holds `{A: hash before our first edit, B: …}`.
  3. A teammate pulls our A and changes A again.
  4. Our next 409 pull runs `planRequestMerge`. The remote A differs from the local A and from the old base, so it counts as an overlap and ours is kept.
  5. Our next push re-sends our older A over the teammate's newer edit. The banner says "Your newer edit replaced X's change". That reverses the approved "later push wins" rule. Our own pushes never come back in a pull, so nothing corrects the base afterwards.
- **Fix:** when a request is sent (`engine.ts:676`), keep the 10 group hashes of the sent values next to `sent`. They are dropped with the chunk, at about 10 × 8 B per row. In the `clearDirtyFlags` mismatch path, rebase `dirty_fields` for each listed group:
  - current hash == sent hash: drop the group (nothing of ours is unpushed);
  - otherwise: base = sent hash.
- **Test:** edit A, push; edit B during the push; a teammate changes A; then pull. Expect the teammate's A to be taken, our B kept, and no conflict record.

## Should-fix (carried unless picked up)

- **DS1** `request-merge.ts:120-129`: the base hash is 32-bit FNV-1a. On the "edited and put back" path (`:188`), a collision takes the remote value and silently drops our edit, with no conflict record. The chance is about 2⁻³² per check, so the risk is tiny, but the fix costs almost nothing: use a 64-bit hash (two FNV passes with different offsets, or `crypto.createHash('sha1')` cut to 16 hex). Existing 8-hex bases can still be read, because a mismatch only falls back to the overlap path.
- **DS2** `src/lib/change-history.ts:276-296`: `prependFresh` skips entries by revision, but a coalesced server entry moves its revision up. While the panel is open and the same author keeps saving, the old top row stays as a duplicate. Opening it returns `HISTORY_NOT_FOUND`, shown as "unavailable". Fix: drop loaded rows newer than the fresh page's last revision that the fresh page does not contain.
- **DS3** (test for func-f4): an editor draft opened before a merge and saved after it must not revert the groups that came from the teammate. `updateRequest` records every group where the draft differs from the merged row as "ours". The draft-baseline logic in `stores/drafts.ts` should rebase on the merged row, but I did not verify that, because the file was outside my read scope.
- **DS4** `engine.ts` `RESTORE_TIMEOUT_MS = 60_000`: the restore POST holds the workspace sync lock for up to 60 s. That blocks push and pull for the workspace on a slow server. 20 s, matching history reads, is enough.
- **DS5 (S8 from the client side):** the pull's `{id,name}` per row is copied into 3 SQLite columns. The transient pull JSON grows by about 60 B per row, about 300 KB on a 5,000-row initial pull, and the renderer's request objects grow by the same amount. This is within budget and stays carried. A later improvement is ids plus one `actors` map per pull, which would only change the server and `editMeta`.

## Accepted

- **Merge groups and boundaries.** The groups match F4-04. `address` and `body` keep the fields that derive from each other together. Placement always follows the server. Local moves, deletes, imports, duplicates and unparks (`queries.ts:344,553,627,1733`) set `dirty_fields` to NULL, which means the whole row. Comparisons use canonical JSON, so jsonb key order does not create false changes.
- **Rows edited offline for days.** Each pulled version moves the group base to `remoteHash`. Successive pulls therefore merge correctly. Old dirty rows have NULL and keep the old behaviour.
- **Phase 8 interaction.** Parked and discarded rows get `dirty=0` with a stale list. That list is ignored, because `parseDirtyFields` only runs on dirty rows and `updateRequest` starts a fresh list when the row was clean. Read-only or VIEWER workspaces skip the merge (`workspaceWritableTx`), so their behaviour is unchanged and they do not conflict with the trigger.
- **"Restore theirs".** It goes through `updateRequest` with only the overlap columns. The `_replaced` and `_label` keys are ignored by the patch. The restored groups get correct bases, and the next push wins.
- **Local migration.** It runs in one transaction with a `PRAGMA table_info` guard. It is rerunnable, the columns are nullable, there is no backfill, and an old desktop ignores the columns.
- **Restore on the client.** It runs under the workspace lock, in this order: push pending edits, return `PENDING_EDITS` if the row is still dirty, POST with `expectedRevision` set to this device's row revision, then pull. With backend M1 this is atomic. No retry loop.
- **Resources.**
  - Timers: none new, apart from the per-request `AbortSignal.timeout`.
  - Lazy loading: the panel is a lazy chunk mounted only while open and signed in.
  - Memory: bounded at 500 rows and one diff (20 KB per field unless "Show all").
  - Cleanup: in-flight requests are capped at 16, aborted on unmount and on logout, and the map empties in `finally`.
  - Refresh: the panel refetches the first page on `data:changed` only while it is open.
  - "Last edited" line: no request; the relative time is computed at render.
  - Folder tooltip: computed on hover, with no new DOM.

## Rulings on dev-b's deviations

1. `dirty_fields` as `{group: baseHash}`: **accepted**. It is needed to tell an overlap from a one-sided edit. It becomes correct with DM1 and stronger with DS1. Reading a bare array is a sound fallback.
2. "Your newer edit replaced X's change…" with "Restore theirs": **accepted**. On the merging device the record holds the teammate's value, so "Restore mine" would have been wrong there.
3. No Merged/Replaced badges in the list: **accepted**. The server does not record merges, and adding that would be new server state for a cosmetic label.
4. The newest entry shows "This is the current version.", except a delete entry, which restores to `revision - 1`: **accepted**.
5. Viewers never merge: **accepted**. A viewer's rows cannot be dirty (the read-only trigger), so user decision 4 ("viewers also see the Merged toast") has no case to apply to. Tell the user it is moot.
6. Component state instead of TanStack `useInfiniteQuery`: **accepted**. It is bounded to 500 rows, everything is discarded on close, and in-flight requests are aborted. It meets the F4.md memory bound without the query cache's `gcTime` retention.
7. `auth:status` returns a desktop-only `userId`: **accepted**. It is the user's own id and exposes no new data.
8. `clearDirtyFlags` added to the scan-test exemption list: **accepted**. It writes only bookkeeping columns (`remote_revision`, `dirty`, `dirty_fields`, the last-edited columns) and never touches mocks.
