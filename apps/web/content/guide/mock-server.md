---
title: Mock server
description: Serve fake responses from your machine so you can build against an API that is not ready.
order: 90
section: Tools
---

The mock server answers HTTP requests on your own computer with the responses you define. Point your app or a test at it while the real API is still being built. It works offline on every plan.

## Add mocks to a collection

1. Open a collection's **More actions** menu in the sidebar and choose **Mocks…**. The collection's mocks open in their own **Mocks · <collection name>** tab, next to your request tabs. Changes save automatically.
2. Click **New mock** and fill in the form on the right:
   - **Name**
   - **Method**, or `* (any)`
   - **Path pattern**, such as `/users/:id`
   - **Status**, such as 200
   - **Content-Type**, for example `application/json`
   - **Delay (ms)**, up to 60,000, to simulate a slow API
   - **Response headers**
   - **Response body**
3. Use the enable control on each mock in the list to turn it on or off (its tooltip reads **Enabled** or **Disabled**).

Path patterns understand `:name` (one path segment) and `*` (anything). When several mocks match, the most specific one wins, so `/users/me` beats `/users/:id`, which beats `/users/*`. A mock for an exact method beats a `*` one.

![Collection mocks tab with a list of mocks, the editor and a running server](mock-server-1-dark.png)

## Start and stop the server

- In the **Mocks** tab, click **Start server** when it says "Mock server is stopped."
- Or click the **Mocks** indicator in the top bar. It reads **Mocks off** when stopped and **Mocks :3001** when running. The **Mock server** dialog lets you set the **Port** and click **Start** or **Stop**. The default port is 3001, and you must stop the server before you change the port.

When it runs, the tab shows "Running on 127.0.0.1:3001" and the number of active mocks. Send a request from Chita, a browser or any tool to `http://127.0.0.1:3001/users/42`.

Behaviour to know:

- The server listens on `127.0.0.1` only, so other computers can't reach it.
- It serves the enabled mocks of the **active workspace only**. If you switch workspace, the routes switch with it.
- You can toggle or edit mocks without restarting the server.
- A request that matches no mock gets a `404` with a small JSON body that says "No matching mock".
- Browsers can call it: Chita answers CORS preflight requests for you, unless you define an `OPTIONS` mock.

## Mocks in team workspaces

Mock definitions sync with the collection, so your team shares the same routes. Whether the server is running, and its port, stay on each device. Everyone starts their own server.

## Limits

- Mocks per collection: the Free plan includes 20, Pro and Business include 100. See [pricing](/pricing/).
- Each response body is limited to 128 KB.
