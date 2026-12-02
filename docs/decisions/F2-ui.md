# F2 UI spec: F2-01 to F2-05

App copy is English; all text below is final. Only existing components and tokens: Button (default, ghost, danger, primary), Input, Select, Dialog, Toaster, strip style of ConflictBanner, error box (border-error/30 bg-error/10 text-xs text-error), lucide icons. No new colors, no timers, no polling, no live counters. Everything is Tab/Enter/Space/Escape reachable; Dialogs trap focus, Escape cancels, focus returns to the opener. Light and dark use the existing tokens only. Role comes from the loaded team record (owner / editor / viewer).

## Data and loading rules
- Members load only when a team card's "Members" row is expanded (collapsed by default; closed teams cost zero requests and zero render). Server pages of 25; "Show more" button appends the next page. Over 25 members is the only case needing it; no virtualization needed below 200 rows.
- The list refetches only after a member action result (query invalidation) and on the existing SSE/team invalidation. No interval, no refetch on focus beyond the existing default.
- Team modal code for F2-01/02/04 stays inside the lazy TeamsModal chunk. AuthScreen additions (F2-05) are in the AuthScreen chunk already loaded when logged out.

## F2-01 Member panel (TeamsModal, inside each team card, under the member count)
- Header row: `ChevronRight`/`ChevronDown` + "Members (N)". Click or Enter/Space toggles (1 click to open).
- Row: name (text-13), email (text-[11px] text-text-muted), role. Own row has "(you)" after the name.
- Visibility by viewer role:
  - Owner: role `Select` (Owner, Editor, Viewer) on every row except own; "Remove" ghost icon button (`UserMinus`, aria-label "Remove <name>"). Own row shows plain text "Owner" and no Remove. Role change: 1 click to open select + 1 to pick, applies immediately, no confirmation (reversible). Select is disabled with "Saving…" while pending; on failure it reverts and the error box shows "Couldn't change the role. Try again."
  - Editor and viewer: roles are plain text, no Select, no Remove. A "Leave team" ghost button at the bottom of the panel.
  - Owner "Leave team": hidden if the owner is the only owner; instead the muted line "You are the only owner. Transfer ownership before leaving." with a "Transfer ownership" link-button (opens F2-02 dialog). If another owner exists, Leave is shown.
- Remove member (1 confirmation Dialog): title "Remove <name>?", body "They will lose access to this team's workspaces. Their local copies stay on their device.", buttons "Cancel" (default focus) and "Remove" (danger). Total 2 clicks. Success toast "Removed <name>."
- Leave team (1 confirmation Dialog): title "Leave <team>?", body "You will lose access to this team's workspaces. You can rejoin only with a new invite.", buttons "Cancel" (default focus), "Leave team" (danger). 2 clicks. Success toast "You left <team>." and the card disappears; if the active workspace belonged to that team the app switches to the first personal workspace.
- States: loading = 3 skeleton-less text rows "Loading members…" (static); empty (should not occur, owner always listed) = "No members yet."; error = inline error box "Couldn't load members." with "Retry" button; permission error on action (role changed meanwhile) = "You no longer have permission to do that." and list refetch.

## F2-02 Transfer ownership and delete team (team card footer, owner only)
- Footer row, owner only, two buttons: "Transfer ownership" (default) and "Delete team" (danger). Hidden for editor and viewer.
- Transfer: Dialog "Transfer ownership of <team>". `Select` "New owner" lists other members (editors and viewers, by name and email; page of 25, search-as-you-type is not offered). Body: "You will become an editor. This can't be undone by you." Buttons "Cancel", "Transfer" (danger, disabled until a member is chosen). 3 clicks (open, pick, confirm). Empty (no other members): Select is disabled, text "Invite a member first." Success toast "<name> is now the owner."
- Delete team: Dialog "Delete <team>?" Body: "This permanently deletes the team, its shared workspaces and all synced data for every member. Local copies on each device are kept." Confirmation input (Input) "Type the team name to confirm", the "Delete team" danger button stays disabled until the text matches the name exactly. 3 clicks plus typing. Enter in the input submits only when it matches. Success toast "Team deleted." Error: error box "Couldn't delete the team. Try again."; Dialog stays open.
- Pending: buttons disabled and labelled "Transferring…" / "Deleting…".

