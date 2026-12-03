# F8 UI spec: Part A desktop (8a), Part B web account area (8b)

App and site copy is English; all text is final unless it has [BRACKETS] (placeholders: prices, dates come from the server). Behaviour source: `F8.md`. Decisions of 2026-12-03: company management and billing exist **only on the web**; the desktop shows plan state and limit messages and opens the web. Part A and Part B are independent hand-offs.

Common rules. Only existing components and tokens (desktop: Button, Input, Dialog, Toaster, `ReadOnlyUi` strip style, ConflictBanner strip style, lucide icons; web: the `apps/web` Tailwind tokens, `Header`/`Footer`). No new colors, fonts or component styles. No timers, polling, animation loops or live counters: dates are printed, never counted down. Everything is Tab/Enter/Space/Escape reachable; light and dark use tokens only; no state is shown by color alone (always an icon or text).

---

# Part A: desktop (8a)

New desktop code is one small module loaded on first use (strip, plan card). It renders nothing for signed-out users, old servers (no `account` in the list) or accounts in `active` state with nothing refused. Data is the `account` object plus `readOnly` per workspace that `GET /api/workspaces` already returns; the SSE `account` event triggers one list refresh. Nothing else is fetched.

## A1. Plan and entry point to the web
Where: **Settings modal, new first section "Plan"** (only when signed in and the server sent `account`), and one muted line at the top of the **Teams modal** (replaces the per-team `TeamBillingPanel`, which is removed together with "Upgrade to Pro").

Settings "Plan" rows (static text, no live data):
- Personal: `Personal · Free` or `Personal · Pro`; with state suffix (below).
- Company, only if the user is in one: `<Company name> · Business · <Owner|Admin|Member>`.
- Plan state suffix, shown after the plan, `text-text-muted`: Trial `Trial ends Dec 10`; Grace `Payment failed. Editing stays on until Dec 17`; Restricted `Read-only`; Cancelling `Ends Dec 10`. Dates use the user's locale, formatted once when the section opens. A "N days left" figure is not shown.
- Teams modal line: `<Company name> · Business · <role>`; individuals without a company see nothing there.

Entry button (ExternalLink icon, ghost Button, one click opens the system browser already signed in via the handoff token):

| Who | Where | Label | Opens |
|---|---|---|---|
| Company owner | Settings, Teams modal, every limit message | `Manage billing in browser` | `/account/billing/` |
| Company admin | same | `Manage company in browser` | `/account/` |
| Company member (any team role, incl. viewer) | no button | muted `Plan and billing are managed by your company's owners and admins.` | none |
| Individual, no company, Free | Settings, limit messages | `Upgrade in browser` | `/account/billing/` |
| Individual, Pro | Settings | `Manage plan in browser` | `/account/billing/` |
| Signed out | no plan section | existing sign-in entry only | none |

Company role decides, not team role: an owner who is a team viewer still sees the button. Click: label becomes `Opening…` (static text, button disabled), then the browser opens. Failure: toast `Couldn't open your account. Try again.`; if the handoff token request fails but the network works, open `/account/` (the user signs in there). Offline: button disabled, tooltip `Connect to the internet to open your account.` Loading (before first list): row text `Loading plan…`, no spinner. List failed: `Plan unavailable right now.` (muted, no retry button; the next list refresh fills it).

## A2. Limits: near and hit
No percentage meters and no polling. Server usage numbers exist on the desktop only for seats and workspaces (Teams modal `UsageIndicator`, reused as is). Request, chain and mock counts are read locally **at the moment of creating** an item.

| Kind | Near (at 90% or more) | Hit |
|---|---|---|
| Seats / invites | Teams modal `UsageIndicator` keeps its existing near-limit look. | Invite form refused (402): inline error box under the form (`border-error/30 bg-error/10 text-xs text-error`): `No free seats. All {max} seats are in use, including pending invites.` Owner gets the entry button `Add seats in browser`; admin and member see `Ask a company owner to add seats.` Invite is not sent. |
| Workspaces | `NewWorkspaceModal` shows a muted line `You're using {used} of {max} workspaces.` | Create refused (402): same error box, `You've reached your plan's limit of {max} workspaces.` Team workspace: `Your company has reached its limit of {max} workspaces.` Actions as in A1 (owner or individual: button; others: `Ask a company owner to upgrade.`). |
| Teams | none | Team create refused: `Your company has reached its limit of {max} teams.` Same actions. |
| Requests per workspace | `NewRequestModal` shows muted `{used} of {max} requests in this workspace.` | Local create always works (offline first). Sync refuses extra rows: see below. |
| Chain boards | "New chain" toast, once per workspace per session: `{used} of {max} chains in this workspace.` | as requests |
| Mocks per collection | muted line in the "Mocks · <collection>" add row: `{used} of {max} mocks in this collection.` | as requests |

