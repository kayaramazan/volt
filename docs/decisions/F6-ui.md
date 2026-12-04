# F6 UI spec: share links, folder roles, fork and merge, published docs (F6-01..F6-04 UI part)

English copy, final unless in [BRACKETS]. Assumptions until F6.md lands: links, folder roles, forks and publishing are server-backed over the existing authenticated API; docs pages are Pro and up, folder roles and fork/merge are Business [confirm with PM]; a link carries only ids, never data or secrets.

Rules. Existing parts only: `Dialog`, `Button`, `Input`, `Select`, `Tabs`, `ReadOnlyHint`, `PlanUi` (`LimitErrorBox`, `EntryView`, `PlanReadOnlyBadge`), `ConflictsModal`, `ResponseDiffModal` (diff view), `TeamMembersPanel` (member rows), `CollectionDocsModal`, toast, lucide icons, `formatRelativeTime`. Public page: `apps/web` tokens (`bg`, `bg-subtle`, `text`, `text-muted`, `error`; dark only like the rest of the site), no new styles. No polling, timers, live counters. All new modals are lazy chunks, fetched only when opened. Light/dark via tokens; no state by color alone.

## 1. Share link (F6-01)
- Where: right-click menu of a request or folder row gets `Copy link` (icon `Link`); the request tab strip overflow and the folder settings modal header get the same item. No new sidebar icon. Command palette: `Copy link to this request`.
- Action: 1 click. Copies `volt://open/<workspaceId>/<itemId>`; toast `Link copied.` Nothing else is shown, no dialog. Local-only or unsynced item: item disabled, tooltip `Sync this workspace to share links.` Signed out: hidden. Offline: works (link is built locally).
- When someone opens the link (reuses the `InviteConfirm` pattern, one lazy dialog, no auto-action):
  - Installed, signed in, has access: Volt focuses and opens the item. No dialog.
  - Signed in, no access: dialog `You don't have access to this item.` text `Ask a workspace admin to add you to "<workspace>".` Button `Close`. The workspace and item name are not revealed unless the user is a member.
  - Signed out: Volt shows the sign-in screen; after sign-in it continues to the item (link kept in main only, as for reset). Text above form: `Sign in to open this link.`
  - Item deleted: `This item no longer exists.`
  - Workspace not yet synced here: `Syncing…` then opens; error `Couldn't open this link. Try again.`
  - Not installed: the OS shows its own handler. The docs/web fallback (`/open?...`) is out of scope [recommendation: none this phase; Copy link toast offers no web URL].
- Menu item hint for viewers: also available (read access suffices).

## 2. Folder permissions (F6-02), Business
- Where: folder settings modal (existing, from the folder row menu), new tab `Access` next to existing tabs. Menu item `Folder access`. Lazy: the tab loads its data only when selected.
- Default view: line `Everyone with access to this workspace inherits its role.` with `Select` rule `Inherit workspace roles` / `Restrict this folder`. 
- `Restrict this folder`: list of members (existing member-row layout, 50 per page, `Load more`; search `Input` `Search members` above 20 members) each with a `Select`: `Can edit` / `Can view` / `No access`. Rows that differ from the workspace role show text `Overridden` (text, not color alone); inherited rows show muted `Inherited`. Owners and admins are fixed: `Can edit` disabled, tooltip `Admins always have full access.`
- Subfolders inherit from the parent; a subfolder tab shows `Inherited from "<parent folder>"` with `Override here` button.
- Save: changes apply on `Save` (1 select + Save = 2 clicks). Resetting: `Reset to workspace roles` ghost button, one confirmation (`Remove this folder's custom access?` `Remove` / `Cancel`).
- Member's view of a read-only folder: folder row gets a `Lock` icon and `aria-label` `<name>, read only`; requests inside open with the existing `ReadOnlyHint` (`You can view this folder but not edit it.`); edit/send controls follow existing viewer rules (Send stays allowed). `No access`: folder is not shown at all and does not sync to that member; deep links show the section 1 no-access dialog. Moving an item across a restricted boundary: blocked with toast `You can't move items into a folder you can only view.`
- States: loading `Loading access…`; error `Couldn't load folder access.` + `Try again`; save error under the list `Couldn't save access. Try again.`; offline: tab read-only with `You're offline. Reconnect to change access.`; non-admin editors/viewers: list visible read-only (if they can see members) with `Only admins can change folder access.`; not Business: tab shows `Lock`, body `Folder access is available on the Business plan.` + `EntryView` (`Upgrade in browser`; company members: `Ask your company admin to upgrade.`); signed out: tab hidden.

