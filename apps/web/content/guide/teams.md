---
title: Teams
description: Create a team, invite people, set roles, and share workspaces.
order: 200
section: Teams
plan: Business
---

A team shares workspaces between people. Teams belong to a company and need the Business plan. A [company](/guide/company-and-billing/) is managed on the web; day-to-day team work happens in the desktop app.

## Create a team

![Teams window with a member list and a pending invite](teams-1-dark.png)

The Teams window has two panes. The left list shows each of your teams with your role, then **Join a team** and **Create a team**. The right pane shows the selected team in three tabs: **Members**, **Audit log** and **Settings**. Chita remembers the team you last picked until you quit.

1. Sign in, then open **Teams**.
2. In the left list choose **Create a team**, enter a name such as "Acme Backend" and choose **Create**.

If you do not have a company yet, creating a team also creates a company with that name. You become its owner and a 7-day Business trial starts, with no card needed. When the trial ends without a purchase, the company continues on the Free plan with one team of up to 5 people. Only company owners and admins can create teams.

## Invite people

1. Select your team and stay on the **Members** tab. Enter an email in **Invite by email**.
2. Pick **Editor** or **Viewer** and choose **Invite**.
3. Chita emails the invite. If email is not set up on the server, or sending fails, choose **Copy invite link** and send it yourself. The invite also shows an **Invite code**.
4. The invited person opens the link, or chooses **Join a team** in the left list, pastes the code under **Paste invite code** and chooses **Join**.

Good to know:

- Only the invited email address can use the code.
- You need a verified email to send invites, and so does the person who accepts.
- A pending invite holds a seat until it is accepted or canceled. Use **Cancel invite for …** under **Pending invites** on the **Members** tab.
- If you are out of seats, the dialog says "No free seats." Owners can add seats on the web.
- A person belongs to one company at a time. If they are already in another, they must leave it first.

## Roles

| Role | Can do |
|---|---|
| **Viewer** | Read everything. Cannot edit requests or folders. Can [comment](/guide/comments-and-notifications/) and [fork](/guide/sharing/). |
| **Editor** | Everything a Viewer can, plus create and edit requests, folders and environments. |
| **Owner** | Everything an Editor can, plus manage members, publish docs, set [folder access](/guide/folder-permissions/), transfer ownership and delete the team. |

Owners change a member's role from the role menu next to their name, or choose the remove button, then confirm **Remove**. The removed person loses access to the team's workspaces.

### What a Viewer sees

![A request in a view-only workspace with the viewer hint](teams-2-dark.png)

Viewers can open and send requests, but changes are not saved. Chita shows "View-only workspace. Ask a team editor to make changes." and a **Viewer** badge.

## Share a workspace with the team

Move a personal workspace into a team from **Settings** → **Workspace** → **Move to team…**, or create a new workspace and pick the team in **New workspace**. See [Sign in and sync](/guide/account-and-sync/).

## Leave, transfer, delete

The **Leave team** button and the **Danger zone** are on the team's **Settings** tab. The **Danger zone** (owners only) holds **Transfer ownership** and **Delete team**.

- **Leave team:** you lose access to its workspaces and can rejoin only with a new invite. A sole owner must transfer ownership first.
- **Transfer ownership:** choose **Transfer ownership**, pick the **New owner** and confirm. "You will become an editor. This can't be undone by you."
- **Delete team:** choose **Delete team** and **Type the team name to confirm**. Its workspaces disappear for every member on their next sync, and the server keeps them for 30 days before removing them for good. A member with edits that had not synced keeps a local-only "(offline copy)".

## Team activity

Open the **Audit log** tab of a team to see who did what in the team (invites, role changes, removals). The company-wide audit log is on the web; see [Company, plans and billing](/guide/company-and-billing/).

## Limits by plan

| | Free | Business |
|---|---|---|
| Shared team workspaces | Included | Included |
| Teams per company | 1 | 10 |
| People | Up to 5 | As many seats as you buy |
| Synced team workspaces | 3 | 100 |
| Comments, folder access, fork and merge | Not included | Included |

Pro is a plan for one person and does not change these team limits.

Teams created before companies existed keep their earlier limits (5 members and 3 workspaces on the free legacy plan). Those teams do not include comments, folder access, fork and merge.

## What happens if

- **Your Business plan ends:** you keep 14 days of grace with paid limits. After that, workspaces over the Free limits become read-only. Nothing is deleted. See [Company, plans and billing](/guide/company-and-billing/).
- **You are removed from a team:** you lose access on your next sync. See [Sign in and sync](/guide/account-and-sync/) for what happens to your local copy.
- **A member deletes their account:** their comments stay and show as "Deleted user".
