---
title: Command line
description: Send your saved requests from a terminal or CI with the chita command.
order: 110
section: Tools
---

The `chita` command sends the requests you have saved in the app. It reads the same local database as the desktop app, so it uses the same collections, environments and variables. It works offline and on every plan.

## Install

The CLI is a separate command from the app. Installation instructions are on the [download page](/download/).

## List what you have

```sh
chita list workspaces
chita list collections --workspace Personal
chita list requests --workspace Personal
chita list environments --workspace Personal
```

Each line starts with an id. If you only have one workspace, you can leave out `--workspace`. Add `--json` for machine-readable output.

## Send a request

Send by path, as `workspace/folder/request`:

```sh
chita send Personal/auth/login
```

You can also give just the end of the path. Matching is not case-sensitive:

```sh
chita send auth/login
chita send login
```

If more than one request matches, the command lists them and stops. Add more of the path, or use the id from `chita list requests`:

```sh
chita send --id 7f3c0c2e-...
```

The status, time and size go to stderr, and the response body goes to stdout, so you can pipe it:

```sh
chita send auth/login --body-only | jq .token
```

## Flags

| Flag | What it does |
|---|---|
| `-w`, `--workspace <name>` | Choose the workspace |
| `-e`, `--env <name>` | Use this environment instead of the active one |
| `--json` | Print one JSON object with status, headers and body |
| `--body-only` (or `--body`) | Print only the response body |
| `-v`, `--verbose` | Include response headers (and the resolved request with `--json`) |
| `--no-var-warnings` | Hide warnings about unresolved `{{variables}}` |
| `-h`, `--help` | Show help |

`chita where` prints the path of the database it reads.

## Exit codes

| Code | Meaning |
|---|---|
| 0 | The response was 2xx |
| 1 | A non-2xx response, or a network error |
| 2 | A usage or setup error, such as an unknown request, a bad flag or no database |

Use them in CI:

```sh
chita send "Personal/health/ping" --env Staging --no-var-warnings --body-only > /dev/null \
  || { echo "health check failed"; exit 1; }
```

## Which database it reads

By default the CLI looks for `volt.db` in the app's data folder (for example `~/Library/Application Support/@volt/desktop` on macOS). You can point it elsewhere:

- `VOLT_DB` is the full path to a `volt.db` file.
- `VOLT_USER_DATA` is the folder that contains `volt.db`.

Exit code 2 with a message about the database means the CLI could not find it. Run `chita where` to see where it looked.

## Limits

- The CLI reads your local database, including your local values for secret variables. Treat a CI machine accordingly, because it needs a copy of that database.
- It does not run Pre-request or Post-response scripts. It sends the raw request and warns you.
- It sends no body for form-data and binary bodies, and it warns you. Raw, URL-encoded and GraphQL bodies work.
- Auth types Bearer token, Basic auth and API key are supported. An API key meant for the query string is sent as a header instead. OAuth 2.0 is not supported, so the request goes out unauthenticated, with a warning.
- It does not sync anything. Run the desktop app to sync a workspace.
