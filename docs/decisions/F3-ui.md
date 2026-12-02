# F3 UI spec: F3-02 (main), F3-01 and F3-03 (notes)

App copy is English; all text below is final. Only existing components and tokens: Button, Input, Dialog, Toaster, ConflictBanner (`components/conflict/ConflictBanner.tsx`), ConflictsModal ("Restore mine"), TopBar `SyncIndicator`, ChainSwitcher, `useWorkspaceReadOnly`, the F1 view-only hint strip, lucide icons. No new colors, fonts, timers or indicators. Everything is Tab/Enter/Space/Escape reachable, Dialogs trap focus and return it to the opener, and light/dark use the existing tokens only. Behaviour source: `F3.md`.

## F3-02 Chain boards

### Loading and the 8-board cap
- The chain panel code is a static import today (`Workspace.tsx`) and stays that way. The list comes from `chain:list` (summaries only) when the panel opens; ChainSwitcher shows names from it. Nothing is read for boards the user has not opened.
- Empty workspace (editors): the board shows an unsaved placeholder "Chain 1" kept in memory; it is saved and synced only by its first edit. Empty view-only workspace: centered muted text (text-xs text-text-muted) "No chains in this workspace yet."
- Opening a board not in the renderer cache: the canvas area shows the static muted text "Loading chain…" (text-xs text-text-muted, centered), no spinner, no skeleton animation. It is a local IPC read, so it normally never paints. Failure: error box (border-error/30 bg-error/10 text-xs text-error) "Couldn't open this chain." plus ghost "Retry"; the switcher stays usable.
- Cap eviction (9th board opened): the least recently used board that is not running and has no pending save is dropped from memory silently. No message, because the user sees no change: selecting it later shows "Loading chain…" briefly and restores it with its saved pan/zoom. A board with a running chain or pending save is never evicted (the next-oldest goes instead).
- Search in ChainSwitcher filters the summary list in memory; no per-keystroke IPC. The list is virtualized or paged by "Show more" (page 50) above 100 boards (cap is 200 per workspace).

### Saving (no new indicator)
- Writes happen on node drop, on edits and on a 500 ms debounce; never per drag move. The existing TopBar `SyncIndicator` already covers the synced state for the workspace ("Syncing…", "Synced", "Sync error", "Conflict", pending count in its tooltip). Chain boards count as pending changes in that tooltip. There is no "Saving…" label on the board and no unsaved dot.
- Board larger than the caps (`CHAIN_BOARD_TOO_LARGE`): error box in the board header, "This chain is too large to sync (max 300 nodes). Remove some nodes to save changes." The edit stays on screen but is not saved; the box clears after the next successful save. Chain count cap: switcher "New chain" shows a toast "This workspace has the maximum of 200 chains." and creates nothing.

### Concurrent edits and Restore
Rule: whole-board last-write-wins; the overwritten version goes to the conflict log.
- Your unsynced board was overwritten by a pull: the existing ConflictBanner appears at the top of the workspace. Line 1 stays "1 of your edits was overwritten by <name>"; line 2 becomes "Most recent <time> · Chain '<board name>'". (The `tableLabel` for `chain_board` is "Chain", for `globals` "Globals"; the board name comes from `label`.) The "Review" button opens the existing ConflictsModal; the row there reads "Chain '<board name>'" with the existing "Restore mine" button and dismiss. 2 clicks to restore (Review, Restore mine).
- Restore path: "Restore mine" re-applies the captured board locally and marks it dirty, so it pushes on the next sync (last-write-wins again). Toast: "Chain '<board name>' restored." If the board is open it re-renders with the restored version. Restore failing: existing ConflictsModal error handling.
- If the overwritten board is open it re-renders with the incoming version and shows an inline notice strip under the chain header (ConflictBanner strip style, border-warning/40 bg-warning/10, AlertTriangle icon, text-xs): "Updated by a teammate. Your changes are in Conflicts." with a ghost "Open Conflicts" button (opens ConflictsModal, 1 click) and a dismiss "x". Selection is cleared if the selected node vanished; results of vanished nodes are dropped. A run in progress continues on its starting snapshot and the strip adds nothing else.
- `CHAIN_STALE` (save refused because a pull changed the board since it was loaded): the renderer reloads the board from main and shows the same strip, but with the text "Updated by a teammate. Your last edit was not saved." and no "Open Conflicts" button (nothing was logged, since the edit never reached the database). The user redoes the edit on the fresh board. No toast, no modal, no retry loop. Focus stays where it was; the strip has `role="status"`.
- Both strips appear at most once at a time (a second event replaces the text, never stacks), are dismissed by "x", and clear on switching boards.

### Migration from localStorage (silent)
- Normal case: nothing visible. It runs once at startup in idle time; the boards simply appear in the switcher. No toast, no dialog.
- Failure (main rejects the payload or the write throws): the existing app is unaffected and the old data stays in localStorage. When the user first opens the chain panel in that session, a neutral strip at the top of the panel: "Your older chains couldn't be moved yet. They are safe on this device. Volt will try again next time you start the app." with a dismiss "x". No retry button, no timer. Partial result (some skipped because the workspace no longer exists): nothing shown.