Near lines are shown once per modal open and only when the count is at least 90% of the cap; none if the limit is unknown (old server).

**Rows refused by the server stay on the device.** Never a modal, never a toast. Two surfaces:
- One strip at the top of the workspace, same slot and style as the F1 view-only hint (`role="status"`, border-border bg-bg-elevated, AlertTriangle icon 12px, text-xs): `{n} item{s} stay on this device only. Plan limits reached: {kinds}.` where kinds is e.g. `500 requests, 10 chains`. Owner or individual: ghost button (A1 label). Others: appended `Ask a company owner to raise the limit.` Always appended: `They sync again once there is room.` Dismiss "x" (aria-label "Dismiss"): hidden until the app restarts. Shown at most once at a time per workspace; a second refusal updates the text, never stacks.
- The TopBar `SyncIndicator` tooltip gets one permanent line `{n} items stay on this device (plan limit)`. This does not use the existing error state and does not turn the indicator red.

## A3. Read-only because of the plan (not viewer)
Trigger: `readOnly: 'plan'` on the workspace, or 403 `PLAN_READ_ONLY` (refresh once, then lock). Behaviour is the viewer path (`useWorkspaceReadOnly`): same locked controls, same blocked-write hint mechanism; **still allowed**: open, search, view, send requests, run chains, copy, export, switch workspaces, and discard local changes. Nothing is deleted.

Differences from viewer (F1):
- Badge next to the workspace name, same shape as `ViewerBadge`: Lock icon and `Read-only`, tooltip `Read-only because of your plan. Nothing was deleted.` (viewer badge stays `Viewer`).
- Blocked-write hint (replaces the viewer hint text): `This workspace is read-only because of your plan.`
- Top strip (warning style from F3, `border-warning/40 bg-warning/10`, `role="status"`, dismissible until restart). Copy by cause and role:
  - Company lapsed, owner: `Your company's plan has ended, so its workspaces are read-only. Nothing was deleted. Renew to edit again.` + button `Manage billing in browser`.
  - Company lapsed, admin: same text + `Ask a company owner to renew.` + button `Manage company in browser`.
  - Company lapsed, member: same text + `Ask a company owner to renew.` No button.
  - Personal over the Free limit: `This workspace is read-only because your plan allows {max} workspaces and it is not among the oldest {max}. Nothing was deleted.` + `Upgrade in browser`.
- Pending local edits: the existing `ViewOnlyPending` label reads `{n} local changes can't sync (plan limit)` with the same "Discard local changes" flow and its confirmation.
- When the plan is renewed the SSE `account` event lifts the lock after one list refresh; the strip disappears and pending rows push. No toast.

## A4. Grace and trial
Grace (`state = grace`): editing keeps working. One strip at the top of every workspace of that account (warning style, dismissible until restart): owner `Payment failed. You can keep editing until Dec 17, then workspaces become read-only. Nothing is deleted.` + `Manage billing in browser`; admin and member: same text + `Ask a company owner to update the payment method.`; individual `Payment failed. ... ` + `Manage plan in browser`. Trial ended unpaid uses `Your trial ended. Choose a plan by Dec 17 to keep editing. Nothing is deleted.`

Trial: when the list first reports `trial`, one toast per device per account: `Your 7-day trial has started. It ends Dec 10.` (the flag is stored locally; no repeat). While trialing, only the Settings suffix shows (`Trial ends Dec 10`). In the last 3 days (checked at list refresh, not on a timer) Settings and the Teams line add `Choose a plan` as the entry button label for the owner. Trial ended and unpaid: grace strip above; paid: nothing.

