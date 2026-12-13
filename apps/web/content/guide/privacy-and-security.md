---
title: Privacy and security
description: What stays on your computer, what syncs, and how Chita protects secrets.
order: 600
section: Privacy and security
---

Chita is local-first. Your requests are stored on your computer, and you decide whether anything syncs. The full policy is on the [privacy page](/privacy/); this page explains how it works in the app.

## What stays on your machine

- **Requests go straight from your computer to the API.** They do not pass through our servers, and we never see the URLs you call or the bodies and responses you send and receive.
- **Local storage** is a database file on your computer.
- **No telemetry.** The desktop app has no analytics, crash reporting or usage tracking, and no opt-in version of them.
- **Without an account** Chita does not connect to our servers. The installed app only checks GitHub for app updates.

## What syncs when you sign in

If you sign in and use a synced workspace, a copy of its definitions is stored on our servers:

- collections, folders and requests;
- environments, without secret values;
- globals created under **Globals** in the Environments tab;
- chain boards and mock definitions.

We also keep [change history](/guide/change-history/) for synced workspaces, and [comments](/guide/comments-and-notifications/) and notifications for team workspaces. Presence (who has a request open) is live and not stored.

## What never syncs

- **Request history**, the list of requests you sent and their responses.
- **Secret values.** A variable marked secret keeps its value on your device only. Teammates see the variable name and enter their own value.
- **Globals set by scripts.** They stay on the device where the script ran.
- **Cookies and proxy settings.** Stored cookies stay on your device, and the proxy password is kept in your OS keychain.
- Which requests you send, and when.

## Secrets in team workspaces

- Mark a variable as secret to keep its value out of sync, history, exports and published docs.
- Chita warns you when you type a credential into a place that will be shared with the team.
- Comments have a secret guard that stops you from posting your own secret value. See [Comments and notifications](/guide/comments-and-notifications/).
- Auth and header values are not secret variables. They sync and appear in change history, so use `{{variables}}` marked secret for tokens.
- Chain boards sync their header overrides, so do not paste tokens there.

## Sharing is explicit

- A [share link](/guide/sharing/) grants no access. It only points to an item people can already open.
- A published docs page is public to anyone with the address, until you unpublish it. Request bodies and examples are left out unless you turn them on.

## Devices and your account

Your account stores your email, name, a hashed password and a list of your devices (label, operating system, app version and last seen). Payments are handled by Polar, our merchant of record; Chita does not store card numbers.

A copy of your synced data is stored on our servers. Chita does not describe it as end-to-end encrypted: our servers can read synced definitions (never secret values or history). See the privacy page for how the data is held.

## Delete your data

- **A workspace:** **Settings** → **Delete workspace**. A synced workspace can be restored for 30 days and is then removed for good.
- **Your account:** the app does not have a delete-account button yet. Write to the contact address on the [privacy page](/privacy/). Deleting an account removes everything we hold for it. You may need to cancel a paid plan and hand over a company you own first.
- **Local data:** remove the app and its data folder from your computer.
