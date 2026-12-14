---
title: Sign in and sync
description: Create an account, verify your email, and sync workspaces across your devices.
order: 100
section: Sync and account
---

Chita works fully without an account. Sign in only when you want to sync your workspaces to another device or join a team.

> **Note** Plans and limits are listed on the [pricing page](/pricing/). This page quotes the limits that apply today.

## Create an account

1. Open Chita. On the sign-in screen choose **Create account** (or **Continue offline** to skip it).
2. Enter **Your name**, your email and a password of **At least 8 characters**.
3. Choose **Create account**.

Chita then shows the banner "Verify your email address to join teams and send invites." Open the link in the email we send you. Use **Resend email** if it did not arrive. You need a verified email to send and accept team invites.

If you chose **Continue offline**, the top bar shows **Sign in to sync** instead. Choose it (or **Sign in** under **Settings → Account**) to open the sign-in screen again; **Continue offline** there takes you back.

## Reset your password

1. On the sign-in screen choose **Forgot password?**.
2. Enter your account email and choose **Send reset link**.
3. Open the link in the email (it expires in 1 hour), choose a new password and select **Set password**.
4. Sign in with the new password.

## Which workspaces sync

![Settings window showing the signed-in account and plan](account-and-sync-1-dark.png)

- A workspace you create **while signed in** is synced to your account. A workspace you create while signed out stays on this computer, and the workspace list marks it **· This computer** once you sign in.
- To sync one of those, open it and choose **Sync this workspace** in the top bar (or in **Settings** → **Workspace**). Its collections, requests, environments, globals and chains are uploaded and appear on your other devices; it then counts toward your plan's synced workspaces.
- The sync covers collections, requests, environments, globals created under **Globals** in the Environments tab, chain boards and mock definitions.
- **Never synced:** request history, and the value of any variable marked secret. See [Privacy and security](/guide/privacy-and-security/).

### Limits by plan

| | Free | Pro | Business |
|---|---|---|---|
| Synced personal workspaces | 3 | 20 | 100 |
| Requests per synced workspace | 500 | 5,000 | 20,000 |

Limits apply to synced workspaces only. A local-only workspace has no cap. When you reach 90% of a limit, Chita shows a hint in the dialog where you create the item. Team workspaces follow your company plan; see [Company, plans and billing](/guide/company-and-billing/).

## Work offline


When Chita cannot reach the server, the top bar shows **Offline** (hover text: "Offline. Click to force sync."). Everything you do in the app still works. Edits are saved locally and sent when the connection returns. If a teammate changed the same item in the meantime, see [When two edits collide](/guide/conflicts/).

Features that need the server say so when you are offline, for example comments, restoring a version or publishing a page.

## Move a workspace to a team

1. Open **Settings** (**Cmd+,**) and select **Workspace** in the left list.
2. Choose **Move to team…**. The button appears for personal workspaces when you are signed in. It is disabled until you have joined or created a team.
3. Under **Team** pick **Choose a team**, then choose **Move**.

Everyone in the team will see the workspace and its requests. Secret values stay on your device. You cannot undo the move. See [Teams](/guide/teams/).

## Delete a workspace

In **Settings**, select **Workspace**, then choose **Delete workspace** in the **Danger zone** at the bottom and confirm. For a synced workspace this also deletes it on the server, and every member loses it on their next sync. A deleted workspace can be restored for 30 days (ask support); after that it is removed for good. A local-only workspace is removed from this computer only.

## What happens if

- **You sign out:** your synced workspaces stay on this computer, and syncing stops until you sign in again.
- **You lose access to a workspace** (a team removed you, or someone deleted it): Chita removes it from your device on the next sync. If it still held edits that had not synced, Chita keeps it as a local-only copy named "(offline copy)" so nothing is lost.
- **You cannot sign in:** use **Forgot password?**, or **Continue offline** to keep working locally.

## Next

- [When two edits collide](/guide/conflicts/)
- [Teams](/guide/teams/)
- [FAQ](/guide/faq/)
