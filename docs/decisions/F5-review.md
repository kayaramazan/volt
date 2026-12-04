# F5 review

## Backend

Scope: uncommitted backend, shared and db diff on `feat/team-phase-5` against `docs/decisions/F5.md` (including the approved user decisions). The desktop is not reviewed here.

### Must-fix

1. **`notifications` has no index on `comment_id` or `workspace_id`.** See `packages/db/prisma/migrations/20261230100000_collab_f5/migration.sql:39-40` and `packages/db/prisma/schema.prisma` (model `Notification`). The only indexes are `(user_id, comment_id)` and `(user_id, id DESC)`, and neither starts with `comment_id` or `workspace_id`. Three paths therefore scan the whole table:
   - the `ON DELETE CASCADE` from `comments` (every comment delete, `collab.service.ts` `remove`);
   - the cascade from `workspaces` (workspace and team delete);
   - `addMentions`' `updateMany where commentId` (`notification.service.ts`, edit path).

   At 500 rows per user the table reaches millions of rows. A single comment delete then holds row locks during a sequential scan. Fix: add `@@index([commentId])` and `@@index([workspaceId])` (`CREATE INDEX IF NOT EXISTS`) to this migration. It has not shipped, so the fix is free now and needs a new migration later.

No security must-fix was found. Authorization holds on every endpoint:
- `GET/POST /collab/comments`, `GET /collab/members` and `POST /sync/presence` go through `CollabGate.read/write` → `assertRole` and a team-workspace check.
- `PATCH` and `DELETE` load the comment first, then authorize against that comment's own workspace, and answer 404 for a non-member.
- Notifications are scoped by `userId`. Reads join current team membership and `deletedAt IS NULL`, so a removed member gets no excerpts.
- `assertLiveRow` stops cross-workspace row ids.
- SSE `comments`, `notify` and `presence` events carry ids only. `notify` goes only to the recipient's connections.

### Should-fix (short list)

1. **A removed member's open SSE stream keeps receiving workspace events.** `sync-stream.service.ts` `subscribe`. This was already true for `change` events. F5 adds the teammates' `presence` (userId and rowId) and `comments` ids to what the stream carries. The removed user's own presence entry also stays visible to others until their socket closes. Fix: tag each tracked connection with its workspaceId. On member removal or team leave, complete that user's connections for the team's workspaces. `userConns` already holds the subjects, so this needs no new structure.
2. **One user can fill a workspace's 200-entry presence cap.** `sync-stream.service.ts` (`conns.size < PRESENCE_MAX_ENTRIES`). Opening 200 streams denies presence to everyone else, viewers included. Fix: cap the tracked connections per user per workspace (for example, 5). Extra connections get `hello` without an entry, as the 201st connection does today.
3. **Case-insensitive email matches use `mode: 'insensitive'` (ILIKE), which cannot use the btree `@@index([email])`.** Affected: `notification.service.ts` `invites` and `account-notifier.ts` `notifyInvitee`. Each bell open and each invite does a sequential scan of `team_invites` or `users`. Fix: compare the normalized email with an exact match (if emails are stored normalized), or add a `lower(email)` index.

### Known gaps (accept, document)
- The `collab` flag for presence is fixed when the stream is subscribed. After an upgrade mid-stream, `POST /sync/presence` answers `PRESENCE_UNKNOWN` until the client reconnects. After a downgrade it answers 402. This is advisory only.
- The 1,000-per-row cap is a `count` outside the transaction, so concurrent posts can exceed it slightly. The rate limit (20/min per user) bounds the overshoot.
- The dev notes say DELETE needs the feature after a downgrade. The code (`collab.service.ts` `authorize(..., { plan: false })`) allows delete on read access. The code is the right behavior, because an author can still remove a leaked secret. Correct the notes and add a test: delete after downgrade answers 204.

### Checked and fine
- **Migration:** expand-only and rerunnable (`IF NOT EXISTS`, constraints inline, no change to existing tables). All FKs cascade. There is no FK on `row_id` or `author_id`, as designed. Rollback by reverting the backend is valid.
- **Gating:** `collaboration` is true only for BUSINESS. Order: 404 → 403 `PLAN_READ_ONLY` → 402. Reads are allowed after a downgrade. `collab` in `GET /workspaces` comes from the account row already loaded, with no extra query.
- **Memory:** `workspaceStreams` is ref-counted and deleted on the last teardown, which fixes the old leak. `presence` and `userConns` are cleaned up in the same teardown. Every limiter has `maxKeys` set. The presence limiter counts only known connections. No new timers. On shutdown, `takeUntil` ends the streams.
- **Mentions:** at most 10, deduped, only current team members (invitees and non-members are dropped). A self-mention creates no row. An edit notifies only newly added mentions. Notification rows are written in the comment's transaction, and the trim to 500 per user runs on each insert.

## Desktop

Scope: uncommitted `apps/desktop` diff (`electron/core/collab/*`, engine hooks, IPC, preload, main, collab store/hooks/components) against F5.md and F5-ui.md including the approved user decisions.

### Must-fix

