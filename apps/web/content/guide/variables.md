---
title: Environments and variables
description: Use environments, globals and secret variables, and learn which value wins.
order: 60
section: Collections and variables
---

Variables let you write a request once and run it against dev, staging and production. Write `{{name}}` in the URL, headers, body or auth, and Chita fills in the value when you send. This page applies to every plan and works offline.

## Create and switch environments

1. Click the environment selector in the top bar and choose **New environment…**. Chita opens an **Environments** tab next to your request tabs with an empty form. (In the tab, **New environment** also sits at the top of the list.)
2. Enter a name such as "Production", and add variables as rows of **Variable name** and **Value**.
3. Click **Create**. To change an environment later, choose **Manage environments…** in the same selector, pick it in the list and click **Save**. A dot on the tab means unsaved changes. Close the tab when you are done.
4. Pick the environment in the dropdown in the top bar. **No environment** turns environments off.

![Environments tab with a list of environments and one secret variable](variables-1-dark.png)

A row can be turned off with its checkbox, and Chita skips it when resolving. Chita warns about duplicate variable names in one environment.

Variables you use but have not defined stay empty in the sent request and are shown in red in the editor, so a typo is easy to spot.

## Which value wins

When the same name exists in more than one place, Chita uses the most specific one:

1. The **active environment**.
2. **Collection variables**. A closer folder wins over one further up the tree.
3. **Globals**.

Collection variables often come from imported collections (for example the `baseUrl` of an OpenAPI import). You can view and edit them yourself: open a folder's menu in the sidebar and choose **Variables…**. The dialog has the same table as an environment, with an enable checkbox, a name, a **secret** toggle and a value. Secret values stay on your device and are not synced. In a view-only workspace, or a folder you cannot edit, the table is read-only. To override a folder variable, define a variable with the same name in an environment. Hovering a `{{variable}}` in the editor shows its current value and the scope it comes from.

Chita also has built-in dynamic variables, such as `{{$guid}}`, `{{$timestamp}}`, `{{$isoTimestamp}}` and `{{$randomInt}}`. A variable you define with the same name takes precedence over a dynamic one.

## Globals

Globals are variables for the whole workspace. Click the environment selector in the top bar and choose **Globals…**, or choose **Globals…** in the command palette (⌘K). Both open the **Environments** tab with **Globals** selected.

- Variables you create under **Globals** in the Environments tab are shared with your team in a team workspace.
- Values that a script sets with `pm.globals.set(...)`, or that a chain extracts, are listed under **On this device only**. They stay on your machine and never sync. See [Scripts](/guide/scripts/) and [Request chains](/guide/chains/).
- A workspace can hold up to 500 shared globals.

## Secret variables

Use a secret for tokens and passwords.

1. In a variable row, click the secret toggle (tooltip **Mark as secret**). The value is masked.
2. Enter your value. Secret values are stored only on this device, and the editor reminds you: "Secret values are stored only on this device."
3. In a team workspace, each teammate sees the name of the secret. A teammate who has no value yet sees **Set your value** and fills in their own.

A secret that has no value on your device shows "1 secret needs your value." The first send that uses it holds back and asks, and you can then choose to send anyway.

If you turn a secret back into a normal variable, Chita warns "Value will now sync to the team."

> **Warning** In a team workspace, a credential that you type straight into an auth field, rather than referencing a variable, is saved with the request and syncs to everyone. Chita warns you when you do this. To keep it on your device, put the value in a secret variable and reference it as `{{accessToken}}`.

## Path variables

For a URL like `https://api.example.com/users/:id`, the **Params** tab shows a **Path variables** table with a row for `id`. Fill it in, or use a `{{variable}}`.

## Good to know

- Secret values and request history never leave your machine. See [History](/guide/history/).
- The command line reads the same variables, including your local secret values. See [Command line](/guide/cli/).
- When you generate a code snippet, secret values are replaced with a placeholder.
