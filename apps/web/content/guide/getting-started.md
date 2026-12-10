---
title: Getting started
description: Install Chita, send your first request and save it, with no account needed.
order: 10
section: Basics
---

Chita is a desktop API client. You can go from install to a first response in under a minute, and you never need an account. Everything is stored in a database on your machine.

> **Note** Everything on this page works offline and on the Free plan.

## Install Chita

Chita ships for macOS (dmg), Windows (exe) and Linux (AppImage or deb). Get the installer for your system from the [download page](/download/), open it and follow your system's usual install steps.

## First launch

On first launch you see **Welcome to Chita** with three cards:

- **Import** brings in a Postman, Insomnia, OpenAPI, HAR or cURL file. See [Import and export](/guide/import/).
- **Start fresh** creates a workspace called **My Workspace** with a sample request you can send right away.
- **Sign in** (**Sign in / Create account**) is only needed if you want to sync across devices or work with a team.


## Send your first request

1. Press ⌘N (Ctrl+N on Windows and Linux), or click **New request (⌘N)** at the top of the sidebar.
2. In the **New request** dialog pick the Type **HTTP**, a Method and a Name. Alternatively choose the WebSocket type, which opens a scratchpad instead (see [GraphQL, gRPC and WebSocket](/guide/graphql-grpc-websocket/)).
3. Enter a URL in the request bar.
4. Press **Send (⌘↵)** (Ctrl+Enter on Windows and Linux).
5. Read the response below the request. The **Body** tab shows the response body. **Headers**, **Cookies**, **Timing** and **Tests** are next to it.

![Main window after sending a GET request, with the JSON response in the Body tab](getting-started-2-dark.png)

## Save a request

Press **Save (⌘S)** (Ctrl+S). The indicator next to the request name changes from **Unsaved** to **Saved**. You can send an unsaved request at any time, so Save is only about keeping your edits.

## Find your way around

- **Command palette:** ⌘K (Ctrl+K) lists every command, for example **Import…**, **New request chain** and **Open settings**.
- **Search requests:** ⌘P (Ctrl+P) searches requests across all workspaces.
- **Workspaces:** the top bar shows your current workspace. Use **New workspace** to create another one.
- **Sidebar:** the **Collections** tab holds your folders and requests, and the **History** tab holds everything you have sent. See [Collections](/guide/collections/) and [History](/guide/history/).
- **Settings:** press ⌘, (Ctrl+,) or choose **Open settings** in the command palette. Under **Theme** pick **System**, **Dark** or **Light**.

## Next steps

- [Build and send HTTP requests](/guide/requests/)
- [Use environments and variables](/guide/variables/)
- [Import your existing collections](/guide/import/)
