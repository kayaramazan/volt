# F4 UI spec: change history (F4-02, F4-03, F4-04 UI part)

English copy, final unless in [BRACKETS]. Designed against assumptions (F4.md did not exist yet; align when it lands): history is fetched from the server 50 rows per page, only when the panel opens, nothing stored locally; each entry has who, when, operation, and changed fields with before/after; secrets never appear; viewers read, editors and up restore; plan read-only blocks restore; retention Free 7 / Pro 30 / Business 90 days.

Rules. Existing parts only: `Dialog`, `Button`, `Tabs`, `CodeEditor` (read-only), `ConflictBanner` strip style, `ReadOnlyHint`, toast, lucide icons, `formatRelativeTime`. No new colors, fonts or styles. No timers, polling, animation loops or live counters: relative times are computed when a row renders, never ticked. Light and dark via tokens. No state by color alone (icon or text always).

## 1. Where "Last edited by" appears
- Request: one muted line (`text-[11px] text-text-muted`) directly under the URL bar row in `RequestEditor`, above the tabs: `Last edited by Ayse · 3 min ago`. It is a button (text link style, opens the history panel). Your own edits: `Last edited by you · 3 min ago`. Nothing is shown for requests never synced (no server data) or when signed out.
- Folder: the same line at the top of the folder's settings surface that already exists (collection auth/docs modal header), and in the sidebar folder row tooltip (`Last edited by Ayse · 3 min ago`). The sidebar row itself gets no new text, so the tree DOM stays the same.
- Data source: the sync pull already carries `updatedBy` and `updatedAt`; this line costs no extra request. Absolute time in the `title` tooltip (`Dec 3, 2026, 14:05`).

## 2. Opening the panel
- Click the "Last edited by" line (1 click), or right-click menu on a request or folder: `Change history`, or command palette entry `Change history for this request` (works for the active request or selected folder). Keyboard: palette, or Tab to the line and Enter. No new global shortcut.
- Panel is a `Dialog` (`max-w-3xl`, title `Change history`, description `<request or folder name>`), lazy-loaded: the module and the first 50 rows are fetched only on open. Closing discards everything; Escape closes; focus returns to the opener (Dialog already does this).
- Layout: list of entries, newest first. Each entry is a row button (aria `aria-expanded`): chevron, operation icon, summary, `by <Name>`, relative time. Expanding a row shows its diff (section 3) and the Restore button. One row open at a time.

## 3. Entry row and diff
Row summary text by operation: `Edited Headers, Body` (up to 3 field names, then `and 2 more`), `Created`, `Renamed from "<old>"`, `Moved to <folder>`, `Deleted` (folder or request deleted; restore brings it back), `Restored an earlier version`. Merge entries (section 6) add a `Merged` badge with text, not color.

Diff (expanded row), one block per changed field, field name as heading:
- Scalar fields (name, method, URL, description, auth type): two lines `Before` and `After`, monospace, removed line with `-` prefix and `text-error`, added line with `+` and `text-success` (prefix makes it readable without color).
- Headers and params: a small table, one row per changed key: `+ Authorization` added, `- X-Old` removed, `~ Accept` changed with `old value -> new value`. Disabled toggles read `enabled -> disabled`. Max 20 keys shown, then `and 14 more changes` with a `Show all` button.
- Body and JSON: `CodeEditor` read-only, language json (or text), showing before and after stacked with the same `Before` / `After` labels; bodies over 20 KB are cut: `Large body: showing the first 20 KB.` plus `Show all`.
- Secrets: values the server marked secret print `Hidden (secret)` for both sides; the field name still shows. Auth fields show only `Auth changed`, never values.
- No before value (created): only `After`. Deleted: only `Before`.

## 4. Restore (F4-03)
Generalises the conflict restore path.
- Button in the expanded row: `Restore this version` (RotateCcw icon, primary). Visible to editors and up; for viewers it is replaced by muted `Viewers can't restore versions.`; for plan read-only it is disabled with tooltip and muted line `This workspace is read-only because of your plan.`; offline: disabled, `Connect to the internet to restore.`
- One confirmation step, inline in the row (no second dialog): the button turns into `Restore "<version time>"?` text with `Restore` (primary) and `Cancel` (ghost). Body: `This replaces the current version. The current version stays in the history, so you can undo this.` Click count: expand row, Restore, confirm = 3 clicks.
- Result: panel stays open, a new top entry appears (`Restored an earlier version`), toast `Version restored.`. The open request tab re-renders with the restored values; unsaved local edits in that tab are replaced, so if the tab is dirty the confirmation adds `Your unsaved changes in this tab will be lost.`
- Restore of a deleted request/folder: toast `<name> restored.`; it reappears in the sidebar.
- Failure: inline error box under the row (`border-error/30 bg-error/10 text-xs text-error`): `Couldn't restore this version. Try again.`; 403 plan: the read-only text above; 409 (changed again meanwhile): `Someone changed this just now. Reload the history and try again.` with `Reload` button.

