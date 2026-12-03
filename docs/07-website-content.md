# Website content — v1

> Scope: Home, Pricing, Download, Legal. English only.
> Status: draft copy for review. Design starts after this is approved.
> Items marked **[TBD]** need a decision or a real value before launch.

## 0. Ground rules

- **Written for the finished roadmap.** The copy describes Volt with every roadmap phase done (user decision, 2026-12-02), so the site does not need a rewrite as phases ship. Section 8 maps each claim to the phase that delivers it; the site goes live only when that list is green, or the unshipped items are hidden for launch.
- **Numbers are our own measurements.** Startup ~0.6 s and ~140 MB idle memory come from `docs/perf-baseline.json` (installed build, Apple Silicon, 2026-12-01). No competitor numbers until we measure them ourselves.
- **Voice:** short sentences, second person, no hype words. Developers read this; say what it does.
- **Primary action everywhere:** Download. Secondary: See pricing.
- **Name and logo:** Volt, for now (may change later). Domain **[TBD]**.

## 1. Global elements

**Header:** Logo · Features (anchor on Home) · Teams (anchor on Home) · Pricing · Sign in · Download button

**Footer:**
- Product: Download, Pricing, Release notes
- Company: Privacy, Terms, Contact **[TBD: email]**
- GitHub link **[TBD: only if the repo goes public]**
- Line: "No telemetry. Your requests never touch our servers."

**Meta (Home):**
- Title: Volt — A fast, local-first API client
- Description: Send requests in under a second. Works offline with no account. Share workspaces, history and reviews with your team when you want to.

## 2. Home

### 2.1 Hero