## A5. Teams modal and members panel with a company
- Header line from A1; per-team billing block removed (plan belongs to the company).
- "New team": company member who is not owner or admin: form hidden, muted text `Only company owners and admins can create teams.` (server 403 `COMPANY_ROLE` shows the same text if the cache was stale). Individual without a company: under the name field, muted `Creating a team also creates a company with this name. You become its owner and a 7-day trial starts.` No extra confirmation (the button is the confirmation).
- Accept invite (code form), user already in another company (409 `ALREADY_IN_COMPANY`): error box `You're already in {company}. A person can belong to one company. Leave it first, then accept this invite.` No desktop leave action.
- Guests (grandfathered): in `TeamMembersPanel` a member row for someone whose company differs from the team's shows a muted badge `Guest`, tooltip `Guest: belongs to another company. Keeps access and uses a seat. Can't be added to new teams.` No new guest can be added: the role control for adding such a user shows the server error `{name} is in another company and can't be added as a guest.`
- Company admins who are not team members do not see content; the existing "join the team" path is on the web.
- Removed from the company: team vanishes through the existing `WORKSPACE_NOT_FOUND` path; no new message.

## A6. States, keyboard, themes
Empty: no company and no limits reached means no UI at all. Loading and error: see A1; refusals and read-only never block the rest of the app. Offline: cached `account` is used; buttons disabled with the A1 tooltip; limit messages from earlier stay visible. Keyboard: strips are in tab order before the editor, buttons are real `Button`s, "x" is reachable with an `aria-label`; strips do not steal focus (`role="status"`); Dialog error boxes are `role="alert"`; Escape and focus return as in all Dialogs. Light and dark: tokens only.

## A7. Resource notes
No timer, listener or polling; the strips render only from the account object, the refusal list and read-only flags in the store. Plan module is lazy and absent for signed-out and no-limit cases. One list refresh per SSE `account` event. All text is static.

## A8. Checklist (UI tester, CDP)
1. Signed-out: no Plan section. Individual Free, Pro, company owner, admin, member, viewer: label and button per A1 table.
2. Seats full: invite shows the right text per role; nothing sent.
3. Refused requests (set max to 2): strip appears once, dismiss works, SyncIndicator line shows, indicator not red, edits stay local; delete one item, they sync.
4. Lapse the plan: badge `Read-only`, plan copy per role, viewer badge unchanged for a real viewer; send and export work; edits blocked; renewal lifts it.
5. Grace strip shows the date, editing works. Trial toast shows once.
6. Offline: buttons disabled. Handoff failure toast.
7. Idle CPU unchanged; light and dark; Tab order and Escape.

---

# Part B: web account area (8b)

Visual design: `design/website/*.html` as they are (layout, nav, cards, tables, dialogs). This part adds routes, roles, flows, states and copy. Static export: pages are client components, read `GET /api/auth/me` on load, 401 goes to `/signin/`. IDs and tokens travel in the query string (`?code=`, `?token=`), never as route params.

## B1. Pages, routes, who sees what
Routes keep the site's trailing slash. Company nav (mock-up): Overview, Members, Teams, Billing, Settings.

| Route | Page | Owner | Admin | Member | No company |
|---|---|---|---|---|---|
| `/signin/`, `/signup/`, `/forgot-password/`, `/reset-password/?token=` | public | yes | yes | yes | yes |
| `/account/` | Overview | full | full, billing card read-only | name, plan, own teams only | personal plan card, `Create a company` |
| `/account/members/` | Members and invites | all actions | invite, resend, revoke, role to Member or Admin, remove (not the owner) | hidden from nav; direct URL shows B3 denied | n/a |
| `/account/teams/` | Teams | create, rename, delete, members | same | own teams, read-only list | n/a |
| `/account/billing/` | Billing | all actions | read-only (no buttons, note `Only the company owner can change billing.`) | hidden; denied | personal billing (Pro) |
| `/account/settings/` | Settings | rename, transfer ownership, audit log, delete company | audit log only | hidden; denied | hidden |
| `/account/new-company/` | create company | n/a | n/a | n/a | yes |
| `/account/invite/?code=` | accept invite | | | | yes (signed-in; signed-out goes to sign in and back) |
| `/account/handoff/?token=&to=` | desktop handoff landing | yes | yes | yes | yes |

Gap in the architect note: member self-leave is not listed. Spec assumes `DELETE /orgs/:id/members/me` works for non-owners; owner must transfer first (see Open questions).

