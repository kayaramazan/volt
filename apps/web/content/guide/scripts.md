---
title: Scripts
description: Run JavaScript before a request is sent or after the response arrives, using the Postman-style pm API.
order: 100
section: Tools
---

Scripts let you set variables, change a request just before it goes out, and check the response. They run on your machine for every plan and work offline.

## Add a script

1. Open a request and click the **Scripts** tab.
2. Write code in **Pre-request** (runs before the request is sent) or **Post-response** (runs after the response arrives).
3. Press **Send (⌘↵)**.

Click **Available API** at the top of the tab to see a short reference with an example.

![Post-response script that stores a token, with the script output visible](scripts-1-dark.png)

## The API

Scripts use the Postman `pm` API, so snippets from Postman's docs usually work as they are. `chita` (and the older `volt`) is an alias for `pm`.

| What | Examples |
|---|---|
| Tests | `pm.test(name, fn)`, `pm.test.skip(name, fn)` |
| Assertions | `pm.expect(value)` with Chai-style checks such as `.to.equal()`, `.to.eql()`, `.to.be.true`, `.to.have.property()`, `.to.include()` |
| Response (post-response) | `pm.response.code`, `.status`, `.headers.get(name)`, `.text()`, `.json()`, `.responseTime`, `.to.have.status(200)`, `.to.be.ok` |
| Request | `pm.request.url`, `.method`, `.headers`, `.body` (you can change these in a pre-request script) |
| Environment | `pm.environment.get`, `set`, `unset`, `has`, `toObject` |
| Globals | `pm.globals.get`, `set`, `unset`, `has`, `toObject` |
| Variables | `pm.variables.get`, `set` (this run only), `pm.variables.replaceIn(str)` |
| Collection variables | `pm.collectionVariables`, same shape as above (`set` lasts for this run only) |
| Side requests | `pm.sendRequest(urlOrOptions, callback)` |
| Info | `pm.info.eventName`, `.requestName`, `.requestId` |

Example for a post-response script:

```js
pm.test('status is 200', () => pm.response.to.have.status(200));

const data = pm.response.json();
pm.test('has a token', () => {
  pm.expect(data).to.have.property('token');
});
if (data?.token) {
  pm.globals.set('authToken', data.token);
}
```

Use `{{authToken}}` in later requests to send the token.

## See the output

- **Tests:** results of `pm.test` appear in the response's **Tests** tab, with a pass count such as 2/3.
- **Console:** output of `console.log(...)` and any script error appear in the Tests tab under **Console**, and in a strip above the response body.

## Where values are stored

- `pm.globals.set` stores the value on your device only. It never syncs, even in a team workspace.
- `pm.environment.set` changes the active environment, which is saved like any other edit and syncs with the environment in a synced workspace.
- `pm.variables.set` lasts for this run only.

> **Note** Do not store secrets with `pm.environment.set` in a team workspace. Use `pm.globals.set`, or a secret variable. See [Environments and variables](/guide/variables/).

## Good to know

- Postman collections you import keep their scripts and run them, except collection-level scripts, which are skipped. See [Import and export](/guide/import/).
- Scripts also run when a request is part of a [chain](/guide/chains/) and when an agent sends it over MCP.
- The [command line](/guide/cli/) runs scripts too. There, values a script sets last for that command only and are not saved.
- In a folder run with a data file, `pm.iterationData.get('column')` reads the current row, and `pm.info.iteration` is the zero-based iteration. See [Run a folder](/guide/collections/#run-a-folder).
