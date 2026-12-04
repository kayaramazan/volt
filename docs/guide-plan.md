# User guide — content plan (v1)

Output: `apps/web/content/guide/<slug>.md`, English, published at `/guide/<slug>/`. Two writers, batches at the end.

## Ground rules for writers

- **Write about what the code does.** If this plan and the code disagree, the code wins. Tell the lead about the mismatch.
- **Plan facts:** take every number from `packages/shared/src/plans.ts` (`PLANS`, `PLAN_TRIAL_DAYS` = 7, `PLAN_GRACE_DAYS` = 14). Never write a price. Phrase limits as "the Free plan includes 3 synced workspaces", and link to `/pricing/` for the current table.
- **Plan tag:** put one tag line under each feature heading, for example `Plan: Free, Pro, Business`. "Business" also covers a Business trial and the grace period (F5/F6 user decisions).
- **UI labels:** copy them exactly, in bold. The labels quoted below were taken from the source. Check them again in the named file before using them. Shortcuts: ⌘N new request, ⌘↵ send, ⌘S save, ⌘K command palette. Give the Ctrl equivalent for Windows/Linux.
- **Screenshots:** name them `<slug>-<n>-<light|dark>.png`. Use dark only where marked "L+D". Use seeded demo data with no real tokens, emails or hosts (example.com, Ada/Lin as people). Capture over CDP (memory: "Volt UI driving via CDP").
- **Voice:** follow `docs/07-website-content.md` §0. Use second person and short steps, with no marketing claims.
- **Frontmatter:** use the schema from the guide infra (dev-guide-infra). At minimum: `title`, `description`, `order`, `section`.

---

## Section 1 — Getting started

### `getting-started` — Install Volt and send your first request
Purpose: get from download to a response in under a minute, with no account.
Tasks:
1. **Install:** macOS dmg, Windows exe, Linux AppImage or deb. Download links and minimum OS versions are placeholders in `site.ts` `release`, so link to `/download/` and give no versions.
2. **First launch:** the **Welcome to Volt** page offers **Start fresh**, **Import** and **Sign in**. You never need an account.
3. **First request:** press ⌘N or use **New request (⌘N)** in the sidebar. In the **New request** dialog pick Type **HTTP**, a Method and a Name, or choose **Open scratchpad**. Enter a URL and press **Send (⌘↵)**. Read the response in the **Body** tab.
4. **Save:** press **Save (⌘S)**. The indicator changes from **Unsaved** to **Saved**.
5. **Get around:** the command palette (⌘K), workspaces (**New workspace** in the top bar), **Settings** → **Theme** (**Light**, **Dark**, **System**).
Plan: Free (all of it, offline).
Screenshots: (1) Welcome page, L+D. (2) Main window with a sent GET and a JSON response, L+D (this one also serves as the guide index hero).
Sources: `apps/desktop/src/pages/WelcomePage.tsx`, `components/modals/NewRequestModal.tsx`, `components/request/RequestEditor.tsx`, `components/layout/TopBar.tsx`, `components/modals/CommandPalette.tsx`, `components/modals/SettingsModal.tsx`, `site.ts` (`release`, `proof`), `docs/07-website-content.md` §4.

### `import` — Bring your collections from Postman, Insomnia, OpenAPI, cURL, HAR
Purpose: migrate in one step.
Tasks:
1. Open **Import** from the sidebar or the Welcome page. Either pick a file or use **Or paste content**.
2. Supported formats: Postman v2.1 (collections and environments), Insomnia v4, OpenAPI 3, a pasted cURL command, HAR.
3. What gets carried over and what doesn't. Read the importers to find out.
4. **Export:** use **Export…** on a collection's **More actions** menu. Targets are Postman, Insomnia and OpenAPI.
Plan: Free.
Screenshots: (1) Import dialog with a cURL command pasted, light.
Sources: `components/modals/ImportModal.tsx`, `components/modals/ExportCollectionModal.tsx`, `apps/desktop/electron/core/import/*.ts`, `core/export/*.ts`.

## Section 2 — Requests and responses