## F2-03 Move workspace to team and team picker
- Move: workspace context menu / workspace switcher item "Move to team…" on personal workspaces only (not shown for team workspaces and not for viewers). Shown only when the user belongs to at least one team where they are owner or editor; otherwise the item is replaced by a disabled one with tooltip "Join or create a team first."
- Dialog "Move <workspace> to a team". `Select` "Team" (only teams where role is owner or editor; preselected when there is exactly one). Body: "Everyone in the team will see this workspace and its requests. Secret values stay on this device." Buttons "Cancel", "Move" (primary). 3 clicks (menu, pick team, Move). It is not destructive, so one confirmation is the Dialog itself. Pending "Moving…"; success toast "Moved to <team>."; the workspace badge becomes the team label. Error: error box "Couldn't move the workspace. Try again." and nothing changes locally.
- Create (NewWorkspaceModal): add a `Select` "Team" under Name with options "Personal (only me)" (default) then the teams where the user is owner or editor. The field is hidden when logged out or when the user has no teams (modal looks as today). Team list comes from the already loaded teams query, no extra fetch. Create button text unchanged.

## F2-04 Invite flow
- Send (existing "Invite by email" field per team card; owner only, also editor if F1 permits; viewer sees no field). Role `Select` (Editor default, Viewer) sits left of the Invite button. 1 click after typing; Enter submits. Invalid email: inline "Enter a valid email address."
- Result by server response:
  - Mail sent: green line "Invitation sent to <email>." plus the code box as today.
  - Mail not configured (server reports it): neutral strip (ConflictBanner style): "Email isn't set up on this server. Share the invite link yourself." and a `Copy` button "Copy invite link" (copies `volt://invite/<code>`; toast "Invite link copied."). The code box with "Copy" stays under it. 1 click to copy.
  - Send failed but invite created: same strip with "Couldn't send the email. Share the invite link yourself."
- Deep link `volt://invite/<code>`: the main process hands the code to the renderer once; no listener loops.
  - Logged in: open TeamsModal, prefill "Paste invite code" and auto-run Join once (0 extra clicks); show success "Joined <team name>." or the F1-03 messages. The modal must not auto-retry on error.
  - Logged out: AuthScreen shows the strip "You've been invited to a team. Sign in or create an account with the invited email address to join." The code is kept in memory only; after login or sign-up the same Join runs automatically, once.
  - Email mismatch (`INVITE_EMAIL_MISMATCH`): error box in TeamsModal, text of F1-03 "Different account": "This invite was issued for a different account. Sign in with the email address that received the invite, or ask the sender for a new invite." plus a ghost button "Sign out" (1 click, then back to AuthScreen with the invite strip above, code retained). Never show the invited address.
  - Unverified account (see F2-05): Join is allowed only after verification; error "Verify your email address to join this team." with the "Resend" action.
  - Deep link while the app is closed: app starts, goes through the same two paths. Malformed link: ignored, toast "This invite link isn't valid."

## F2-05 Forgot password and email verification
- AuthScreen (login mode only): muted link-button "Forgot password?" right-aligned under the Password field (Tab order: Password, Forgot, Sign in).
- Step 1, mode `forgot`: same card. Heading "Reset your password", body "Enter your account email and we'll send you a reset link." Input email (autofocus), primary "Send reset link", ghost "Back to sign in". Pending "Sending…". Always shows the same result (no account enumeration).
- Step 2, success: "Check your inbox" heading, body "If an account exists for <email>, a reset link is on its way. It expires in 1 hour." Buttons "Back to sign in" and ghost "Resend" (1 click, disabled during request; server rate limit error shows "Please wait a moment before trying again."). Mail not configured on server: error box "Email isn't set up on this server. Contact your administrator."
- Reset form (opened from `volt://reset/<token>` link; same deep link route as invites): mode `reset`, heading "Choose a new password", fields "New password" (placeholder "At least 8 characters", minLength 8) and "Confirm password", primary "Set password". Mismatch: "Passwords don't match." Invalid or expired token: error box "This reset link is invalid or has expired." with a ghost "Request a new link". Success: back to login with strip "Password updated. Sign in with your new password." Focus on the first field in each step; Enter submits.
- Verification banner: when logged in and email unverified, a thin strip under the TopBar (ConflictBanner style, neutral): "Verify your email address to join teams and send invites." with "Resend email" (ghost) and dismiss "x" (hidden for the session). Resend: 1 click, toast "Verification email sent." Then disabled with label "Sent" until reload. Verifying: link `volt://verify/<token>` shows toast "Email verified." and the strip disappears; invalid or expired: toast "This verification link is invalid or has expired." with banner kept. The verified flag comes from the existing auth status query, invalidated after the deep link; no polling. Mail not configured: strip text "Email verification isn't available on this server." with no Resend button.
- Verified users and logged-out users: banner not rendered, no code loaded.

## Performance
Nothing new at idle. Member list and audit panels mount on expand. Deep links are processed once per event. Select options come from loaded queries; max 25 member options per page.
