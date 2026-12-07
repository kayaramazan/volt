---
title: MCP and plugins
description: Let AI agents work with your collections over MCP, and extend Chita with plugins.
order: 130
section: Tools
---

Chita has two ways to go beyond the built-in features. The MCP server lets AI agents use your collections, and plugins add transformers for response bodies. Both are free on every plan and run on your machine.

## Let an AI agent use Chita (MCP)

Chita runs a local server that speaks the Model Context Protocol while the app is open. Agents work on the same data as your window. Their changes appear right away and sync like your own edits.

### Connect an agent

1. Open **MCP server**. Open **Tools** in the top bar and choose **MCP**, choose **MCP server…** in the command palette (⌘K), or use the **MCP server** button in Settings.
2. The top of the dialog shows "Listening on" and the URL. The default is `http://127.0.0.1:7465/mcp`.
3. On the **Connect** tab, copy the snippet for your agent. Each snippet already contains your token:
   - **Claude Code:** a `claude mcp add --transport http chita <url> --header "Authorization: Bearer <token>"` command.
   - **Cursor, VS Code and other clients with HTTP support:** an `mcp.json` entry with an `Authorization` header.
   - **Clients that only support stdio** (for example Claude Desktop): an entry that uses `mcp-remote` and passes the header through the `VOLT_MCP_AUTH` environment variable.

![MCP server dialog on the Connect tab with the URL and client snippets](mcp-and-plugins-1-dark.png)

### What agents can do

- Browse the collection tree and search requests by name or URL.
- Create, edit, move and delete collections, folders and requests.
- Import Postman, Insomnia, OpenAPI, cURL and HAR, and export Postman, Insomnia, OpenAPI and Markdown.
- Manage environments and switch the active one.
- Send saved requests like the Send button (environment, auth and scripts) and read the response.

The **Tools** tab lists every tool and its parameters.

### Watch what agents do

The **Activity** tab shows each connected agent and a log of its calls, with arguments, results and errors. Click an agent to filter the log to it. **Clear** empties the log. The log is kept in memory only, holds the last 300 calls, and is gone when you quit Chita.

### Security

- The server listens on `127.0.0.1` only and refuses requests from web pages.
- Every request must carry your token, so other programs on your computer can't connect. The **Token** row on the **Connect** tab shows it (shortened) with a copy icon.
- The snippets contain the token. Treat them like a password. If one leaks, click **New token** and add your agents again with the new snippet; agents still using the old token get an error until then.
- An agent you connect can do anything the tools allow, including deleting requests. Only connect agents you trust.
- Change the port with the `VOLT_MCP_PORT` environment variable before you start Chita. If the port is in use, the dialog tells you.

## Plugins

A plugin is a small JavaScript file that adds a **Transform…** option to the response viewer, for example to decode a base64 body.

1. Open **Tools** in the top bar and choose **Plugins**, or choose **Plugins…** in the command palette (⌘K).
2. Click **Open folder** to open the plugins folder in your file manager. Chita creates it with a README and an `example.js` plugin.
3. Put a `.js` file in the folder. The file name is the plugin id. Names that start with an underscore are ignored.
4. Click **Reload** (tooltip "Re-read every .js file in the plugins folder") to load your changes.

A minimal plugin:

```js
chita.plugin({ name: 'My plugin', version: '1.0.0' });

chita.transformer.register({
  id: 'decode-base64',
  name: 'Decode base64',
  matchContentType: 'application/octet-stream',
  transform(body) {
    return { body: Buffer.from(body, 'base64').toString('utf-8'), contentType: 'text/plain' };
  },
});
```

To use it, send a request whose response content type matches. In the response's **Body** tab, pick your transformer in the **Transform…** dropdown. A note above the body says "Transformed by" and the plugin name.

### Limits

- Plugins run in a sandbox with no `require` or `import`, no file system, network or process access.
- `transform` must return synchronously.
- Plugins can add response transformers only. They cannot add UI panels or custom auth types.