### `requests` — Build and send HTTP requests
Tasks:
1. Set the method, URL, query params, headers and body. Body types are raw, form-data, url-encoded and binary; check `BodyEditor`.
2. **Auth:** Bearer, Basic, API key, and OAuth 2.0. OAuth 2.0 grants are authorization code (with PKCE), client credentials and password. Do not promise implicit or device flow; they are not in `AuthEditor`.
3. Inherited auth and headers: the request shows what it inherits from its folders (`InheritedHeaders`). Link to `collections`.
4. Per-request settings: **Request timeout**, **Automatically follow redirects**, **Verify TLS certificates**.
5. **Response viewer:**
   - Tabs: **Body**, headers, cookies, **Timing** (DNS, TCP, TLS, TTFB, Total) and **Console**.
   - Body actions: HTML preview, copy, save to file (**Download**), and **Transform…** (plugins).
   - Large responses: what happens when formatting is off. The copy "Formatting enabled for this response." comes from F0.5-ui P-03.
6. **Save this request + response as an example** (**Add example**).
7. **Code snippets:** use **Generate code snippet for this request**. Languages: curl, fetch, axios, node-fetch, Python, Go, Java, PHP, Ruby. Check the list in `CodeGenModal`.
Plan: Free.
Screenshots: (1) Request editor with the Auth tab set to OAuth 2.0, light. (2) Response Timing tab, light. (3) Code snippet dialog, dark.
Sources: `components/request/RequestEditor.tsx`, `AuthEditor.tsx`, `BodyEditor.tsx`, `KeyValueEditor.tsx`, `InheritedHeaders.tsx`, `components/response/ResponseViewer.tsx`, `components/modals/CodeGenModal.tsx`, `AddExampleModal.tsx`, `docs/decisions/F0.5-ui.md`.

### `graphql-grpc-websocket` — GraphQL, gRPC and WebSocket
Tasks:
1. **GraphQL:** in the **New request** dialog choose Type **GraphQL**. Cover the query, variables, schema introspection and autocomplete. Verify each of these in the request editor before writing it.
2. **gRPC:** load a `.proto` file, pick a method, and run unary or streaming calls (stream log and state badge). Server reflection was not found in the editor, so do not promise it.
3. **WebSocket:** Type **WebSocket**. Connect, send messages, and read the message log.
Plan: Free.
Screenshots: (1) gRPC streaming call with the log visible, light. (2) WebSocket message log, dark.
Sources: `components/request/GrpcRequestEditor.tsx`, `components/modals/WebSocketModal.tsx`, `NewRequestModal.tsx`, `apps/desktop/electron/core/grpc/`, `docs/book.proto` (good demo proto).

## Section 3 — Collections, environments and variables

### `collections` — Organise requests in collections and folders
Tasks:
1. **New collection**, **New request**, **New sub-folder**. Drag to reorder. **Rename**, **Duplicate**, **Delete**.
2. Search requests with **Search requests…** in the tree.
3. Folder and collection **Auth & headers…**: inheritance order and how a request overrides it.
4. Per-folder **Documentation**: request docs and collection docs. The public page is covered in `sharing`.
5. Global search and the command palette.
Plan: Free. The requests-per-workspace cap applies to synced workspaces only (Free 500, Pro 5,000, Business 20,000). Confirm against `EntitlementService` that local-only workspaces have no cap.
Screenshots: (1) Collection tree with the **More actions** menu open, L+D. (2) **Auth & headers…** dialog, light.
Sources: `components/sidebar/CollectionTree.tsx`, `Sidebar.tsx`, `components/modals/CollectionAuthModal.tsx`, `AutoHeadersEditor.tsx`, `NewCollectionModal.tsx`, `GlobalSearchModal.tsx`, `RequestDocsModal.tsx`, `CollectionDocsModal.tsx`.

### `variables` — Environments, collection variables and globals
Tasks:
1. Use **Manage environments** to create dev, staging and prod environments, and switch between them with the dropdown. `{{var}}` works in the URL, headers, body and auth.
2. Collection variables override environment values. Document the exact resolution order.
3. **Globals (set by scripts):**
   - Globals are per workspace.
   - Script writes stay on this device. Only keys created in the modal sync (F3 decisions 1–2).
   - Cap: 500.