- **Headline:** The API client that stays out of your way.
- **Subhead:** Volt opens in under a second, works fully offline, and never asks you to sign in. Sync with your team when you're ready.
- **Primary button:** Download for macOS *(label follows the visitor's OS; Windows and Linux alongside)*
- **Secondary link:** See pricing
- **Under the buttons:** Free for individuals. No account needed.
- **Visual:** real app screenshot, request and response side by side; switches with the site theme.

### 2.2 Proof strip

Three figures in a row:
- **~0.6 s** to first window
- **~140 MB** memory at idle
- **0** telemetry events

Small print: "Measured on the installed app, Apple Silicon, December 2026."

### 2.3 Three pillars

**Fast.**
Cold start in well under a second. Five thousand saved requests don't change that. We hold every release to a performance budget and publish the numbers.

**Local-first.**
Everything lives in a database on your machine. No account, no cloud, no network needed to do your job. Sync is something you add, not something you owe us.

**Private.**
Requests go straight from your computer to your API. We never see URLs, bodies or responses. Secrets stay on your device, even in shared workspaces.

### 2.4 Features (anchor: #features)

Each item: heading, two lines, one screenshot.

1. **Requests and responses** — REST, GraphQL, gRPC and WebSocket in one window. Highlighted, searchable responses, a diff view, and code snippets for curl, fetch and more.
2. **Collections and environments** — Folders, inherited auth and headers, `{{variables}}` everywhere. Switch from dev to prod with one dropdown.
3. **History** — Every request you send is kept locally with its full response. Replay any of them with one click. History never leaves your machine.
4. **Chains** — Lay requests out on a board, pass values from one response into the next request, and run the flow end to end.
5. **Mock server** — Turn any collection into a local mock server. Share the mock definitions with your team; each person runs their own.
6. **Scripts** — Pre-request and post-response JavaScript for tokens, signatures and assertions.
7. **CLI** — `volt send` sends your saved requests from a terminal or CI, using the same collections and environments.
8. **Quick Run widget (macOS)** — Pin a request to your desktop and fire it without opening the app.

> Check before launch: confirm each of the eight against the current build and drop any that are not user-ready.

### 2.5 Switch band

- **Heading:** Bring everything with you.
- **Body:** Import Postman and Insomnia collections, OpenAPI specs, HAR files, or paste a cURL command. Your folders, variables and auth come across intact.
- **Link:** Download and import →

### 2.6 Teams (anchor: #teams)

- **Heading:** Built for teams that ship APIs together.
- **Body:** Invite your team and work in the same collections, environments, chains and mocks — with the history, review and control a shared workspace needs.

Six blocks, each with a heading, two lines and a screenshot:

1. **Share a workspace, not your secrets.** Owners, editors and viewers, down to the folder. Tokens and passwords stay on each person's device and are never synced.
2. **See who changed what.** Every request and folder keeps 90 days of history. See who edited it and when, compare versions, and restore any of them.
3. **Edits that don't collide.** Two people changing different fields of the same request both keep their work. When changes do overlap, the newer one wins and the older one is a click away.
4. **Talk where the work is.** Comment on a request or folder, mention a teammate, and see who else has it open. Notifications arrive in the app, not in another inbox.
5. **Fork, try, merge.** Fork a collection, change it freely, and merge it back when it's ready.
6. **Share beyond the team.** Send a `volt://` link to any request or folder, or publish a collection as a read-only documentation page.

- **Link:** See team pricing →

### 2.6b Companies (anchor: #companies)

- **Heading:** One account for the whole company.
- **Body:** Create a company, add your teams, and manage everyone from one place.
- **Points:**
  - **Central member management.** Add and remove people, set roles, and move them between teams.
  - **One bill.** Per-seat pricing, monthly or yearly. Change seats and plans in your account on the web; the app opens it for you.
  - **Single sign-on.** Sign in with your identity provider (OIDC), provision users with SCIM, and restrict sign-up to your domain.
  - **Audit log.** A record of every membership, role, plan and billing change.
- **Link:** Talk to us → **[TBD: contact address]**

### 2.7 Pricing teaser

- **Heading:** Free for individuals. Simple per-seat pricing for companies.
- **Body:** Start with a 7-day trial of any paid plan. Monthly or yearly.
- **Button:** See pricing

### 2.8 Closing call to action

- **Heading:** Send your first request in under a minute.
- **Button:** Download Volt
- **Line:** macOS, Windows and Linux.

## 3. Pricing

### 3.1 Header

- **Heading:** Pricing that fits how you work.
- **Subhead:** Free on your own. Per-seat when you bring a team. Every paid plan starts with a 7-day trial.
- **Toggle:** Monthly / Yearly *(yearly shows the saving **[TBD]**)*

### 3.2 Plans

Limits match `PLANS` in `packages/shared/src/plans.ts` (as built in phase 8a). On the site every number is built at build time from `PLANS` (imported from `@volt/shared/plans` in `apps/web/src/content/site.ts`), so the site cannot drift from what the server enforces; `apps/web/src/content/site.test.ts` checks the wiring. Prices are unpublished placeholders and stay visibly bracketed. **[TBD: prices; limit values await user approval before launch]**

| | Free | Pro | Business |
|---|---|---|---|
| For | Individuals | Power users | Companies |
| Price, monthly | $0 | $[TBD] | $[TBD] per seat |
| Price, yearly | $0 | $[TBD] | $[TBD] per seat |
| Trial (no card) | — | 7 days | 7 days, 10 seats |
| Seats | 1 | 1 | As many as you buy (10 during the trial) |
| Workspaces | 3 | 20 | 100 |
| Requests per workspace | 500 | 5,000 | 20,000 |
| Chains per workspace | 10 | 200 | 200 |
| Mocks per collection | 20 | 100 | 100 |
| Sync across your devices | ✓ | ✓ | ✓ |
| Change history | 7 days | 30 days | 90 days |
| Share links | ✓ | ✓ | ✓ |
| Published documentation pages | — | ✓ | ✓ |
| Shared team workspaces | — | — | ✓ |
| Teams | — | — | 10 |
| Roles and folder permissions | — | — | ✓ |
| Comments, mentions and presence | — | — | ✓ |
| Fork and merge | — | — | ✓ |
| Company admin and central billing | — | — | ✓ |
| SSO (OIDC), SCIM, domain restriction | — | — | ✓ |
| Audit log | — | — | ✓ |
| Button | Download | Start 7-day trial | Start 7-day trial |

**Under the table:** "Everything works offline on every plan. Limits apply to synced data only." (Confirmed by phase 8a: the server refuses synced rows over a cap; they stay on the device.)

**Trial buttons:** Pro links to `/signup/?next=/account/billing/` (personal Billing offers the 7-day Pro trial, `POST /billing/user/me/trial`). Business links to `/signup/?plan=business`: after sign-up (or straight away when already signed in) the person creates a company, which starts the 7-day Business trial, and lands on the company's Billing page. Someone already in a company goes to Billing (owner, admin) or Overview (member). The Free button stays on `/download/`.

**[TBD]:** which plan gets share links, published docs and fork/merge is a guess (not in the plan table yet); SSO may belong in a separate Enterprise tier. Change history days are in the plan table (`changeHistoryDays`) but the feature is phase 4.

### 3.3 FAQ

- **Do I need an account?** No. Volt works fully without one. You only need an account to sync or to join a team.
- **How does the trial work?** 7 days of the full plan, no card needed. Start it from your account on the web; a Business trial includes 10 seats. One trial per account. If you don't buy, nothing is locked or deleted; you just can't grow past the Free limits.
- **How does per-seat billing work?** You pay for each member of your company, and a pending invite holds a seat. Added seats are charged straight away, prorated for the rest of the period. Removed seats free up at once; the bill drops at your next renewal, with no refund for the current period.
- **Can I belong to more than one company?** No. An account belongs to one company at a time; your personal workspaces stay yours either way.
- **Do you support single sign-on?** Yes, on Business: OIDC sign-in, SCIM provisioning and domain restriction.
- **What happens if I stop paying?** Your paid limits stay for 14 days. After that, synced workspaces over the Free limits become read-only until you pay again or trim them. Nothing is deleted. If you never paid, nothing becomes read-only; you just can't grow past the Free limits.
- **Can I switch between monthly and yearly?** Yes, in your account on the web. Monthly to yearly applies at once, prorated; yearly to monthly starts at your next renewal.
- **Where is my data stored?** On your computer. If you sync, a copy is stored on our servers, encrypted at rest. Secrets and history are never uploaded.
- **Do you offer discounts for students or open source?** **[TBD]**
- **How do I pay?** Card payments through Stripe. Payment details and invoices are in your account on the web. *(Not on the site yet.)*

## 4. Download

- **Heading:** Download Volt
- **Subhead:** Free. No account needed.
- **Primary button:** detected OS, with version and size, e.g. "Download for macOS — v[TBD]"
- **All platforms:**
  - macOS — Universal (Apple Silicon and Intel), .dmg
  - Windows — x64 installer
  - Linux — AppImage and .deb **[TBD: confirm targets]**
- **Below:**
  - "Volt updates itself. You'll be asked before it restarts."
  - System requirements **[TBD]**
  - Release notes link (GitHub Releases) **[TBD: needs a public repo or a hosted changelog]**
- **Getting started, three steps:**
  1. Open Volt. Nothing to sign up for.
  2. Paste a cURL command, or import your Postman collection.
  3. Press Send.
- **CLI:** install command **[TBD]** and one example: `volt send "Billing API/List invoices" --env Staging`

> Check before launch: macOS build is signed but not notarized today. Notarization, and Windows signing, are needed before public downloads.

## 5. Legal

### 5.1 Privacy policy

Base: existing `docs/PRIVACY.md`. Changes needed:
- Update the date and the product/domain name.
- Sync section: add global variables, chains and mock definitions to what is stored; keep "secrets and request history never leave your device".
- Add team data: change history (who edited what, kept up to 90 days), comments and mentions, presence (which request a member has open, not stored), notifications.
- Add published documentation pages: content a user chooses to publish is public.
- Add company accounts: admins can see members, roles and the audit log; SSO and SCIM mean the identity provider sends us name, email and group membership.
- Add payments: Stripe processes card data; we store the plan, status and Stripe customer ID, never card numbers.
- Add email: transactional email provider for invites, verification and password reset **[TBD: provider]**.
- Add data location and retention: server region **[TBD]**, deleted workspaces purged after 30 days.
- Contact address **[TBD]**.

### 5.2 Terms of service (new)

Sections to cover; needs a legal review before publishing **[TBD: who reviews]**:
- Who we are **[TBD: legal entity and address]**
- Accounts and acceptable use
- Your content stays yours
- Paid plans: billing period, per-seat charges, trial, renewal, cancellation. Draft text on the site (matches phase 8a as built):
  - Plans are billed monthly or yearly, in advance. Company plans are charged per seat.
  - Paid plans start with a 7-day trial. No card is needed and nothing is charged during the trial; if you do not buy, there is nothing to cancel.
  - Plans renew automatically until you cancel. You manage your plan, seats and payment details in your account on the web, and you can cancel there at any time.
  - Seats you add are charged straight away, prorated for the rest of the period. Seats you remove are freed at once; the bill drops from the next renewal, with no refund for the current period. A pending invite holds a seat.
  - Switching from monthly to yearly applies at once, prorated. Switching from yearly to monthly applies at the next renewal.
  - If a payment fails or a plan ends, your paid limits stay for 14 days. After that, synced workspaces over the Free limits become read-only until you pay again. We do not delete them.
- Refunds **[TBD: policy]**
- Service availability and changes
- Termination and what happens to data. Site text: "You can delete your account at any time, after cancelling any paid plan and handing over a company you own that has other members." (Phase 8a: account delete answers 409 otherwise.)
- Liability and governing law **[TBD: jurisdiction]**

## 6. Assets to produce

- Screenshots, light and dark, from the real app: main window, chain board, mock editor, team members, conflict restore, globals. Later phases add: history panel, comments and presence, fork/merge, published docs page, company admin, billing. Until those screens exist the site uses the available ones; the layout must not depend on a specific screenshot.
- Two short loops: paste cURL → send → response; import a Postman collection.
- Logo and favicon **[TBD: do we have final artwork?]**
- Social preview image.

## 7. Open decisions

1. Product name and domain.
2. Prices, yearly saving, and whether the plan limits above stand.
3. Launch timing: the copy assumes the whole roadmap is done. If the site goes live earlier, which unshipped items are hidden (see section 8)?
4. Public GitHub repo or not (affects footer, release notes, trust copy).
5. ~~Trial: card up front or not. Grace period and proration.~~ Decided 2026-12-03 (docs/decisions/F8.md): no card, 7 days, 10 Business trial seats; 14-day grace; added seats prorated at once, removed seats billed less from renewal with no refund; monthly→yearly at once (prorated), yearly→monthly at renewal.
6. Legal entity, jurisdiction, refund policy, contact email.
7. Linux targets and system requirements.
8. Which plan includes share links, published docs, fork/merge; whether SSO sits in Business or a separate Enterprise tier.

## 8. Claim → roadmap phase

Updated 2026-12-03 (after phase 8a; 8b in progress). The copy is written for the finished roadmap. Before the site goes live, every row must be shipped or its copy hidden.

| Claim on the site | Delivered by | Today |
|---|---|---|
| Speed, offline, no telemetry, import, collections, environments, history, scripts, CLI, widget | shipped | ✓ (verify each feature before launch) |
| Roles, viewers read-only, secrets stay local | Phase 1 | ✓ |
| Invites, member management | Phase 2 (app), Phase 8b (web company pages) | ✓ in the app; company pages 8b |
| Synced globals, chains, mock definitions | Phase 3 | ✓ |
| Plan limits: seats, teams, synced workspaces, requests per workspace, chains, mocks per collection | Phase 8a (`PLANS`, enforced on the server and in sync) | ✓ |
| Company accounts, one company per account, central member management | Phase 8a (backend) + 8b (web pages) | backend ✓, web 8b |
| Per-seat billing, monthly/yearly, seat proration, Pro for individuals | Phase 8a (Stripe billing) + 8b (web billing page) | backend ✓ (no live Stripe test yet), web 8b |
| 7-day trial without a card, 10 Business trial seats, one per account | Phase 8a (local trial) + 8b (start button on the web) | backend ✓, web 8b |
| 14-day grace, read-only over Free limits, nothing deleted | Phase 8a | ✓ |
| Audit log of membership, role, plan and billing changes | Phase 8a (backend) + 8b (web view) | backend ✓, web 8b |
| Manage seats and plans on the web, the app opens it | Phase 8a (desktop link) + 8b (web pages) | desktop link ✓, web 8b |
| Change history and its 7/30/90 days, restore, field-level merge | Phase 4 (days already in `PLANS`) | not built |
| Comments, mentions, notifications, presence | Phase 5 | not built |
| Share links, folder permissions, fork and merge, published docs | Phase 6 | not built |
| SSO, SCIM, domain restriction | Phase 7 (roadmap: only on customer demand) | not built |
| Notarized macOS and signed Windows downloads | release prep | not done |
