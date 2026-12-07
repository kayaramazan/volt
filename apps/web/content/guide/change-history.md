---
title: Change history
description: See who changed a request or folder, compare versions and restore an earlier one.
order: 220
section: Teams
---

Change history records edits to synced requests and folders. It is separate from [request history](/guide/history/), which is your own list of sent requests and never leaves your computer.

## See who edited

"Last edited by" shows in three places:

- a muted line at the right end of the request's name row, above the URL bar (it shrinks away first when the editor is narrow), for example "Last edited by Ada · 3 min ago";
- the header of a collection's settings;
- the tooltip of a folder in the sidebar.

## Open the history

![Change history dialog showing a diff](change-history-1-dark.png)

1. Right-click a request or folder and choose **Change history**. You can also use the command palette: **Change history for this request**.
2. Pick a version in the list. Each entry shows who changed it and when.
3. Under **Changes in this version**, read what changed. Long values are cut off; choose **Show all** to see them.
4. Use **Load more** to go further back.

Edits by the same person in a short period are combined into one entry.

## Restore a version

1. Open the version you want. The newest one says "This is the current version."
2. Choose **Restore** and confirm. Chita replaces the current version with the old one. The replaced version stays in the history, so you can undo this.
3. If the request is open with unsaved changes, those are lost.

Restoring a deleted request brings it back. Viewers cannot restore, and restoring needs a connection.

## What is kept

| | Free | Pro | Business |
|---|---|---|---|
| History kept for | 7 days | 30 days | 90 days |

The dialog shows "History is kept for N days on your plan." with **Keep history longer**, which opens your account on the web.

- **Secret variables are never stored.** Auth and header values are kept for the retention window, so do not put tokens in them if you do not want them in history. Use secret variables instead (see [Privacy and security](/guide/privacy-and-security/)).
- Change history is part of a synced workspace. Local-only workspaces have none.

## What happens if

- **You downgrade:** when the 14-day grace period ends, history older than your new window is removed.
- **A teammate overwrote your edit:** the older value is in history and in the conflict banner. See [When two edits collide](/guide/conflicts/).