4. **Secrets:**
   - Mark a variable secret. It has a shared value and a local value, and the secret value never leaves the device (F1-04).
   - "Value will now sync to the team." is the warning text.
   - Typed-in credential warning in team workspaces.
5. Path variables, if `KeyValueEditor` shows them.
Plan: Free.
Screenshots: (1) Environments dialog with one secret variable, L+D.
Sources: `components/modals/EditEnvironmentModal.tsx`, `GlobalsModal.tsx`, `components/ui/VarEditor.tsx`, `docs/decisions/F1.md` (F1-04), `F1-ui.md` (F1-04), `F3.md` (user decisions).

## Section 4 — History and power tools

### `history` — Request history, replay and response diff
Tasks:
1. The **History** tab in the sidebar records every send, with its response.
2. Replay a request with **Send the request again**.
3. Select two entries and use **Diff the two selected responses** (`ResponseDiffModal`).
4. **Clear all history for this workspace**.
5. Say it clearly: request history never syncs and never leaves this machine.
6. Explain the history body cap and the evicted-body message ("Couldn't load the response body.", F0.5 P-02/P-04).
Plan: Free. Do not confuse this with change history, which is a team feature covered in `teams`.
Screenshots: (1) History pane with two entries selected and the diff open, light.
Sources: `components/sidebar/HistoryPane.tsx`, `components/modals/ResponseDiffModal.tsx`, `docs/decisions/F0.5.md`, `F0.5-ui.md`.

### `chains` — Chain requests on a board
Tasks:
1. Open **Chain** in the top bar (**Request chain board**).
2. Add request nodes and pass values from one response into the next request (inspector).
3. Run the chain.
4. Switch between boards with `ChainSwitcher`.
5. Sync:
   - Boards and node layout sync. Pan and zoom do not.
   - Whole-board last-write-wins, with **Restore** from Resolve conflicts.
   - Viewers see a read-only board.
6. Override headers can hold tokens that teammates will see. Warn the reader.
Plan: Free 10 boards per workspace, Pro and Business 200. Each board is capped at 512 KB and 300 nodes.
Screenshots: (1) Chain board with 3 nodes and the inspector open, L+D.
Sources: `components/chain/*.tsx`, `docs/decisions/F3.md` (F3-02, user decisions), `F3-ui.md` (F3-02).

### `mock-server` — Run a local mock server
Tasks:
1. On a collection, use **Mocks…** to add mocks, including **Response headers**.
2. Start and stop the server in **Mock server** settings (`MockSettingsModal`).
3. Only the active workspace's routes are served.
4. Mock definitions sync. The running state stays local, so each person runs their own server.
Plan: mocks per collection: Free 20, Pro and Business 100. Each body is capped at 128 KB.
Screenshots: (1) Collection mocks dialog with a running server, light.
Sources: `components/modals/CollectionMocksModal.tsx`, `MockSettingsModal.tsx`, `apps/desktop/electron/core/mock/`, `docs/decisions/F3.md` (F3-03).

### `scripts` — Pre-request and post-response scripts
Tasks:
1. Use the **Pre-request** and **Post-response** tabs.
2. Document the available API (variables, response, assertions). Read `core/scripts` to get it exactly.
3. Script output goes to the **Console** tab.
4. Globals set by scripts stay on this device.
Plan: Free.
Screenshots: (1) Post-response script that sets a token, with Console output visible, dark.
Sources: `apps/desktop/electron/core/scripts/`, `ResponseViewer.tsx`, `RequestEditor.tsx`, `docs/decisions/F3.md` decision 2.

### `cli` — Send saved requests from the terminal
Tasks:
1. **Install:** the command is a placeholder (`site.ts` `release.cliInstall`). Use the placeholder rather than inventing a command.
2. Commands:
   - `volt list workspaces`
   - `volt list requests --workspace <name>`
   - `volt send <workspace>/<folder>/<request>`
   - `volt send --id <id>`