## 3. Fork and merge (F6-03), Business
- Where: collection menu (existing) gets `Fork collection` and, on a fork, `Fork status`. A fork is a normal collection in your workspace with a muted subtitle in the sidebar header only (`Fork of "<name>"`), no per-row badges.
- Fork: `Fork collection` opens a small `Dialog`: name `Input` (prefilled `<name> (fork)`), `Select` target workspace, button `Fork`. 3 clicks max (menu, Fork). Loading `Forking…`; error `Couldn't fork this collection. Try again.` Needs read access to the source; secrets/auth values are never copied (they show `Not copied` placeholders [confirm: matches sync secret rules]).
- Status: `Fork status` dialog (lazy). Text: `Behind by 3 changes` / `Ahead by 2 changes` / `Up to date`, with `Last synced <relative time>`. Buttons `Pull updates` (applies source changes into the fork) and `Review and merge back`. Counts come from one request on open, no polling.
- Review: `ResponseDiffModal`-style list of changed items (50 per page): item name, `Added` / `Changed` / `Deleted` text, checkbox each, expandable field diff; buttons `Merge selected` (disabled at 0) and `Cancel`. Merge needs edit role on the source; otherwise button replaced by `You need edit access to the original to merge back.`
- Conflicts: reuse `ConflictsModal` (`Keep mine` / `Use theirs` per item). Merge is all-or-nothing: error `Couldn't merge. Nothing was changed.`
- Destructive: `Merge selected` overwrites the source: one confirmation `Merge 3 changes into "<name>"?` with `Merge` / `Cancel`. Click count: Review, Merge, confirm = 3.
- States: source deleted or access lost: `The original collection is no longer available.` (Fork status shows only `Detach fork` with one confirmation); offline `You're offline. Reconnect to pull or merge.` (buttons disabled); viewer: Fork allowed if workspace allows creating collections, merge hidden; not Business: menu items show `Lock`, click opens `EntryView` with `Fork and merge are available on the Business plan.`; signed out: hidden.

## 4. Publish docs (F6-04), Pro and up
- Where: `CollectionDocsModal` gets a section at the top, `Public page`. Nothing new in the sidebar.
- Unpublished: text `Publish a read-only page of this collection's documentation.` Button `Publish`. Before the first publish, a short static list: `Shown: request names, methods, URLs, descriptions, examples.` `Never shown: auth settings, secrets, environment values, history, comments.` 2 clicks (Publish, confirm).
- Confirmation for publish (outward-facing): `Anyone with the link can read this page. Publish?` `Publish` / `Cancel`.
- Published: read-only `Input` with the URL `https://<host>/docs/<slug>`, buttons `Copy link` (toast `Link copied.`) and `Open`; text `Last published <relative time>`; buttons `Update page` (republishes current docs, 1 click, no confirm) and `Unpublish` (one confirmation `Unpublish this page? The link will stop working.` `Unpublish` / `Cancel`). The page is a snapshot: muted `Changes appear after you click Update page.` Authors do not need to re-publish automatically (no background work).
- States: loading `Publishing…`; error `Couldn't publish. Try again.`; offline `You're offline. Reconnect to publish.` (buttons disabled, URL still copyable); viewer/read-only: URL and status visible, controls hidden with `ReadOnlyHint` `Only editors can publish docs.`; plan read-only: `This workspace is read-only because of your plan.`; Free: section shows `Lock` + `Public docs pages are available on the Pro plan.` + `EntryView`; after a downgrade the page stays reachable for 30 days then returns 404 [confirm with PM; recommendation: unpublish at downgrade, owner warned]; signed out: section hidden.
- Secrets guard: values of auth, headers named `Authorization`, and any variable marked secret are replaced on the page by `{{name}}` placeholders; the preview text above states this.

