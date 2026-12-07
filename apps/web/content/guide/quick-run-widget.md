---
title: Quick Run widget
description: Pin saved requests to a macOS desktop widget and send them with one click.
order: 120
section: Tools
---

On macOS, Chita can show your favourite requests in a desktop widget. Click a button in the widget to send the request without opening the app. It is free on every plan and works offline.

> **Note** The widget is macOS only, and it needs the installed Chita app. **Add to Widget** appears in a request's menu only in the installed macOS app.

## Pin a request

1. In the sidebar, open a request's **More actions** menu.
2. Choose **Add to Widget**.
3. A small lightning-bolt icon (**In desktop widget**) now marks the request in the tree. To unpin it, choose **Remove from Widget**.

The widget holds up to 8 requests. If it is full, Chita tells you to remove one first.

## Add the widget to your desktop

1. On macOS, right-click the desktop and choose **Edit Widgets**.
2. Find **Chita** in the list and add the widget.


## Run a request from the widget

Click the run button next to a request in the widget. Chita sends the saved request the way the Send button would, so your active environment, auth and scripts apply, and the result is recorded in [History](/guide/history/). The widget then shows the last status and how long it took.

The widget shows each request's name, method and collection. It never shows URLs, headers, bodies or secrets. If you pinned requests from a single workspace, it also shows the name of the active environment.

## Good to know

- Your pinned list is personal to this computer. It does not sync to your other devices or to your team.
- If Chita is not running, clicking a request in the widget opens the app and runs it there.
- A pinned request that was deleted is hidden from the widget. It comes back if you restore the request.
