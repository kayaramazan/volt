---
title: Request chains
description: Run requests in order on a board and pass values from one response to the next request.
order: 80
section: Tools
---

A chain is a board where you connect requests in order. Chita runs them one after another and can copy a value from one response, such as a token, into the requests that follow. Chains work offline on every plan.

## Open a chain

Open the **Chains** tab in the left sidebar (next to **Collections** and **History**). Click a chain to open it. A chain opens as a tab in the same tab strip as your requests, with a chain icon and its name, so your open requests stay where they are. Click the × on its tab to close it. You can also choose **Open chain: …** in the command palette (⌘K).

To start a new board, click **New** at the top of the **Chains** tab, or choose **New request chain** in the command palette. A workspace with no chains shows **New chain** instead.

## Build a chain

1. Drag requests from the sidebar onto the board. Dropping a folder adds all of its requests as a sequence.
2. Connect a request's right handle to the next request's left handle. Each connection means "run this after that". Hover a connection and use **Remove connection** to delete it.
3. Click a request node to open the inspector on the right.
4. To pass a value on, open **Pass data to next requests** in the inspector. Click **Add rule**, enter a **JSON path** from the response such as `data.token`, and a **Variable name** such as `authToken`. Requests connected after this one can now use `{{authToken}}`.
5. Click **Run chain (⌘↵)**.

![Chain board with three connected requests and the inspector open](chains-1-dark.png)

## Read a run

Each node shows how far it got and, if it failed, where ("Failed at …"). In the inspector, **Last run** shows each stage, the **Console** output of scripts, and the **Response**. The board's toolbar has:

- **Stop on failure.** When on, the whole run stops at the first failure. When off, only requests connected after the failed one are skipped.
- **4xx/5xx = fail.** Treat HTTP error statuses as failures.
- Arrange left to right (tooltip) tidies the layout.
- **Clear** (tooltip "Clear run results") resets the nodes. While a run is going, **Stop** replaces **Run chain**.

## Change a request for one chain only

In the inspector's **Request** section you can edit headers, query params or the body for this node. The node is then marked "Customized for this chain" and the saved request stays untouched. Use **Reset** to drop your version, or **Save to request** to write it back to the saved request, which changes it everywhere.

> **Warning** Headers you customise in a chain sync with the board in team workspaces. A token typed there is visible to your teammates. Reference a secret variable such as `{{token}}` instead.

## Several boards

The **Chains** tab lists every board in the workspace. Use **Search chains…** to filter by name or group. Each row shows the number of requests and a spinner while the chain is running.

Double-click a name, or open the **…** menu on a row, to rename it. The same menu has **Duplicate**, **Move to group** and **Delete**. You can open several chains at once as tabs.

### Groups

Groups keep a long list tidy. In the row menu choose **Move to group**, then pick a group, **New group…** or **Remove from group**. You can also drag a chain onto a group name, or onto the area below the groups to take it out of its group. Click a group name to collapse it. The group menu has **Rename group**, which renames it for all its chains, and **Ungroup**, which removes the group and keeps the chains. Groups are one level deep, and chains outside any group are listed under **No group**.

## Chains in team workspaces

- Boards and their layout sync. Pan and zoom do not.
- A board is saved as a whole. If a teammate saves it at the same time as you, the later save wins. A strip tells you "Updated by a teammate. Your changes are in Conflicts." with **Open Conflicts**, where you can restore your version. See [When two edits collide](/guide/conflicts/).
- Viewers see the board read-only. They can't change it, but they can run it.
- Values extracted by a chain are saved as globals on your device only. See [Environments and variables](/guide/variables/).

## Limits

- Boards per workspace: the Free plan includes 10, Pro and Business include 200. See [pricing](/pricing/).
- Each board is limited to 300 nodes and 512 KB.