## B2. Flows the mock-ups omit
Sign up: `/signup/` fields Email, Password (hint `At least 8 characters.`), button `Create account`. Success goes to `/account/` or, when `?plan=business`, to `/account/new-company/`. Error: `An account with this email already exists. Sign in instead.`
Sign in: errors `Incorrect email or password.` and `Too many attempts. Try again in a few minutes.` Already signed in: redirect to `/account/`. Link `New to Volt? Create an account`. **No SSO button.**
Forgot password: Email, `Send reset link`; always answers `If an account exists for that address, we've sent a reset link.` Reset: New password, `Set new password`; expired or used token: `This link has expired. Request a new one.` with link to `/forgot-password/`. Success: `Password updated. Sign in.` and redirect to `/signin/`.
Create company: Company name, `Create company`, helper `Your 7-day Business trial starts now. No card needed.` Already in a company: page redirects to Overview. Success goes to Overview with the trial banner. 3 clicks from `/account/` (`Create a company`, type, `Create company`).
Accept invite when already in a company (blocked): page `You're already in {company}` / `A person can belong to one company. Leave {company} first, then open this invite link again.` Button `Go to my account`. No accept button. Wrong account (email mismatch): `This invite was sent to another email address. Sign in with that address.`
Start trial (individual): Billing page, Free state, card `Pro` with `Start 7-day Pro trial` (1 click, no card). Used once: the button becomes `Upgrade to Pro`. Company trial starts at company creation (no button).
Checkout: Billing, `Choose a plan` card: interval toggle `Monthly` / `Yearly` (radio group, default Yearly), company only: seats number input (min = seats in use, min 1), total line from the server `Total: $[AMOUNT] per month, billed yearly`, button `Continue to payment` (opens Stripe in the same tab). During a trial the line adds `You won't be charged until Dec 10.` Return: `/account/billing/?checkout=success&session_id=...` shows static `Confirming your payment…`, calls `.../refresh` once, then `Payment received. You're on Business.` If still not active: `Your payment is processing. This can take a minute.` + button `Check again` (rate-limited; no auto polling). `?checkout=cancel`: info box `Checkout canceled. You haven't been charged.`
Change plan and interval: `Change plan` and `Switch to monthly|yearly` open the Stripe portal (`.../portal`), where the switch happens at renewal. Helper under the button: `Takes effect at your next renewal on [RENEWAL DATE].` Company plan is Business only, individual plan is Pro only, so "change plan" means interval and seats.
Seats (owner): number stepper (`-` / input / `+`, 44 px targets). `-` is disabled at seats in use; helper `{n} in use. Remove members or revoke invites to go lower.` `Update seats` enabled only when changed; one confirmation Dialog. Add: `Add {n} seats? You'll be charged $[AMOUNT] now, prorated. From your next renewal: $[AMOUNT] per month.` Remove: `Remove {n} seats? This takes effect on [RENEWAL DATE]. There is no refund for the current period.` Buttons `Cancel` / `Add seats` or `Remove seats`. Server refusal below used: `Seats can't be lower than the {n} in use.`
Cancel (owner): dialog below (B3). After cancelling, the plan card reads `Cancels on [DATE]` and shows `Resume subscription` (portal).
Payment failed and grace: a warning banner on every account page (same banner component slot, warning tokens): owner `Payment failed. Update your payment method by Dec 17 to keep editing. After that your workspaces become read-only. Nothing is deleted.` + `Update payment method` (portal); admin and member: same text + `Ask the company owner to update the payment method.` Restricted: `Your company is read-only. Renew to edit again. Nothing is deleted.` + `Renew plan` (owner). Plan card badge: `Past due` / `Read-only` (text, not color alone).
Individual (Pro) without a company: Overview shows one plan card (Free or Pro, trial, renewal) and `Create a company`; Billing as above with seats hidden. Nav: Overview, Billing only.
Desktop handoff landing: `Signing you in…` (static) then redirects to `to`. Failure (expired or used, 60 s): `This sign-in link has expired.` + `Sign in` button to `/signin/?next=...`.

## B3. States and confirmations (per page)
Common: Loading = a static muted line `Loading…` in the content area (no skeleton animation, header and nav render at once). Error = box (error tokens, `role="alert"`) `Couldn't load this page.` + ghost `Try again` (one refetch). Offline/network: `You appear to be offline.` Permission denied (403 or role mismatch) = page body `You don't have access to this page.` + `Go to Overview`; nav never lists pages the role cannot open. Session expired mid-action: redirect to `/signin/?next=`.

