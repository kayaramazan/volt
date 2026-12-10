---
title: History and response diff
description: Review what you sent, jump back to a request and compare two responses.
order: 70
section: Tools
---

The **History** tab in the sidebar records every request you send. It works offline on every plan.

> **Important** Request history never syncs and never leaves this machine, even in shared team workspaces. It is separate from the change history of team workspaces, which tracks edits to your requests.

## Browse your history

1. Click the **History** tab at the top of the sidebar.
2. The list shows your most recent sends with the method, URL and status of each. Hover an entry to see its full URL and exact time.
3. Type in **Filter history…** to search.
4. Click an entry to jump to its saved request. If that request has since been deleted, Chita recreates it from the recorded snapshot at the workspace root and tells you "Recreated request from history".

## Send a request again

History does not run requests by itself. Open the entry's request and press **Send (⌘↵)**. When a stored response body is no longer available, the Body tab shows a **Send again** button (tooltip "Send the request again") that sends the same request.

## Compare two responses

1. Click the diff icon on two history rows. The pane counts them, for example "2/2 selected for diff". Clicking a selected row again unselects it.
2. Click **Diff** (tooltip "Diff the two selected responses").
3. The **Response diff** dialog shows response A (left) and B (right), with a table of each **Path** that differs and its value in **A** and **B**.

If the two responses are the same, the dialog says so.

![History pane with two entries selected and the Response diff dialog open](history-1-dark.png)

> **Note** The diff compares JSON responses. It needs both bodies to be stored.

## Clear history

Click **Clear** (tooltip "Clear all history for this workspace") and confirm. This cannot be undone, and it only affects the current workspace.

## Stored bodies and limits

To keep the app small and fast, Chita does not keep every response body forever.

- A body larger than 1 MiB is not stored. Status, headers and timing are still kept, and the Body tab says "Body not stored (… exceeds the … limit)".
- Each workspace keeps up to 64 MiB of older bodies. Past that, the oldest bodies are dropped first. The history rows stay, with a message that the body is no longer available.
- If a stored body can't be read, the viewer says "Couldn't load the response body." and offers **Try again**.
- The list shows up to 50 entries at a time. Use the filter to narrow it down.

## Good to know

- Use [Collections](/guide/collections/) to keep requests you want to keep. History is a log, not storage.
