---
title: When two edits collide
description: How Chita merges edits from several people, and how to restore a value that was replaced.
order: 110
section: Sync and account
---

When two people edit the same synced item, Chita merges what it can and tells you when one edit replaced another. Nothing is lost silently.

## Different fields: both edits stay

If you and a teammate change **different fields** of the same request, for example you edit the URL and they edit a header, Chita keeps both. You see a toast such as:

> Merged your changes with Lin's edit to "Get users".

If several requests were merged at once, the toast reads "Merged your changes on 3 requests." Viewers see this toast too.

## Same field: the later push wins

If you both change the **same field**, the edit that reaches the server later wins. The other value is not deleted. It stays in [change history](/guide/change-history/) and in the conflict banner.


A banner appears at the top of the workspace. It says one of two things:

- **"Your newer edit replaced Lin's change to …"**: your version is current and the teammate's earlier value is saved.
- **"1 of your edits was overwritten by Lin"**: a teammate's newer version replaced your edit.

## Review and restore

1. In the banner, choose **Review** ("Review and optionally restore overwritten edits"). The **Resolve conflicts** dialog opens.
2. Open an item to see the saved value.
3. Choose one of:
   - **Restore mine** (when yours was replaced) puts your version back and syncs it.
   - **Restore theirs** (when yours replaced theirs) puts the teammate's earlier value back and syncs it.
   - **Dismiss** keeps the current version and removes the entry.


Use **Dismiss this notice** on the banner to hide only the most recent entry. The others stay until you review them.

## Chain boards

Chain boards are merged as a whole. The later push wins for the entire board, and the other version appears in **Resolve conflicts** with **Restore**.

## Read-only workspaces

If you are a Viewer (or the workspace is read-only for another reason), edits you make cannot sync. The sync indicator shows **Discard local changes** with a count. Choosing it asks **Discard local changes?** and reloads the team's version. See [Teams](/guide/teams/) and the [FAQ](/guide/faq/).

## Good to know

- Conflict handling applies to any synced workspace, personal or team.
- Merging is per field, not per character. Two edits inside the same body or script still count as the same field.