1. **Presence is never announced after a cold start or sign-in.** `engine.ts:169` (`openStreams()`) runs before `engine.ts:186` (`refreshRemoteWorkspaces()`, async network call), so the stream's first events (`hello`, `presence:snapshot`) usually arrive while `flags` is still empty. `hub.ts:240` (`if (!flags.has(workspaceId)) return;`) drops them before the `switch`. When `setFlags` then turns the flag on, `scheduleAnnounce` (`hub.ts:138`) finds no `connectionId` and returns. Result: no presence POST and no snapshot for the whole session, until that stream happens to reconnect. `resetCollab()` on every `stopSync` clears flags, so each sign-in hits it again. Fix: store `hello` (connectionId, one string per open stream) and `presence:snapshot` (the server only sends it for collab workspaces) before the flag check; in `setFlags` do not call `workspaceGone` for ids that are merely not flagged (only for ids no longer in `knownIds`). Stream close (`engine.ts` `finally`) stays the only other place that clears a connection. Add a hub test: `hello` then `setFlags([ws])` posts the current row.
2. **Closing the window on macOS leaves presence announced.** `main.ts:93-103`: on macOS the window is destroyed, the app and its SSE streams keep running. `attachCollabWindow` (`collab/ipc.ts:37-40`) only removes the `powerMonitor` listeners on `closed`; the hub keeps `visible = true`, the last `view` and `panel`. Teammates keep seeing this user "viewing" the last request indefinitely, which breaks approved decision 4 (presence clears when the window is hidden). Fix: in the same `closed` handler call `collabHub.setVisible(false)`, `collabHub.setView(null, null, [])` and `collabHub.setPanel(null)`. Also initialise from the window at attach (`collabHub.setVisible(win.isVisible() && !win.isMinimized())`): the window is created with `show: false` (`main.ts:192`), so the first `show` event then flips it on, and a re-created window starts consistent.

No security must-fix found:
- **Secrets cannot reach the server unless the user picks "Send anyway".** `comments:create` and `comments:update` both run `secretGate` in main before `authedFetch` (`client.ts:133-151`); the renderer gets key names and the redacted text only, never the value. Values come from `variable_local_values` of keys marked secret in environments, folders and globals of that workspace; all write paths store `variables` via `JSON.stringify`, so the `LIKE '%"secret":true%'` prefilter matches. Logs carry only the op name (`ipc.ts:96`); `runtime.ts:29` logs an error message only.
- **IPC surface is closed.** `collab:call` is a zod discriminated union of fixed ops; every id is `uuid()`, `table` is an enum, `before` is length-capped and passed through `URLSearchParams`, path ids through `encodeURIComponent`, and every path is a literal `/api/collab/*` or `/api/notifications*`. The renderer cannot reach any other endpoint or method. `allowSecret` is renderer-controlled by design (decision 2).

### Should-fix (short list)

1. **Comments open on never-pushed rows.** F5.md requires the panel disabled until `remoteRevision > 0`; `CollabBar.tsx` `CommentsButton` has no such check, so a new local request opens the dialog and shows a `NOT_FOUND` error from the server.
2. **`comments:update` trusts the renderer's `workspaceId`** for the secret check (`ipc.ts:66-71`). Correct today because the dialog always passes its own target, but a wrong id checks the wrong workspace silently. Acceptable if documented; better to send the comment's workspace from the loaded list item.

### Checked and fine
- **Timers and polling:** none added. Only `AbortSignal.timeout` per request (cleared with the request). Unread: one fetch after the first workspace list, then on `notify` (coalesced, one follow-up at most), on mark-read, and once on show after a hidden `notify` or a failed fetch.
- **Nothing runs when off:** non-flagged workspaces return early in `handleEvent`; `notify` is ignored until `started`; signed out, every client call returns `SIGNED_OUT` before any fetch; `stopSync` (logout, 401) runs `resetCollab`, aborts in-flight requests and bumps `epoch` so late results are dropped.
- **Memory bounds:** presence ≤ 200 entries per workspace (`setEntry` and snapshot both capped); `connections`, `sent`, `queued` keyed by workspace; in-flight request map ≤ 8 and cleared in `finally`; renderer gets ≤ 4 watched rows × 20 user ids; comment pager stops at 4 pages, notifications at 3; dialogs are `lazy()` and abort their keyed requests on unmount.
- **Listeners:** `onVoltEvent` subscriptions in the bridge and the comments panel are removed on unmount; the panel sends `panel: null` on close; `powerMonitor` listeners are removed on window `closed`.
- **Hidden-window batching:** unread and presence emits are held while hidden and sent once on show (`publishPresence(force)` only if something was held); `comments` events are dropped while hidden or when no panel for that row is open.
- **Sync engine races:** the hub never touches the database or the per-workspace queue; `handleSseEvent` only forwards; the secret check is a synchronous read on the main thread. A presence POST that resolves after a reconnect is discarded by the `connectionId` comparison in `drain`. Sync invariants (workspace discovery, 409 pull-then-retry, per-workspace serialization, history never syncs) are untouched.