3. Flags: `--env`, `--json`, body-only, verbose, and turning off variable warnings. Take the exact flag names from `parseArgs`.
4. Exit codes: 0 means 2xx, 1 means an HTTP or network error, 2 means a usage or setup error. Show a CI example.
5. The CLI reads the same local database as the app, including local secret values.
Plan: Free.
Screenshots: none. Use code blocks instead.
Sources: `apps/cli/src/index.ts`, `send.ts`, `resolve.ts`, `local-values.ts`, `paths.ts`.

### `quick-run-widget` — macOS Quick Run widget
Tasks:
1. Pin a request to the widget. Look for the **In desktop widget** marker in the tree and the menu action in `CollectionTree`.
2. Add the widget from macOS Edit Widgets.
3. Run a request from the desktop.
4. What the widget shows, and that it needs the app installed.
Plan: Free, macOS only.
Screenshots: (1) The widget on the macOS desktop, light; take a static capture by hand.
Sources: `CollectionTree.tsx`, `apps/desktop/electron/core/widget/bridge.ts`, `native/VoltWidget` (if present), memory note "Volt macOS widget". Check with the lead that the widget ships in the distributed build (it is bound to an App Group and signing team).

### `mcp-and-plugins` — Let AI agents use Volt (MCP) and extend it with plugins
Tasks:
1. **MCP server** dialog:
   - **Connect** an agent and copy the URL.
   - **What agents can do**: browse and search, create, edit, move and delete items, manage environments.
   - **Security** section.
   - `VOLT_MCP_PORT`.
   - The **Agents** call log is kept in memory only (last 300 calls).
2. **Plugins:**
   - Open the plugins folder.
   - Reload with "Re-read every .js file in the plugins folder".
   - Use response **Transform…**.
   - Custom auth, if the runtime has it.
Plan: Free.
Screenshots: (1) MCP server dialog, light.
Sources: `components/modals/McpModal.tsx`, `PluginsModal.tsx`, `apps/desktop/electron/core/mcp/`, `core/plugins/runtime.ts`.

## Section 5 — Sync and account

### `account-and-sync` — Sign in and sync across your devices
Tasks:
1. **Create an account:** the auth screen takes **Your name**, an email, and a password of **At least 8 characters**.
2. **Verify your email.** The banner reads "Verify your email address to join teams and send invites."
3. **Reset your password.**
4. Which workspaces sync, and the synced-workspace cap: Free 3, Pro 20, Business 100.
5. **What never syncs:** request history and secret values.
6. **Devices:** Settings → **Devices** shows "this device". **Revoke** another device.
7. **Offline:**
   - The **Offline** badge reads "Working offline. Data stays on this machine."
   - Edits queue and push when you are back online.
8. Moving a workspace between personal and team (`MoveWorkspaceModal`).
9. Deleting a workspace removes it from this device. Check whether it is also removed from the server.
Plan: Free and up.
Screenshots: (1) Settings with the Devices list, L+D. (2) Top bar with the Offline badge, light.
Sources: `pages/AuthScreen.tsx`, `components/layout/VerifyBanner.tsx`, `SettingsModal.tsx`, `TopBar.tsx`, `MoveWorkspaceModal.tsx`, `docs/decisions/F2.md` (F2-05, deep links), `docs/ARCHITECTURE.md` (sync).

### `conflicts` — When two edits collide
Tasks:
1. **Field-level merge:** two people who edit different fields of the same request both keep their work. Explain the "Merged" toast; viewers see it too.
2. **Same field:** the later push wins. The older value stays in change history and in the banner (**Restore mine**).
3. **ConflictBanner:** explain "Review and optionally restore overwritten edits" and the **Resolve conflicts** dialog.
4. Chains are whole-board last-write-wins.
5. **Read-only rejects:** **Discard local changes?** (`ReadOnlyUi`).
Plan: any synced workspace.
Screenshots: (1) Conflict banner, light. (2) Resolve conflicts dialog, dark.
Sources: `components/conflict/ConflictBanner.tsx`, `components/modals/ConflictsModal.tsx`, `components/readonly/ReadOnlyUi.tsx`, `docs/decisions/F4.md` (F4-04, user decisions), `F4-ui.md` §6, `F5-ui.md` §5 (DEF-1 copy).

## Section 6 — Teams