## 5. List states
- Loading: `Loading history…` (static text, no spinner; one skeleton-free line).
- Empty: `No changes yet. Edits will show up here.`
- Error: box `Couldn't load history.` + `Try again` button. Old server (no endpoint): `This server doesn't keep change history.`
- Offline: `History needs an internet connection.` + `Try again`. Entries already loaded stay visible and readable.
- Pagination: 50 rows per page; at the end of the list a `Load more` button (Enter-activatable, shows `Loading…` while busy). No infinite scroll, no auto-fetch. Loaded pages are kept in component state only (bounded to 10 pages, 500 rows; beyond that `Load more` is replaced by the retention line and `Older changes: close and reopen to start from the latest.` is not needed because retention bounds the list anyway).
- Retention line at the end of the list (always shown once the last page is loaded), muted: `History is kept for 30 days on your plan.` (7 / 30 / 90 by plan, value comes from the server). Personal Free and Pro only: add ghost button `Keep history longer` (ExternalLink icon) opening the web plan page via the F8 handoff (`Upgrade in browser` wording for Free, `Manage plan in browser` for Pro); Business and company members see no button. Free: `History is kept for 7 days on your plan.`

## 6. Merge notice after sync (F4-04)
No new surface for the common case. Two situations, using the existing `ConflictBanner` slot and `ConflictsModal`:
- Different fields (merged, nothing lost): no banner. A toast once per sync batch: `Merged your changes with Ayse's edit to "<request>".` for one, `Merged your changes on {n} requests.` for several; action link `View history`. The history shows a `Merged` entry with the diff of both sides.
- Same field (overlap): newer wins, the older value is kept one click away. The warning banner uses the existing text pattern: `1 of your edits was overwritten by Ayse` (unchanged `ConflictBanner`), and its `Review` opens the existing `Resolve conflicts` modal where `Restore mine` already works. In the history, the overwritten field is marked with a `Replaced by newer edit` text badge and the same Restore button restores the older value (click path: banner Review -> Restore mine = 2 clicks).
- If the overwrite is the other person's value (mine was newer): no banner for me; the history entry says `Kept your newer value for URL` as plain text.

## 7. Accessibility and narrow windows
- Dialog gives `role="dialog"`, labelled title, focus trap, Escape. List is `role="list"`; each row button has `aria-expanded` and `aria-controls` for its diff region (`role="region"`, `aria-label="Changes in this version"`). Tab order: close, entries, Load more, retention button. Arrow keys not required. Restore confirmation moves focus to `Restore`; Cancel returns focus to the row button; after success focus moves to the new top entry.
- Add and remove markers use `+`/`-`/`~` symbols and text labels, never color alone. Diff blocks are selectable text.
- Narrow window (under about 640 px): dialog goes full width; row summary wraps to two lines (`by Name · time` on the second); before/after stack vertically (already the default); header/param tables scroll horizontally inside their block; the "Last edited by" line truncates with an ellipsis and keeps the time visible (`truncate` on the name part only).

## 8. Resource notes
Panel code is a lazy chunk. Nothing runs while closed; the "Last edited by" line uses data already pulled. No new listeners; one request per page, aborted if the panel closes. No local table or cache.

## Open UI questions
1. Folder placement of "Last edited by": the collection settings modal header and the row tooltip, or a permanent line inside the sidebar row (costs tree density)? Recommendation: modal and tooltip only.
2. Should viewers see the `Merged` toast? Recommendation: yes, it is informational and read-only.
3. Confirm the 20 KB body cap and 500-row in-memory bound with the architect.

## User decisions (approved 2026-12-03)
- "Last edited by": as this spec says (request: line under the URL bar; folder: collection settings modal header + sidebar row tooltip, no permanent sidebar line). This overrides F4.md "Needs user" 5.
- Viewers see the "Merged" toast. 20 KB body cap and 500-row in-memory limit accepted.
- Same-field overlap: later push wins, older value kept in history and the banner.
