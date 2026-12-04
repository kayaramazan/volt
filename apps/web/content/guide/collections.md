---
title: Collections and folders
description: Organise requests in collections and folders, share auth and headers, and write documentation.
order: 50
section: Collections and variables
---

Collections hold your requests. A collection can contain sub-folders, and every folder works like a small collection of its own. This page applies to every plan and works offline.

## Create and organise

- **New collection:** click the folder-plus icon at the top of the sidebar (tooltip **New collection**). Enter a Name and create it.
- **New request:** click **New request (⌘N)**. To create one inside a folder, open that folder's **More actions** menu (the three dots that appear when you hover) and choose **New request**.
- **New sub-folder:** choose **New sub-folder** from a folder's **More actions** menu.
- **Rename**, **Duplicate** and **Delete** are in the same menu. Requests have them too.
- **Reorder and move:** drag requests and folders in the tree. Drop onto a row to place the item before or after it.

![Collection tree with the More actions menu open on a folder](collections-1-dark.png)

## Find things

- **Search requests…** at the top of the tree filters it as you type.
- ⌘P (Ctrl+P) searches requests across all workspaces.
- ⌘K (Ctrl+K) opens the command palette, where **Search requests…** and every other command is listed.

## Share auth and headers across a folder

Open a folder's **More actions** menu and choose **Auth & headers…**. The dialog has two tabs, **Auth** and **Headers**. In team workspaces it also has an **Access** tab, described in [Folder permissions](/guide/folder-permissions/).

- **Auth:** pick a type, as in a request's Auth tab (see [HTTP requests and responses](/guide/requests/)).
- **Headers:** headers added here go out with every request below the folder.

How inheritance works:

1. A request whose auth is **Inherit from parent** uses the nearest folder above it that has auth set. Sub-folders inherit the same way.
2. Folder headers are collected from every folder above the request.
3. A header on a request, or on a closer folder, with the same name (not case-sensitive) overrides the inherited one.

A request shows its inherited headers in an **Inherited headers** list in its Headers tab. A small hollow dot on the **Auth** tab means the auth comes from a parent folder, and hovering it names the folder.

![Auth and headers dialog for a folder](collections-2-dark.png)

## Document your API

Choose **Documentation** from a request's or folder's menu to write notes in Markdown. Request notes and collection notes are separate. Publishing a collection's documentation as a public web page is covered in [Sharing](/guide/sharing/).

## Other menu actions

- **Export…** saves a collection as a Postman, Insomnia or OpenAPI file, or as Markdown. See [Import and export](/guide/import/).
- **Mocks…** is described in [Mock server](/guide/mock-server/).
- **Add to Widget** pins a request to the macOS widget. See [Quick Run widget](/guide/quick-run-widget/).

## Good to know

- Everything stays on your machine until you sign in and sync a workspace.
- Plan limits on requests per workspace apply only to synced workspaces. See [pricing](/pricing/) for current limits.
- In a workspace where you only have a Viewer role, the tree is read-only, and only read-only actions such as **Export…** remain.
