# F5 UI spec: comments, notifications, presence (F5-01, F5-02, F5-03 UI part) and DEF-1 copy

English copy, final unless in [BRACKETS]. Assumptions until F5.md lands: comments, notifications and presence come from the server over the existing authenticated API and the existing SSE stream (no new connection); comments are Business-plan only [confirm with PM]; viewers can read comments, editors and up can write; notifications are per user across workspaces.

Rules. Existing parts only: `Dialog`, `Button`, `Input`, `Tabs`, `Select`, `ReadOnlyHint`, `PlanUi` (`LimitErrorBox`, `EntryView`, `PlanReadOnlyBadge`, strips), toast, lucide icons, `formatRelativeTime`. No new colors, fonts, styles. No timers, polling, animation loops or live counters: relative times are computed on render, never ticked. Light and dark via tokens. No state by color alone (icon or text always).

## 1. Comments (F5-01)

### Where it lives
- Request: a `MessageSquare` icon button with count text at the right end of the existing tab strip row of `RequestEditor`, label `Comments` (icon plus count, e.g. `3`; no count when 0). Click opens a right-side drawer (1 click). Keyboard: Tab to it, Enter; command palette entry `Comments on this request`. No new global shortcut.
- Folder: same button in the collection settings modal header (next to "Last edited by"), and right-click menu item `Comments` on a folder row. The sidebar row gets no new icon or badge (tree DOM unchanged).
- The count comes from data the sync pull already carries (`commentCount` per item). If the server does not send it, the button shows no count. No extra request.

### Panel
- Lazy chunk, opened as a `Dialog`-based side drawer [if no drawer exists, use `Dialog` `max-w-xl`; recommendation: `Dialog`, nothing new]. Title `Comments`, description `<request or folder name>`. Nothing is fetched or mounted until it is opened; closing discards state; Escape closes; focus returns to the opener.
- Layout: list of top-level comments, oldest first (conversation order), each with its replies indented one level (one level only, no deeper threads). Each comment: name, relative time (absolute in `title`), text, row actions `Reply`, and for your own comments `Edit`, `Delete`. Edited comments show `edited` muted text.
- Composer fixed at the bottom: multi-line `Input` (textarea), placeholder `Write a comment. Type @ to mention.`, button `Comment` (primary, disabled when empty), hint `Ctrl/Cmd+Enter to send`. Reply: click `Reply`, the composer shows a muted line `Replying to Ayse` with a `Cancel` ghost button.
- Main action click count: open panel, type, Comment = 2 clicks plus typing (1 if Ctrl/Cmd+Enter).
- Pagination: first page 30 top-level comments (oldest of the newest page last), `Load earlier comments` button at the top; replies of a loaded comment load with it (cap 20 shown, then `Show N more replies` button). In-memory bound 300 comments; beyond that `Load earlier comments` stays but oldest pages are dropped from memory with the muted line `Older comments are hidden to keep Volt fast. Close and reopen to start from the latest.` No infinite scroll, no auto-fetch. No virtualization needed at this bound.
- New comments from teammates while the panel is open arrive over the existing SSE stream as a muted button at the bottom `1 new comment` (Enter/click scrolls to it). They are not inserted under your cursor.
- Long text: comment body `whitespace-pre-wrap break-words`, max 2000 characters (counter appears at 1800: `1,950 / 2000`, static, updates on input only); bodies over 12 lines collapse with `Show more` / `Show less`. Long names truncate with ellipsis, time stays visible.
- Deleted author: name `Deleted user`, a generic user icon in place of the avatar initial, text kept. Your own deleted-by-admin comment: `This comment was removed.` (muted, italic not used; plain muted).
- Delete: one confirmation, inline in the row: `Delete this comment?` with `Delete` (destructive style used elsewhere) and `Cancel`. A comment with replies becomes `This comment was deleted.` and keeps its replies. Click count: Delete, confirm = 2.

### @mention autocomplete
- Typing `@` at a word start opens a listbox above the composer (`role="listbox"`, options `role="option"`) with workspace members matching the typed prefix, max 8 rows, each: initial avatar, name, muted email. Members come from the already loaded member list of the workspace (no request per keystroke; filtering is local). Empty match: `No matching members`. Viewers are listed too (they can be notified).
- Keys: Up/Down move, Enter or Tab inserts `@Name `, Escape closes the list (text stays). Focus never leaves the textarea (`aria-activedescendant`); the active option is announced. Mouse click also inserts.
- A mention inside the text renders as a medium-weight `@Name` (font weight, not color alone). Mentioning someone without access to the item is impossible (they are not listed).
- Members list is not loaded yet or failed: list shows `Members unavailable. Mentions are off for now.`; the comment can still be sent as plain text.