| Page | Empty | Specific |
|---|---|---|
| Overview | usage rows show `0 / {max}`; activity `No activity yet.` | Activity (5 rows) loads for owner and admin only. Usage rows come from `GET /orgs/:id`; near-limit rows add text `Close to its limit.` |
| Members | members always has the owner; invites tab `No pending invites.` | Tabs `Members {n}` and `Invites {n}`; each loads when opened; 50 per page, `Load more` (cursor). Search filters loaded rows only and says `Search loaded members`. |
| Teams | `No teams yet. Create your first team.` + `New team` | Max 10, no pagination. Count line `{n} of {max} teams.` `New team` disabled at the cap with `Your plan allows {max} teams.` |
| Billing | Free individual sees `Choose a plan` only | No invoice table (see B4); `View invoices` opens the portal. |
| Settings | audit `No events yet.` | Audit log loads when the section is scrolled into view or opened, 50 per page, `Load more`; filter by type is client-side on loaded rows. Plan without audit log: `The audit log is part of Business.` |

Invite form (Members): fields Email, Company role (`Member` / `Admin`), Team (optional, `No team` default; team role defaults to Editor, changed later in the team), button `Send invite`. At no free seats the form is disabled with `No free seats. Add seats in Billing.` (owner link) or `Ask the company owner to add seats.` Duplicate: `This address already has an invite.` Already in another company: the inviter is not told; success text is always `Invite sent to {email}.`

Confirmation dialogs (one step each; Dialog; initial focus on `Cancel`; destructive button uses the existing destructive style):
- Remove member: title `Remove {name}?` body `{name} loses access to every {company} team. Their personal workspaces are not affected.` Buttons `Cancel` / `Remove member`. Owner row has no remove action. Guest rows say `Remove guest?` and `{name} loses access to the {team} team. Their personal workspaces are not affected.`
- Revoke invite: `Revoke invite for {email}?` body `The invite link stops working and the seat is freed.` `Cancel` / `Revoke invite`.
- Delete team: `Delete the team {team}?` body `Its {n} workspaces are removed for every member after 30 days. Copies on members' devices stay where they are.` `Cancel` / `Delete team`.
- Cancel subscription: `Cancel Business?` body `You keep Business until [RENEWAL DATE]. After that, workspaces become read-only. Nothing is deleted.` `Keep subscription` / `Cancel subscription`.
- Transfer ownership: `Transfer ownership to {name}?` body `{name} becomes the owner and can manage billing. You become an admin.` Select lists admins only. `Cancel` / `Transfer ownership`.
- Delete company: button disabled with `Cancel the subscription first.` while a subscription is active. Dialog `Delete {company}?` body `This removes the company, its teams and their synced workspaces from our servers after 30 days. Copies on members' devices stay where they are.` plus an Input labelled `Type {company} to confirm` that enables `Delete company`. `Cancel` / `Delete company`.
- Leave company (member, Settings of no-company area is not available, so in Overview `Leave company` link): `Leave {company}?` body `You lose access to its teams. Your personal workspaces are not affected.` `Cancel` / `Leave company`.
Success feedback is a Toaster-style message at the page bottom (`role="status"`), errors in the dialog (`role="alert"`), the dialog stays open on error.

## B4. Mock-up content phase 8 does not build
Hidden entirely, no "coming soon" and no disabled controls (phase 7 adds them): SignIn `Continue with SSO` and the `or` divider; Overview `Security` card; Settings `Sign-in and security` section (SSO, Require SSO, SCIM, Domain restriction, Add domain) and any mention in the Settings subtitle (it becomes `Company profile and the audit log.`). Also hidden because no endpoint exists: audit `Export CSV`; Members `Last active` column (shown only if the members response carries it); Billing `Billing details` block and `Invoices` table (replaced by two links to the Stripe portal: `Update billing details`, `View invoices`); `Update card` becomes `Update payment method` (portal).

## B5. Accessibility
- Focus order: skip link, header, company nav, page `h1`, page actions, content, footer. Dialogs trap focus, Escape closes, focus returns to the opener. After a route change focus goes to the `h1`.
- Forms: visible labels (no placeholder-only), errors tied with `aria-describedby`, `autocomplete` on email and passwords, `aria-invalid` on failed fields, submit on Enter.
- Tables (`Members`, `Audit log`): real `table` with `caption` (visually hidden), `th scope="col"`, row header on the name cell; actions are buttons with `aria-label` such as `Remove Selin Aydın`. Interval toggle and tabs use `role="radiogroup"` and `role="tablist"` with arrow-key support.
- Status and toasts `role="status"`, errors `role="alert"`; banners are static text, no live regions that update on their own.
- Contrast: existing tokens only; check body, muted and warning text against both backgrounds in light and dark (target AA 4.5:1). Badges carry text.
- Targets at least 44 px (`min-h-[44px]`, as in `Header`). Phone width (360 px): nav becomes a horizontally scrollable row, tables become stacked cards with `th` text as labels, dialogs go full width, no horizontal page scroll.