### `teams` — Create a team, invite people, set roles
Tasks:
1. **Teams** dialog:
   - Create a team with **Team name (e.g. Acme Backend)**.
   - Panels: **Members**, **Workspaces**.
2. **Invite:**
   - Use **Invite by email** and pick a role (**Owner**, **Editor**, **Viewer**).
   - Pending invites hold a seat.
   - Accept by link, or with **Paste invite code** ("Only the invited email address can use this code.").
   - Invites need a verified email.
3. **Roles:**
   - Viewers are read-only. They can still comment and fork.
   - Editors edit.
   - Owners manage members and workspaces, publish docs, and set folder access.
4. Move a workspace to a team.
5. Transfer ownership: **New owner**, "You will become an editor. This can't be undone by you."
6. Delete a team with **Type the team name to confirm**.
7. Team activity: the audit log panel, for team owners.
Plan: shared team workspaces are Business only. Business allows 10 teams. Teams created before companies keep legacy limits (TEAM_LEGACY_FREE: 5 members and 3 workspaces). Mention this briefly and don't expand on it.
Screenshots: (1) Teams dialog with a member list and a pending invite, L+D. (2) Viewer read-only state on a request, light.
Sources: `components/modals/TeamsModal.tsx`, `TeamMembersPanel.tsx`, `InviteConfirm.tsx`, `MoveWorkspaceModal.tsx`, `components/readonly/ReadOnlyUi.tsx`, `docs/decisions/F1.md`, `F1-ui.md`, `F2-ui.md`, `F8-ui.md` A5.

### `folder-permissions` — Restrict who can edit a folder
Tasks:
1. Workspace owners use **Folder access** on a folder and set **Who can edit**.
2. Everyone else sees the folder read-only.
3. There are no hidden folders.
Plan: Business.
Screenshots: (1) Folder access tab, light.
Sources: `components/modals/FolderAccessTab.tsx`, `docs/decisions/F6.md` (F6-02, decision 3), `F6-ui.md` §2.

### `change-history` — See who changed what and restore
Tasks:
1. "Last edited by" appears in three places:
   - A muted line under the URL bar.
   - The folder settings header.
   - The sidebar tooltip.
2. Open **Change history** from a request or folder menu.
3. Read a version under **Changes in this version** ("This is the current version.").
4. Restore an older version.
5. Retention: Free 7 days, Pro 30, Business 90. A downgrade prunes history after the grace period ends.
6. Secret variables are never stored. Auth and header values are kept for the retention window.
Plan: every plan that syncs, with the retention above.
Screenshots: (1) Change history dialog with a diff, L+D.
Sources: `components/history/ChangeHistoryDialog.tsx`, `DiffBlocks.tsx`, `LastEdited.tsx`, `docs/decisions/F4.md`, `F4-ui.md` (user decisions).

## Section 7 — Collaboration

### `comments-and-notifications` — Comments, mentions, notifications and presence
Tasks:
1. Open **Comments** on a request or folder (CollabBar, or **Comments** in the tree menu). Use **Write a comment** and @-mention with **Members to mention**.
2. Edit your own comments. The author or an OWNER can delete one (**Delete this comment?**).
3. **Secret guard:** if a comment contains your own secret value, Volt asks you to choose **Replace with {{key}}** or **Send anyway**.
4. **Notifications:** the bell, **New**, and **Mark as read**.
   - Notifications are in-app only: no email and no OS notifications.
   - Volt keeps the newest 500, for up to 90 days.
   - Mark as read needs a connection.
5. **Presence:** see who else has a request open. Presence clears when the window is hidden.
6. **After a downgrade:** comments stay readable, but no new ones can be written.
Plan: Business, team workspaces only.
Screenshots: (1) Comments dialog with a mention suggestion open, L+D. (2) Notifications dialog, light. (3) Presence avatars on CollabBar, light.
Sources: `components/collab/CollabBar.tsx`, `CommentsDialog.tsx`, `NotificationsDialog.tsx`, `docs/decisions/F5.md`, `F5-ui.md` (user decisions).

## Section 8 — Sharing

