---
title: Folder permissions
description: Limit who can edit a folder in a team workspace.
order: 210
section: Teams
plan: Business
---

By default every Editor in a team workspace can edit every folder. Folder access lets a workspace owner restrict editing of one folder to a chosen list of members.

{plan: Business} Folder access is part of the Business plan.

## Restrict a folder

![The Access tab of a folder with a member list](folder-permissions-1-dark.png)

1. Right-click the folder (or open its **More actions** menu) and choose **Folder access**. This opens the **Access** tab of the folder's settings.
2. Next to **Who can edit**, choose **Only these members can edit**.
3. For each member pick **Can edit** or **Can view**. With many members, use **Search members**.
4. Choose **Save**. Chita confirms with "Folder access saved."

To go back, choose **Reset to open access** and confirm **Remove**.

## What people see

- Everyone in the workspace can still **view** the folder and send its requests. There are no hidden folders.
- Members who are not on the list see the folder as read-only: "You can view this folder but not edit it."
- Workspace owners can always edit.
- Subfolders inherit the rule. If a parent folder is also restricted, a member must be allowed in every restricted folder above.

## Who can change it

Only workspace owners, and only while online. Others see "Only workspace owners can change folder access." If you are offline, Chita says "You're offline. Reconnect to change access."

A list can hold up to 100 members.

## What happens if

- **Your plan drops below Business:** the setting stays on record, but the access tab shows "Folder access is available on the Business plan." Ask your company admin to upgrade.
- **A listed member is removed from the team:** they lose access to the whole workspace.
- **You are a Viewer:** you cannot edit anything regardless of folder access. See [Teams](/guide/teams/).
