---
title: FAQ and troubleshooting
description: Quick answers to common questions about accounts, sync, teams, plans and the app.
order: 900
section: Help
---

## Do I need an account?

No. Chita works fully without one. You only need an account to sync or to join a team. See [Sign in and sync](/guide/account-and-sync/).

## Where is my data?

On your computer. If you sign in and use a synced workspace, a copy of its definitions is also stored on our servers. Secrets and request history are never uploaded. See [Privacy and security](/guide/privacy-and-security/).

## Why is my workspace read-only?

There are three causes:

1. **You are a Viewer** in the team. You see "View-only workspace." Ask a team owner for the Editor role. See [Teams](/guide/teams/).
2. **The folder is restricted.** You see "You can view this folder but not edit it." Ask a workspace owner. See [Folder permissions](/guide/folder-permissions/).
3. **Your plan lapsed.** You see "This workspace is read-only because of your plan." Renew or reduce your synced workspaces. See [Company, plans and billing](/guide/company-and-billing/).

## My edit was overwritten

If a teammate edited the same field, the later edit wins and yours is saved. Choose **Review** in the banner, then **Restore mine**. See [When two edits collide](/guide/conflicts/).

## I cannot send an invite

- Verify your email first ("Verify your email address to join teams and send invites.").
- Check for free seats. A pending invite holds a seat. Add seats on the web.
- Only team owners can invite.
- The person you invite may already be in another company.

## The invite code is rejected

Only the invited email address can use a code. Sign in with that address, check that the invite was not canceled or replaced by a newer one, and ask for a new invite if it expired.

## What does the Offline badge mean?

Chita cannot reach the server. Everything local still works, and edits sync when you are back online. Comments, restoring versions, publishing and marking notifications as read need a connection. See [Sign in and sync](/guide/account-and-sync/).

## A response body is missing from history

Chita keeps a limited amount of response body per history entry and drops the oldest ones. You see "Couldn't load the response body." Send the request again to get a fresh response. See [Request history](/guide/history/).

## A large response is not formatted

Very large responses are shown as plain text at first so the app stays fast; Chita formats them on request and shows "Formatting…" while it works. See [Requests](/guide/requests/).

## The mock server returns nothing

Check that the server is started in **Mock server** settings, and that the request belongs to the **active workspace**. Only the active workspace's routes are served. See [Mock server](/guide/mock-server/).

## Chita will not open a second window or my dev build exits

Chita allows one running instance per data folder. Quit the installed app first, or start the dev build with a separate data folder.

## Comments, notifications or fork are missing

They need the Business plan and a team workspace. In a personal workspace, or on Free and Pro, the Comments button is locked or hidden. See [Comments and notifications](/guide/comments-and-notifications/) and [Share links, public docs, fork and merge](/guide/sharing/).

## My published docs page shows 404

The page goes offline when your plan drops below Pro. Upgrade, then open **Documentation** and publish again. See [Share links, public docs, fork and merge](/guide/sharing/).

## The CLI says it cannot find the database (exit code 2)

The CLI reads the same local database as the app. Open Chita once so the database exists, and make sure the CLI points at the same data folder. See [CLI](/guide/cli/).

## Does Chita send notifications by email?

No. Notifications appear in the app only.

## Can people join with single sign-on?

Not yet. Sign-in uses email and password.