### States
- Loading: `Loading comments…` (static text).
- Empty: `No comments yet. Start the conversation.` (editors) / `No comments yet.` (viewers).
- Error: `LimitErrorBox`-style box `Couldn't load comments.` with `Try again` button. Send failure keeps the text in the composer and shows under it `Couldn't send your comment. Try again.` (`border-error/30 bg-error/10 text-xs text-error`).
- Offline: banner line `You're offline. Comments need an internet connection.` Loaded comments stay readable; composer disabled with the same reason in its placeholder. Unsent text is kept in the field.
- Viewer / read-only: composer replaced by muted `Viewers can read comments but can't write them.` with `ReadOnlyHint`. Plan read-only workspace: `This workspace is read-only because of your plan.` (existing wording), composer disabled; reading stays.
- Signed out: the Comments button is hidden everywhere (no server data); no upsell.
- Plan-gated (not Business): the Comments button is shown with a `Lock` icon. Click opens the same panel body with: `Comments are available on the Business plan.` and `EntryView` action (`Upgrade in browser` for Free and Pro personal; company members: `Ask your company admin to upgrade.` without button), matching the existing PlanUi patterns. Existing comments from before a downgrade stay readable [confirm with architect], writing is blocked with the same text.

## 2. Notifications (F5-02)

### Entry point
- A `Bell` icon button in the existing app top bar, right side next to the account/theme controls [exact slot: same row as the existing Teams/Account button; no new row]. Unread badge: a small count pill on the icon with text, `9+` above 9; hidden at 0. The button `aria-label` reads `Notifications, 3 unread` or `Notifications`.
- Click opens a popover-style `Dialog` (`max-w-md`), lazy chunk, 1 click. Keyboard: Tab to the button, Enter; command palette entry `Open notifications`.
- The badge count comes from one number delivered over the existing SSE stream and the sign-in pull. No polling. While the window is hidden, updates are not rendered; on show they are applied in one batch (one render).

### List
- Title `Notifications`. Header actions: `Mark all as read` (ghost, disabled at 0 unread).
- Rows, newest first, 30 per page, `Load more` button at the end (no infinite scroll; in-memory bound 150 rows, then the muted line `Older notifications are hidden. Close and reopen to start from the latest.`).
- Row: type icon (`UserPlus` invite, `AtSign` mention, `MessageSquare` comment or reply), text, relative time, unread marked by a text label `New` (not a dot or bold only). Row is one button: click marks it read and navigates (1 click).
  - Invite: `Ayse invited you to join "<Team>".` Click opens the Teams modal on the invite (existing accept flow; no separate accept here).
  - Mention: `Ayse mentioned you in "<request or folder>".` Click opens the item and its Comments panel.
  - Comment or reply: `Ayse commented on "<request or folder>".` / `Ayse replied to your comment on "<request or folder>".` Same navigation.
- Per-row mark as read without navigating: `Mark as read` icon button (`Check`) with tooltip, keyboard reachable; no separate delete. Read rows stay in the list.
- Long text: the item name truncates after 2 lines; the sender name stays whole up to 24 chars then ellipsis.
- Deleted user: `Deleted user mentioned you in "<item>".`
- Target no longer available (item deleted or access lost): row is muted, click shows toast `This item is no longer available.` and marks it read.

### States
- Loading: `Loading notifications…`.
- Empty: `You're all caught up.`
- Error: `Couldn't load notifications.` + `Try again`. Mark-read failure: toast `Couldn't update notifications. Try again.`; the row stays unread.
- Offline: `You're offline. Notifications will update when you reconnect.` Loaded rows stay; mark-read is disabled with tooltip `Connect to the internet to mark as read.` (no hidden local queue; keeps the app simple and the state in one place).
- Signed out: bell hidden. Viewer: same as everyone (read-only does not affect notifications). Plan: invites work on every plan; mention and comment notifications only exist where comments exist (Business), so non-Business users see only invites; no upsell inside the notifications list.
- Do not show OS-level notifications in this phase [recommendation: none; confirm].

## 3. Presence (F5-03)

- Where: a small avatar group (initial circles, max 3, then `+2` text circle) at the right end of the existing request tab strip row, left of the Comments button, for the active request tab only. Same for the open folder settings modal header. No presence in the sidebar tree and no per-tab avatars (keeps the tab strip and tree DOM unchanged).
- Hover or focus tooltip: `Ayse and Mehmet are viewing this request.` / `Ayse is viewing this request.` / `Ayse, Mehmet and 2 others are viewing this request.` The group is a button (Enter opens a small list in the same tooltip style [if no popover exists, tooltip only; recommendation: tooltip only]). `aria-label` carries the same sentence. Avatars have initials plus a text label in the tooltip; identity is never conveyed by color alone.
- Data: sent only when the active tab changes (no heartbeat). Disconnect is detected by the server. There is no "typing", cursor, or live editing indicator, no animation, no counters.
- Edit warning: when someone else has the same request open and you are an editor, the tooltip adds `Edits sync when you save.` (static text; no blocking).
- Window hidden: presence updates are not rendered; applied once on show. Your own presence for the hidden app stays as last sent (server handles it).
- States: nobody else: nothing is rendered (zero cost). Offline or signed out: nothing rendered, no error. Unsynced or local-only request: nothing. Viewer: sees avatars the same way. Plan-gated (not Business): not shown, no upsell (presence is passive). Deleted user: `Deleted user` in the tooltip with the generic user icon.
- Bound: at most 20 users tracked per item; the rest counted in `+N`.