### Viewer (read-only) team workspaces
Follows `F1-ui.md` F1-02 via `useWorkspaceReadOnly`; the one-time view-only hint strip is reused unchanged and the blocked-write hint ("View-only workspace. Ask a team editor to make changes.") appears on blocked attempts. Role unknown means locked.
- Locked (disabled or hidden, opacity-40 on buttons only): ChainSwitcher "New chain", Rename, Duplicate, Delete (Delete and Rename buttons are hidden, not disabled); adding a request node; connecting or deleting edges; dragging nodes; deleting nodes; NodeInspector fields (readOnly: overrides, extracts, mappings, headers); the stop-on-failure and fail-on-HTTP-error toggles (disabled, state still readable); Cmd/Ctrl+Z/paste/Delete on the canvas.
- Still works: opening and switching boards, search, pan, zoom, select, inspecting nodes, copying values, **Run / Stop** and viewing results. Running writes extracted values only to local globals, never to the team.
- Viewer pan/zoom still persist locally. No team-visible save, no conflict banner can arise.
- Typed-in credentials in chain overrides (team workspaces, editors): reuse the `a106122` warning strip in the NodeInspector header override section; no new copy.

### Pan and zoom
Stay on the device. They update the local viewport only (debounced like today, written to the `viewport` column) and never count as a change: no pending count, no sync, no conflict, no "Syncing…" flash, no dirty flag. They are not part of the Restore version.

## F3-01 Globals per workspace (GlobalsModal.tsx)
- The Dialog title becomes "Globals · <workspace name>". Intro text becomes: "Shared with your team in this workspace. Values set by scripts and chain extracts stay on this device." (personal workspaces: "Variables for this workspace. Values set by scripts and chain extracts stay on this device.")
- The list shows the shared keys (synced) and, below a muted divider labelled "On this device only", the keys written by scripts (read-only name, value, per-row delete). Only rows added in the modal are shared.
- Secret rows follow the `EditEnvironmentModal` pattern from F1-04: `KeyRound` toggle, masked value, empty masked input with placeholder "Set your value" plus the warning icon when a teammate has no value. Viewers see the list readOnly except the "Set your value" cell.
- Migrated legacy globals appear under "On this device only" in every workspace; nothing is shared until the user adds them. No migration message.

## F3-03 Mocks (CollectionMocksModal.tsx, MockSettingsModal.tsx)
- No new screen. A synced collection's mock routes appear in the existing "Mocks · <collection>" list for everyone. Editors edit them; for viewers the list is readOnly (F1 rule); per-route enable toggle is shared, so it is also locked for viewers.
- In MockSettingsModal the status strip, port and autostart are labelled local: add one muted line under the Port field, "Server status, port and autostart are local to this device. Mock routes are shared with your team." In team workspaces only.
- User decision (2026-12-02): the local mock server serves only the active workspace's enabled routes. The status strip count ("N active mocks") counts that workspace only and updates when the workspace is switched; nothing else is shown.

## Resource notes
- No new timer, listener or polling: the 500 ms save debounce is the existing one-shot timer, flushed on unmount. The two inline strips render only when an event sets them.
- No re-render per drag move: the board moves in renderer state and saves once on drop; the store holds summaries plus at most 8 boards (LRU). Pan/zoom write no store state beyond the local viewport.
- Nothing is loaded until the chain panel opens (the panel code itself is a static import); the list is summaries only; Conflicts and Globals modals load on open. Legacy check runs in idle time without importing the chain module.
- Strings and notices are static; no live counters.

## Checklist (UI tester, CDP)
1. Open chain panel: only summaries fetched; a board's data is requested on first open ("Loading chain…" visible only when throttled).
2. Open 9 boards: the 1st is evicted without any message, reopening it restores layout and pan/zoom; a running board is never evicted.
3. Drag a node for 2 s: zero `chain:save` calls during the drag, exactly one after drop (within about 500 ms); no spinner or dot appears on the board; TopBar shows Synced afterwards.
4. Pan and zoom only: no `chain:save`, no pending count, TopBar stays "Synced".
5. Two devices edit one board: the loser sees ConflictBanner "Chain '<name>'", Review opens ConflictsModal, "Restore mine" gives toast "Chain '<name>' restored." and the board returns.
6. Open board overwritten by a pull: strip "Updated by a teammate. Your changes are in Conflicts." shows; "Open Conflicts" works; only one strip at a time.
7. Force `CHAIN_STALE`: strip "Updated by a teammate. Your last edit was not saved." shows, board reloaded, no toast.
8. Fresh upgrade with localStorage boards: all boards appear, no dialog, localStorage key untouched; forced failure shows the neutral strip only on opening the chain panel.
9. Viewer workspace: New/Rename/Duplicate/Delete, add/connect/move/delete node and inspector edits are locked; Run, Stop, pan, zoom, select and search work; blocked key press shows the F1 hint.
10. GlobalsModal shows the workspace name, the "On this device only" section, and "Set your value" for secrets without a local value.
11. MockSettingsModal shows the local-state line in team workspaces; viewer cannot edit routes.
12. Light and dark themes for every strip and dialog; Tab order, Escape on Dialogs and focus return; repeated open/close of the chain panel and modals leaves no extra listeners or timers (idle CPU stays at the baseline).