### `sharing` — Share links, published docs, fork and merge
Tasks:
1. **Share link:**
   - Copy a `volt://item/...` link or the HTTPS `/l` form.
   - The link opens the item for people who already have access. It grants no access and never runs anything.
   - Plan: every plan.
2. **Publish documentation:**
   - Steps: **Documentation**, then the public page section, then publish. Use **Update** to refresh the snapshot. The **Public page URL** is shown in the dialog.
   - Bodies and examples are off by default.
   - The page is noindex.
   - In team workspaces only the OWNER can publish.
   - After a downgrade, "This page is offline because of your plan".
   - Plan: Pro (5 pages), Business (50).
3. **Fork:**
   - Fork a collection into another team workspace of the same company (not into a personal workspace).
   - Viewers can fork. They need EDITOR on the target.
   - Caps: 2,000 rows per fork, 20 forks per source.
4. **Merge:**
   - Review **Changes to merge** ("Before is the source, After is the fork.").
   - Resolve every conflict group (Fork or Source) before you can merge.
   - Merges are all-or-nothing and capped at 500 rows; merge per subfolder if larger.
   - If either side moved since the preview, you'll get the stale error.
   - There is no review or merge-request flow.
   - Plan: Business.
Screenshots: (1) Collection docs dialog with the public page section, light. (2) The published page on the web, light. (3) Fork merge dialog with one conflict, L+D.
Sources: `components/modals/CollectionDocsModal.tsx`, `PublicPageSection.tsx`, `ForkDialog.tsx`, `ForkMergeDialog.tsx`, `apps/desktop/electron/core/share/`, `core/fork/`, `docs/decisions/F6.md` (all user decisions), `F6-ui.md`, `F6b-review.md` (known gaps: don't document broken edges).

## Section 9 — Company account and billing

### `company-and-billing` — Plans, company, seats, trial and billing
Tasks:
1. **Plans:**
   - Explain Free, Pro and Business and what each unlocks. Link to `/pricing/`; state no prices.
   - The desktop's **Plan** section shows your plan and links to the web account. Admin and billing live on the web only.
2. **Limits:** near-limit hints appear at 90%. Describe what happens when you hit a limit (F8-ui A2).
3. **Company on the web** (`/account/`):
   - Create a company (`new-company`).
   - **Members:** roles Owner, Admin, Member, Guest.
   - **Teams**, **Billing**.
   - **Settings:** company profile and the audit log, for owners and admins.
   - An account belongs to one company. A member can leave on their own.
4. **Trial:**
   - 7 days, no card, started on the web.
   - A Business trial includes 10 seats.
   - One trial per account.
5. **Seats:**
   - Pending invites hold a seat.
   - Added seats are charged prorated at once.
   - Removed seats lower the bill at renewal.
   - Monthly to yearly takes effect at once; yearly to monthly takes effect at renewal.
6. **Downgrade or non-payment:**
   - The 14-day grace period keeps paid limits.
   - After that, synced workspaces over the Free limits become read-only (`PlanUi` read-only state, F8-ui A3). Nothing is deleted.
   - Never-paid accounts only stop growing.
Plan: n/a (this page is about plans).
Screenshots: (1) Desktop Settings → Plan, L+D. (2) Web `/account/billing`, light. (3) Web `/account/members`, light. (4) Desktop plan read-only banner, light.
Sources: `packages/shared/src/plans.ts`, `apps/web/src/content/site.ts` (`pricing.faq`, which is the canonical copy), `components/plan/PlanUi.tsx`, `apps/web/src/app/account/(area)/*/page.tsx`, `apps/web/src/lib/account/view.ts`, `docs/decisions/F8.md`, `F8-ui.md` (user decisions).

## Section 10 — Privacy and security

### `privacy-and-security` — What stays on your machine
Tasks/facts:
1. Requests go directly from your machine to the API.
2. There is no analytics, crash reporting or telemetry.
3. Local storage: SQLite on your machine.
4. **Synced data:** collections, environments (without secret values), globals created in the modal, chains and mock definitions.
5. **Never synced:** request history, secret values, and globals set by scripts.
6. Secrets stay local even in shared workspaces. Comments include a secret guard.
7. Published docs leave bodies out by default.
8. Share links grant no access.
9. Revoking devices.
10. Deleting your account. Verify that a flow exists first.
Plan: all.
Screenshots: none (diagram optional).
Sources: `docs/PRIVACY.md`, `apps/web/src/app/privacy/page.tsx`, `site.ts` (`pillars`, faq "Where is my data stored?"), `docs/decisions/F1.md`. "Encrypted at rest" depends on the hosting setup, because there is no app-level encryption in `apps/backend/src`. Use the privacy page's wording verbatim, or ask the lead.

## Section 11 — FAQ and troubleshooting

### `faq` — FAQ and troubleshooting
Items:
1. Do I need an account?
2. Where is my data?
3. Why is my workspace read-only? There are three causes: the Viewer role, folder access, or the plan lapsed.
4. My edit was overwritten. See `conflicts`.
5. I can't invite: verify your email, check the seat limit, or the invite went to a different email address.
6. Invite code rejected.
7. **Offline badge:** what still works.
8. Response body is gone (the history cap).
9. **Large response is not formatted.**
10. The mock server serves nothing: the routes belong to another workspace, or the server is stopped.
11. The dev build or a second instance won't open (single-instance lock). Keep this short.
12. Comments, notifications or fork are missing: these need Business on a team workspace.
13. The published page shows 404 because of the plan.
14. The CLI can't find the database, which gives exit code 2.
Sources: all of the above, plus `components/layout/EmptyState.tsx` and `UpdateBanner.tsx` (updates).

---

## Not shipped — don't promise

| Item | Status | Where the site claims it |
|---|---|---|
| SSO (OIDC/SAML) sign-in | Not built. Only a "Phase 7 hook" comment at `apps/backend/src/company/company.service.ts:140`. | `site.ts` `companyPoints`, Business `points`, comparison row, pricing FAQ "Do you support single sign-on? Yes" |
| SCIM provisioning | Not built | same |
| Domain restriction | Not built | same |
| Email notifications / OS notifications | Not built. In-app only, by decision (F5). | — |
| Merge requests or review flow for forks | Not built (F6b decision 2) | — |
| Fork into a personal workspace | Not allowed (F6b decision 1) | — |
| Hidden (no-read) folders | Not built. Folder access only restricts editing. | "down to the folder" in `teamBlocks`: OK for edit rights, don't imply hiding |
| Public or token share links that grant access | Rejected. Share links only point members to an item. | — |
| Company admin and billing in the desktop app | Web only (F8 decision 6) | — |
| OAuth 2.0 implicit and device flow, JWT custom signing | Not in `AuthEditor` | Product brief only |
| gRPC server reflection | Not found in the gRPC editor. Use `.proto` import. | Product brief only |
| Web or mobile app | None | — |
| Opt-in telemetry | None at all. Don't describe an opt-in. | Product brief mentions it. The privacy page says there is none. |
| Prices, yearly saving | Placeholders | `site.ts` `pricing` |
| Download links, versions, sizes, CLI install command, Linux targets | Placeholders or undecided (`site.ts` `release`, 07 §7) | — |
| Signed or notarized installers | Not done (07 §8) | Don't write "no security warning on install" |
| Live Stripe billing | Not tested live (07 §8) | Describe the flows without guaranteeing payment-provider screens |
| Comment count in the sidebar | Not built, by decision | — |

Audit log **is** shipped. There are two views: the company audit log on the web, under `/account/settings` (owners and admins), and the team audit panel in the desktop **Teams** dialog (team owners). Document both. The site's "Audit log" row is accurate.

## Batches

**Writer A** (core app, 13 pages, mostly short):
- getting-started
- import
- requests
- graphql-grpc-websocket
- collections
- variables
- history
- chains
- mock-server
- scripts
- cli
- quick-run-widget
- mcp-and-plugins

**Writer B** (account and team, 10 pages, denser plan logic):
- account-and-sync
- conflicts
- teams
- folder-permissions
- change-history
- comments-and-notifications
- sharing
- company-and-billing
- privacy-and-security
- faq

B writes `faq` last and links to A's pages by slug. Each writer captures the screenshots for their own pages.