## 4. Cross-cutting
- Keyboard: every control is a real button; Dialog gives focus trap, Escape, focus return. Composer: Ctrl/Cmd+Enter sends, Escape inside the mention list closes only the list. Notification rows are in a `role="list"`; Tab order: close, Mark all as read, rows (each with its mark-read button), Load more.
- Screen reader: new items announced via one `aria-live="polite"` region updated only on batch apply (`1 new comment`, `Notifications, 3 unread`), not per event. Badge count is in the button label.
- Dark theme: tokens only (`text-text`, `text-text-muted`, `border-border`, `bg-warning/10`, `bg-error/10`); nothing hard-coded.
- Narrow window (under about 640 px): the comments and notifications dialogs go full width; composer stays pinned at the bottom; the avatar group collapses to `+N` text button if the tab strip overflows; the Comments button shows icon and count only. Row actions wrap below the text.
- Resource notes: comments, notifications and presence code are lazy chunks, mounted only when opened (the bell button and avatar group are tiny stubs). No timers, no polling, no new connection (existing SSE), SSE listeners removed on unmount, in-memory pages bounded as above, member list for mentions reused, not refetched. Not rendered while the window is hidden.

## 5. DEF-1: Resolve conflicts copy
Problem: `ConflictsModal` description says `Your local edits below were overwritten by a sync pull. Restore yours to push them back, or dismiss to accept the incoming version.` always, but the banner has two modes. In the overlap (replaced) mode the banner says `Your newer edit replaced Ayse's change to Headers` (mine won), while the modal tells the user their edits were overwritten and offers `Restore theirs`, which contradicts it.

Proposed copy (the modal chooses by the same `replaced` condition the banner uses; a mixed list uses the neutral text):
- Overwritten mode (mine lost; `Restore mine`): description `A sync pull replaced your edits below with a teammate's newer version. Restore yours to push them back, or dismiss to keep the teammate's version.`
- Overlap mode (mine won; `Restore theirs`): description `Your newer edits replaced a teammate's change to the same field. Their earlier value is kept here. Restore theirs to bring it back, or dismiss to keep your version.`
- Mixed: description `Some of your edits were replaced by a teammate, and some of your newer edits replaced theirs. Each item says which.`
- Per-item line (when the card has none): overwritten mode `Replaced by Ayse's version`, overlap mode `Your version is current; Ayse's earlier value is saved`.
- Buttons stay: `Restore mine` (tooltip `Put your version back and sync it`), `Restore theirs` (tooltip `Put Ayse's earlier version back and sync it`), `Dismiss` (tooltip `Keep the current version and remove this entry`). Dismiss wording `Dismiss` is unchanged.
- Banner copy stays as is; optionally align `Your newer edit replaced Ayse's change to Headers` with the modal title by keeping the `Review` button text. Title stays `Resolve conflicts`.

## Open questions for the user
1. Plan gate: comments Business-only? Recommendation: yes, shown locked with upsell on Free and Pro, and invites remain on every plan.
2. Presence visibility: avatars for the active request tab and folder modal only, no sidebar? Recommendation: yes (zero tree cost).
3. Comment panel: use `Dialog` instead of a new drawer? Recommendation: `Dialog`, no new component style.
4. OS-level notifications this phase? Recommendation: no, in-app only.
5. After a downgrade, keep old comments readable? Recommendation: yes, read-only.
6. Offline mark-as-read: block or queue locally? Recommendation: block (no local queue, simpler and cheaper).
7. Apply the DEF-1 mode-aware modal copy above? Recommendation: yes.

## User decisions (approved 2026-12-04)
1. Viewers can read and write comments (they still cannot edit requests). Approved as recommended; this overrides the PM card's "viewer read-only" proposal.
2. A comment containing the author's own secret value is stopped before posting, with "Replace with {{key}}" or "Send anyway". Approved as recommended.
3. Notifications: newest 500 per user, at most 90 days, pruned on write, no timer. Approved; overrides the PM card's 30 days.
4. Accepted as recommended: comments, mentions, notifications and presence on Business team workspaces only (trial and grace included); after a downgrade comments stay readable and new writes stop; author edits, author or OWNER deletes; in-app notifications only, no email; presence clears when the window is hidden; a deleted account's comments stay as "Deleted user"; no comment count in the sidebar; comment notifications go to earlier commenters on the row (max 20); comments panel is a Dialog; no OS notifications; mark-as-read blocked offline; mode-aware DEF-1 copy; F5-00 = DEF-1, DEF-6, link-page.test.ts flake.
