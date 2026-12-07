---
title: GraphQL, gRPC and WebSocket
description: Send GraphQL queries, call gRPC methods from a .proto file and open WebSocket connections.
order: 40
section: Requests
---

Besides HTTP, Chita handles three other request types. Pick the type in the **New request** dialog (⌘N / Ctrl+N). All of them work on the Free plan and offline.

## GraphQL

1. Press ⌘N and choose Type **GraphQL**. Enter a Name and a URL.
2. In the **Body** tab, write your operation in **Query**, for example `query { viewer { id name } }`.
3. Put variables in **Variables (JSON)**, for example `{ "id": 1 }`.
4. Press **Send (⌘↵)**.

Chita sends a normal HTTP POST with a JSON body that carries the query and the variables. Headers, auth, environments and `{{variables}}` work the same as for HTTP requests. See [HTTP requests and responses](/guide/requests/).

> **Note** Chita does not fetch the schema or offer schema-based autocomplete. The query editor is a plain code editor.

## gRPC

Chita calls gRPC methods from a `.proto` file on your disk.

1. Press ⌘N and choose Type **gRPC**.
2. Enter the address in the URL field: `host:port` for a plaintext connection, or prefix `grpcs://` (or use port 443) for TLS. Example: `localhost:50051`.
3. Click **Choose .proto…** and pick your file. Chita reads the services from it. After you edit the file, use the reload button next to it to read the services again. The button's label changes to **Change proto…** once a file is chosen.
4. Choose a service and a method. Streaming methods are marked **(streaming)**.
5. In the **Message** tab, write the request message as JSON. Use the **Metadata** tab for headers.

For a normal (unary) method, click **Invoke (⌘↵)** and read the result in the **Response** tab.

### Streaming calls

For a streaming method the button reads **Connect** instead of Invoke.

1. Click **Connect** to open the call. A badge next to the button shows the state, for example "bidi · live", **Connecting**, **Closed** or **Error**.
2. Write a message and click **Send frame** to send it. Use **Half-close** to tell the server you are done sending.
3. Incoming and outgoing messages appear in the log in order, with arrows for direction.
4. Click **Disconnect** to end the call, or **Reconnect** to start again.


> **Note** Server reflection is not supported. You always need the `.proto` file.

## WebSocket

WebSocket connections open in a scratchpad.

1. Press ⌘N, choose Type **WebSocket** and click **Open scratchpad**. You can also choose **WebSocket scratchpad…** in the command palette (⌘K).
2. Enter a URL such as `wss://example.com/socket` and click **Connect**.
3. To send headers or subprotocols with the handshake, expand **Headers** and **Subprotocols** before connecting. Enter subprotocols comma-separated, for example `graphql-ws, json`. They apply on the next **Connect**.
4. Type a message (plain text or JSON) and click **Send**.
5. The message log shows each message with its time and a direction arrow: → for sent and ← for received. When the connection closes, Chita shows the close code and its meaning.
6. Click **Disconnect** to close.


## Limits

- WebSocket connections are not saved as requests. The scratchpad is for live use.
- The gRPC editor has no server reflection. Streaming and unary calls are supported.
- GraphQL has no schema introspection or autocomplete.
