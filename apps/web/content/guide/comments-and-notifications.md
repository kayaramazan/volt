---
title: Comments and notifications
description: Discuss requests and folders, mention teammates and follow notifications.
order: 300
section: Collaboration
plan: Business
---

Comments, mentions, notifications and presence work in team workspaces on the Business plan. A Business trial and the grace period after it count as Business.

## Write a comment

![Comments dialog with a mention suggestion open](comments-and-notifications-1-dark.png)

1. Select a request, then choose **Comments** at the right end of the request's name row, above the URL bar. For a folder, use **Comments** in its menu.
2. Type in **Write a comment**. Press Cmd+Enter (Ctrl+Enter on Windows and Linux) to send.
3. Type `@` to mention a teammate and pick them from **Members to mention**.

A request must have synced before you can comment on it ("Sync this request to comment"). Comments need a connection.

You can edit your own comments. The author or a team owner can delete one (**Delete this comment?**). Viewers can read and write comments but cannot edit requests.

### Secret guard

If your comment contains one of your own secret values, Chita stops it before posting, because everyone in the workspace can read comments. Choose **Replace with {{key}}** to swap the value for its variable name, or **Send anyway**.

## Notifications

![Notifications dialog with new items](comments-and-notifications-2-dark.png)

The bell in the top bar opens **Notifications**. Unread items are marked **New**. Choose **Mark as read** on one item, or **Mark all as read**.

- Notifications are in the app only. Chita sends no email and no system notifications.
- You are notified when someone mentions you, or comments on an item you commented on earlier.
- Chita keeps your newest 500 notifications, for up to 90 days.
- Marking as read needs a connection.

## Presence


Small avatars next to the Comments button, at the right end of the name row, show who else has this request open. Presence is live and not stored. It disappears when a window is hidden.

## What happens if

- **You downgrade:** comments stay readable, but no new ones can be written. The Comments button shows a lock, and the tooltip says "Comments are available on the Business plan."
- **A commenter deletes their account:** their comments stay and show "Deleted user".
- **You are offline:** you can read what was loaded, but cannot send or mark as read.
- **A comment limit or rate limit is reached:** Chita says "This item has reached its comment limit." or "You're commenting too fast. Try again in a minute."

Comments do not show a count in the sidebar.
