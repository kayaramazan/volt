# F1 UI spec: F1-02, F1-03, F1-04

Role names (viewer/editor) and the secret model come from F1.md. Only existing tokens and components (Button, Input, Dialog, Tabs, Toaster, ConflictBanner strip style, lucide icons: Lock, KeyRound, Eye, EyeOff, AlertTriangle). No new colors, no timers, no live counters. Everything is Tab/Enter/Space/Escape reachable; focus rings are the existing ones. Role comes from the already-loaded workspace record, so there is no extra fetch or subscription.

## F1-02 Viewer read-only mode
Applies only when the active workspace is a team workspace and role = viewer. Personal workspaces and editors: zero change, zero extra code loaded.
- Badge: next to the workspace name in the TopBar/workspace switcher: `Lock` icon (12px) + "Viewer" (text-[11px] text-text-muted, border-border rounded). Tooltip and aria-label: "You have view-only access to this workspace." In the Teams modal and workspace list the role shows as plain text "Viewer" / "Editor" after the team name.
- One inline hint, shown once per session, at the top of the request editor (strip style of the ConflictBanner, neutral border-border bg-bg-elevated text-xs text-text-muted): "View-only workspace. You can send requests, but changes are not saved." Dismiss "x" button (1 click, remembered for the session). No modal, no toast loop.
- Read-only (controls rendered disabled/readOnly, opacity-40 only on buttons; text stays readable):
  - RequestEditor: URL input, method select, name; Params/Headers/Auth tables (KeyValueEditor `readOnly`: no add row, no delete, no enable checkbox, values selectable and copyable); Body and Scripts/Tests (CodeEditor readOnly, cursor and selection still work); Save button hidden.
  - Sidebar: no rename, drag, delete, new request/folder/collection, import. Context menu keeps only: Open, Copy URL, Copy as cURL, Export (read-only). Drag handles disabled. "+" buttons hidden.
  - Environment editor: opens, all cells readOnly, no add/delete/Save; secret rows follow F1-04. Chain board: pan/zoom/select/inspect and Run work; no add/connect/move/delete node, inspector fields readOnly.
- Still works: Send (history is local), view and copy history, view responses, copy, Save response to file, code generation, search, export. Sending never edits the request; viewer-only variable overrides stay in memory and are not synced.
- Blocked write attempt (Cmd/Ctrl+S, Delete, F2, paste into a locked editor, drag): nothing changes; the same hint strip reappears if dismissed, with text "View-only workspace. Ask a team editor to make changes." and focus stays where it was. At most one toast-free hint at a time; repeated attempts do not stack.
- Role changes while open (viewer becomes editor, discovered on next normal sync): controls unlock without reload, no message beyond the badge disappearing. Removed from team: existing removal flow, out of scope.
- Loading: until role is known, treat as read-only (no flicker of editable controls).

## F1-03 Invite errors (TeamsModal, "Join a team" section)
Location unchanged: input "Paste invite code", button "Join" (1 paste + 1 click, Enter submits). The error shows in the existing top error box (border-error/30 bg-error/10 text-xs text-error); also clear it when the code input changes. Code compare is case-insensitive, whitespace trimmed (server side per F1.md). Messages by server error kind, never echoing the invited email, team owner or any address:
- Different account: "This invite was issued for a different account. Sign in with the email address that received the invite, or ask the sender for a new invite."
- Expired: "This invite has expired. Ask a team admin to send a new one."
- Already used: "This invite has already been used. If you are not a member yet, ask a team admin for a new invite."
- Not found / malformed: "Invite code not found. Check the code and try again."
- Team full (existing limit): existing message kept. Network/other: "Couldn't join the team. Check your connection and try again."
- Success: existing green line "Joined <team name>." Join stays disabled while pending ("Joining…"). Input keeps the pasted code on error so it can be fixed (no re-paste); focus returns to the input.
- Sender side (invite code shown after Invite): add one muted line under the code, "Only the invited email address can use this code." No new controls.

## F1-04 Secret variables
Secret flag = a per-row toggle in the environment and collection variable editors (EditEnvironmentModal, GlobalsModal if it shares the editor, collection variables).
- Editor row: existing columns plus a `KeyRound` icon toggle before the value, aria-label "Mark as secret" / "Secret" (aria-pressed), tooltip "Secret: the value stays on this device only and is never synced." 1 click to mark. Secret values render masked (••••••) with an Eye/EyeOff toggle (1 click, per row, resets on close). Unmarking a secret that holds a value shows no confirmation (non-destructive; the local value stays, the row becomes a normal synced variable and the editor shows the tooltip "Value will now sync to the team." before Save).
- Device indicator: in the editor footer/header, a `Lock` line in text-[11px] text-text-muted: "Secret values are stored only on this device." Shown only if the editor has at least one secret row or team workspace.
- Teammate with no local value (secret row arrives with empty value): row value cell shows an empty masked Input with placeholder "Set your value" and an `AlertTriangle` icon in text-warning (existing token; fall back to text-accent if absent). The key name stays visible. Entering: click/Tab into the cell, type, Enter or blur saves locally (1 click + typing); the warning disappears. aria-label "Set your value for <variable>". Editors (not viewers) and viewers may both enter their own local value (it is local, not a write to the team); this is the one allowed edit in viewer read-only mode, via the cell only.
- Count line at the top of the editor when any secret is unset: "N secrets need your value." (static, updated on edit only).
- Secret model variants (see F1.md):
  - Keychain-only: no value anywhere in synced data; the new-secret creator is just another device, so their own row also reads "Set your value" until typed. Clearing a value = delete from the keychain, one confirmation ("Clear your value for <variable>? You will need to enter it again." Clear / Cancel).
  - Shared default + local value: row shows two parts: synced default (masked, editable by editors, readOnly for viewers) and a "Your value" cell that overrides it. If the local cell is empty it falls back to the default, no warning; the hint under the cell reads "Using the shared default." Warning state appears only when both are empty. "Reset to default" (1 click, no confirmation, local only) clears the local override.
- Send flow with an unset secret (request uses {{name}} resolving to an empty secret): the request still sends nothing blocking. Before send, an inline strip above the response area (same strip style as the F0.5 notice, border-warning/30 bg-warning/10 or accent fallback): "This request uses a secret with no value on this device: {{name}}." Buttons: "Set value" (opens the environment editor focused on that cell, 1 click) and "Send anyway" (1 click). Plain Send/Cmd+Enter sends only if the strip was already shown once for the same variable this session; otherwise first press shows the strip and focus moves to "Set value". The unresolved variable keeps today's highlighted-unresolved rendering in the URL field. No modal.
- Logs and surfaces: masked everywhere values appear (history, code gen, export show "<secret>" instead of the value; export note: "Secret values are not exported.").

## Performance
Nothing new at idle. Variable tables use the existing KeyValueEditor rows; no per-row subscriptions. Editors for large variable sets (more than 200 rows) use the existing list rendering with the page cap of 100 rows per "Show more" button. The unset-secret check runs only at send time and when the editor opens.