## B6. Marketing copy changes (`apps/web/src/content/site.ts`, Header, when 8b ships)
- `site.signInUrl` and Header `Sign in`: `/signin/` (already-signed-in users are redirected to `/account/`).
- Pro and Business `cta`: `href` becomes `/signup/?plan=pro` and `/signup/?plan=business`; Free stays `Download`.
- `companyPoints` `One bill`: `Per-seat pricing, monthly or yearly. Manage seats and plans from your account on the web.` Remove the `Single sign-on` point (phase 7) or replace with `Roles per team` only if phase 1 copy exists; recommended: remove.
- Business `points`: `SSO, SCIM and audit log` becomes `Audit log`. `comparison`: delete row `SSO, SCIM, domain restriction`. FAQ `Do you support single sign-on?` answer: `Not yet. It is planned for Business.` (or remove the question).
- FAQ: `Can I switch between monthly and yearly?` answer `Yes, from Billing in your account on the web.` `How does the trial work?` answer `Seven days of the full plan. No card needed to start; choose a plan before it ends.` (only if the card decision stays "no card", otherwise keep the current text). `What happens if I stop paying?` answer adds `You get a grace period to fix payment first.` (state the length once it is decided). `How does per-seat billing work?` unchanged.
- Out of scope but flagged: Business rows `Roles and folder permissions`, `Comments, mentions and presence`, `Fork and merge` promise phases 1, 5 and 6; tell the owner before launch.

## B7. Resource notes
Pages fetch only their own data on mount; lists use cursors of 50 and load more on click; the Teams list is capped at 10; Members, Invites and Audit panels load only when opened; no polling, no timers, no `visibilitychange` refetch; after a mutation only the affected list refetches. No new runtime dependency.

## B8. Checklist (UI tester)
1. Each role (owner, admin, member, no company) sees exactly the nav and buttons in B1; direct URLs to hidden pages show the denied state.
2. Sign up, sign in, forgot and reset flows including expired link; no SSO anywhere.
3. Create company, start trial, checkout success, checkout cancel, late webhook (`Check again`).
4. Seats: cannot go below in use; add and remove dialogs show the right copy.
5. All six confirmation dialogs: copy, focus on Cancel, Escape, error keeps the dialog open.
6. Invite blocked for a user already in a company; invite page copy.
7. Grace and restricted banners per role. Handoff success and expired link.
8. Keyboard only, 360 px width, light and dark, screen-reader names on table actions.

---

# Differences from the architect note and the mock-ups
- Mock-up `Invite role: Member/Admin` and activity text `as Editor` mix company and team roles; spec keeps company role in the invite form and team role in the team (follows F8-01).
- Mock-up Overview shows Security and Settings shows SSO/SCIM/domain: hidden (note says nothing is built; phase 7).
- Mock-up `Cancel subscription`, `Update card`, billing details and invoices: done through the Stripe portal; there are no own endpoints for them in F8-09.
- Mock-up Members filter `Active / Pending`: real data comes from two endpoints, so two tabs.
- Admin billing: mock-ups assumed admins see Billing; note says billing is read-only for admins; follows the note.
- Gaps in the note: self-leave for members; a `guest` flag in the members response (desktop badge, web `Guest` badge); usage numbers (largest-workspace requests and chains) in `GET /orgs/:id`; the Stripe portal must allow cancel, resume, plan interval and payment method (seat quantity stays off).

# Open questions
1. Audit log: visible to admins (recommended: yes, read-only) or owner only? The note says only that it exists.
2. Member self-leave: add `DELETE /orgs/:id/members/me` for non-owners (recommended: yes), otherwise a member can never leave to join another company without an admin.
3. Trial card: decision 4 in `F8.md` is still open. This spec assumes no card; the FAQ and checkout copy change if the user chooses otherwise.
4. Remove the SSO and SCIM claims from the marketing site until phase 7 (recommended: yes) or keep them as "coming later".
5. Email verification at sign-up: not in the note; recommended: none in 8b, add with phase 7.

## User decisions (approved 2026-12-03)
- Spec approved. Admin access to the audit log: yes. Member self-leave: yes. Trial: no card.
- Email verification gate: none added in 8b (the phase 2 behaviour stays).
- SSO claims stay on the marketing pages (the site describes the finished roadmap, decided 2026-12-02); SSO/SCIM/domain controls stay hidden in the account area until phase 7.
