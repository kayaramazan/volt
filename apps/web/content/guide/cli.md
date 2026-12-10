---
title: Command line
description: Send your saved requests and run whole folders with their tests from a terminal or CI.
order: 110
section: Tools
---

The `chita` command sends the requests you have saved in the app, one at a time or a whole folder with its tests. It reads the same local database as the desktop app, so it uses the same collections, environments and variables. It works offline and on every plan.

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

## Run a folder

`chita run` sends every request of a folder in sidebar order, runs the Pre-request and Post-response scripts, and reports each `pm.test` result. It is the same runner as **Run folder…** in the app, and there is no limit on how often you run it.

```sh
chita run Personal/Billing
chita run Billing/Auth --env Staging
chita run                       # the whole workspace
```

```
▶ Billing  [env: Staging]
  ✓ POST   Auth / Login  200  41ms  2/2 tests
  ✓ GET    Me  200  18ms  1/1 tests
  ✗ GET    Invoices  500  22ms  0/1 tests
      ✗ status is 200: expected response to have status code 200 but got 500

✗ 3 requests, 1 failed · 4 tests, 1 failed · 81ms
```

A request fails when it gets no response, a script throws, or a test fails. A 4xx or 5xx response alone does not fail it unless you add `--fail-on-status`.

Variables that a script sets (`pm.environment.set`, `pm.globals.set`) are visible to the requests that follow in the same run, and so are cookies a response sets. They are not saved: the CLI changes nothing in your database and records no history.

The flags of `send` above (`--env`, `--env-var`, `--timeout`, `--insecure`, `--proxy`, `--no-cookies`) work for `run` too.

| Flag | What it does |
|---|---|
| `-n`, `--iterations <count>` | Run the folder this many times |
| `-d`, `--data <file>` | CSV or JSON data file. Each row is one iteration, and its columns are available as `{{variables}}` and `pm.iterationData` |
| `--delay <ms>` | Wait between requests |
| `--bail` | Stop at the first failed request |
| `--fail-on-status` | Count 4xx and 5xx responses as failures |
| `--junit <file>` | Write a JUnit XML report |
| `--report <file>` | Write a JSON report |
| `--json` | Print the JSON report to stdout instead of text |
| `-v`, `--verbose` | Also list passed tests |

In CI, keep secrets out of the database copy and pass them in:

```sh
chita run "Personal/Smoke tests" --env Staging \
  --env-var apiKey="$API_KEY" --junit report.xml
```

## Flags

| Flag | What it does |
|---|---|
| `-w`, `--workspace <name>` | Choose the workspace |
| `-e`, `--env <name>` | Use this environment instead of the active one |
| `--json` | Print one JSON object with status, headers and body |
| `--body-only` (or `--body`) | Print only the response body |
| `-v`, `--verbose` | Include response headers (and the resolved request with `--json`) |
| `--timeout <ms>` | Per-request timeout. `0` means none |
| `-k`, `--insecure` | Do not verify TLS certificates |
| `--proxy <url>` | Send through this proxy. Without it the `HTTPS_PROXY`, `HTTP_PROXY` and `NO_PROXY` environment variables are used |
| `--no-cookies` | Do not keep cookies between requests |
| `--env-var <key=value>` | Set or override an environment variable. Repeat it for more |
| `-h`, `--help` | Show help |

`chita where` prints the path of the database it reads.

## Exit codes

| Code | Meaning |
|---|---|
| 0 | The response was 2xx and no test failed. For `run`: no request failed |
| 1 | A non-2xx response, a network error, a failed test, or a failed run |
| 2 | A usage or setup error, such as an unknown request, a bad flag or no database |

Use them in CI:

```sh
chita send "Personal/health/ping" --env Staging --body-only > /dev/null \
  || { echo "health check failed"; exit 1; }
```

## Which database it reads

By default the CLI looks for `volt.db` in the app's data folder (for example `~/Library/Application Support/@volt/desktop` on macOS). You can point it elsewhere:

- `VOLT_DB` is the full path to a `volt.db` file.
- `VOLT_USER_DATA` is the folder that contains `volt.db`.

Exit code 2 with a message about the database means the CLI could not find it. Run `chita where` to see where it looked.

## Limits

- The CLI reads your local database, including your local values for secret variables. Treat a CI machine accordingly, because it needs a copy of that database.
- OAuth 2.0 requests are not sent: the token is fetched by the desktop app. The request is reported as failed.
- gRPC and WebSocket requests are skipped by `run`.
- `pm.execution.setNextRequest` is not supported: a run always follows sidebar order.
- The CLI does not read the app's proxy setting or its cookie jar. Use `--proxy` or the environment variables.
- It does not sync anything. Run the desktop app to sync a workspace.