## 5. Public page (apps/web, route `/docs/<slug>`)
- Server-rendered static content, no client JS beyond the existing layout, no polling, no analytics beyond the site default. Uses `Header`/`Footer`, `LegalLayout`-like single column (max-w prose), tokens only.
- Layout: collection name (h1), description, `Last updated <date>` (absolute, UTC, static), then a left list of folders/requests (a `nav` with `<a>` anchors; collapses into a native `<details>` `Contents` on narrow windows) and per-request sections: method + URL, description, params/headers/body tables, example responses. Code in `<pre>` with horizontal scroll, long URLs break (`break-all`). Per request anchors for linking. Large collections: sections render server-side, requests beyond 100 per page are split by folder across pages with `Previous` / `Next` links (no infinite scroll).
- Footer: `Documentation created with Volt` + link to the download page. Actions: `Open in Volt` is not offered (public readers have no access).
- States: unpublished, removed or unknown slug: existing `not-found` page with text `This page isn't available.` (same response for unpublished and never existed, so it doesn't leak existence). Server error: `Something went wrong. Try again later.`
- `noindex` by default [recommendation: noindex, confirm]; `robots` meta only; no secrets in HTML source.

## 6. Cross-cutting
- Keyboard: every control is a button/link/native select; Dialog gives focus trap, Escape, focus return. Diff list: Tab to each checkbox, Space toggles, Enter expands. Public page: skip link to content, visible focus ring from site tokens.
- Screen reader: `Locked` icons carry labels (`Business plan required`); status lines (`Link copied.`, publish results) via the existing toast live region; diff rows read `<name>, Changed`.
- Narrow window: dialogs stay `max-w-md/xl` with scrolling bodies, member and diff rows wrap (name above control), URL input truncates but is fully selectable; public page one column.
- Resource: no new always-on listener, no timers; counts and statuses fetched on open only; lists paginated (50) and bounded in memory (200 rows, older dropped with `Older items are hidden. Close and reopen to start from the latest.`).

## Open questions (recommended option first)
1. Web fallback for `volt://` links when not installed? Recommended: none this phase, desktop-only. Alt: `/open` web page with a download button.
2. Published page after downgrade? Recommended: unpublish at downgrade and warn the owner by email/toast. Alt: keep 30 days.
3. Public page indexing? Recommended: `noindex` by default, with an owner toggle later. Alt: indexable.
4. Plan gating split? Recommended: docs pages Pro+, folder roles and fork/merge Business, as in the brief. Alt: fork on Pro.
5. Merge model? Recommended: all-or-nothing with per-item `Keep mine` / `Use theirs` via `ConflictsModal`. Alt: partial merge with continue-later (more state, more RAM).
6. Is a fork a copy in the same workspace? Recommended: yes by default, target workspace `Select` optional. Alt: same workspace only.

## User decisions (approved 2026-12-04)
1. Split: F6a = F6-00 (security prerequisites + Phase 5 carry-overs), F6-01 share link, F6-02 folder permissions, F6-04 public docs; F6b = F6-03 fork and merge, as a separate PR. Fork decisions (targets, viewers forking, caps) are asked at the start of F6b.
2. Share link only points members to the item (volt://item/... and the HTTPS /l form); it grants no access, has no token or server state, never runs or edits anything, and works on every plan. The PM's "public read-only token link" option is rejected.
3. Folder permissions: allowlist ("only these members can edit"; everyone else in the workspace sees the folder read-only), set by the workspace OWNER only, Business only. Hidden (no-read) folders are out of F6.
4. Accepted as recommended: fix the docs-preview unsanitised HTML and validate volt://run|open ids first; in team workspaces only the OWNER publishes docs; published page is a snapshot refreshed with "Update"; bodies/examples off by default (opt-in per publish); noindex; a downgrade below Pro unpublishes (page 404s) and the owner is told; caps Pro 5 / Business 50 published pages; F6-00 also fixes Phase 5 Lows: own comment counted as new, self in mention list, bell shown on Free team.

## User decisions for F6b (approved 2026-12-04)
1. Fork targets: team workspaces of the same company only; no fork into personal workspaces.
2. Anyone who can read the source (viewers included) may fork into a workspace where they are EDITOR+; merging back needs EDITOR on the source; no merge-request/review flow in F6b.
3. Caps: 2,000 rows per fork copy, 20 forks per source workspace, 500 rows per merge (larger merges per subfolder; 422 MERGE_TOO_LARGE).
4. Merge model as in the F6-03 section: server-side 3-way by group hash, all-or-nothing, every conflict group must be resolved (Fork/Source) before Merge is enabled; 409 MERGE_STALE if either side moved since the preview.
5. F6b-00: when a downgrade takes a published docs page offline, the owner sees "This page is offline because of your plan" in the docs modal plus one in-app notification (F5 notifications); republishing after upgrade restores it.
