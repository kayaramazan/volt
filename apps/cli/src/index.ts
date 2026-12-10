#!/usr/bin/env node
// Chita CLI — send saved requests against the same volt.db the desktop uses.
//
// Examples:
//   chita list workspaces
//   chita list requests --workspace Personal
//   chita send Personal/auth/login
//   chita send --id 7f3c…
//   chita send 'auth/login' --env Staging --json
//   chita run Personal/Billing --env Staging --junit report.xml
//
// Exit codes:
//   0  success (2xx response; for `run`: no failed request or test)
//   1  HTTP error (non-2xx response, or send-time network failure); a failed run
//   2  usage / setup error (no DB, unknown request, bad arguments)

import fs from 'node:fs';

import {
  closeDb,
  findWorkspaceByName,
  getRequest,
  listCollections,
  listEnvironments,
  listGlobals,
  listRequests,
  listWorkspaces,
  VoltCliError,
  type ApiRequest,
  type Collection,
  type Workspace,
} from './db';
import { dbPath } from './paths';
import { createSender, formatStep, formatSummary, loadRequests, runFolder, type RunFlags } from './run';

interface Flags {
  workspace?: string;
  env?: string;
  json: boolean;
  bodyOnly: boolean;
  verbose: boolean;
  id?: string;
  help: boolean;
  noVarWarnings: boolean;
  run: RunFlags;
}

function parseArgs(argv: string[]): { command: string; positional: string[]; flags: Flags } {
  const flags: Flags = {
    json: false,
    bodyOnly: false,
    verbose: false,
    help: false,
    noVarWarnings: false,
    run: { bail: false, failOnStatus: false, insecure: false, noCookies: false, envVars: {}, json: false, verbose: false },
  };
  // A flag's value; a missing one is a usage error, not `undefined`.
  const value = (flag: string, v: string | undefined): string => {
    if (v === undefined || v.startsWith('--')) throw new VoltCliError(`${flag} needs a value.`);
    return v;
  };
  const number = (flag: string, v: string | undefined, min: number): number => {
    const n = Number(value(flag, v));
    if (!Number.isInteger(n) || n < min) throw new VoltCliError(`${flag} needs a whole number of at least ${min}.`);
    return n;
  };
  const positional: string[] = [];
  let command = argv[0] ?? '';
  if (!command || command.startsWith('-')) {
    // No command — treat as help.
    return { command: '', positional, flags: { ...flags, help: true } };
  }

  let i = 1;
  while (i < argv.length) {
    const a = argv[i]!;
    switch (a) {
      case '-w':
      case '--workspace':
        flags.workspace = argv[++i];
        break;
      case '-e':
      case '--env':
      case '--environment':
        flags.env = argv[++i];
        break;
      case '--id':
        flags.id = argv[++i];
        break;
      case '--json':
        flags.json = true;
        break;
      case '--body-only':
      case '--body':
        flags.bodyOnly = true;
        break;
      case '-v':
      case '--verbose':
        flags.verbose = true;
        break;
      case '--no-var-warnings':
        flags.noVarWarnings = true;
        break;
      case '-h':
      case '--help':
        flags.help = true;
        break;
      // ── run
      case '-n':
      case '--iterations':
        flags.run.iterations = number(a, argv[++i], 1);
        break;
      case '-d':
      case '--data':
        flags.run.dataFile = value(a, argv[++i]);
        break;
      case '--delay':
        flags.run.delayMs = number(a, argv[++i], 0);
        break;
      case '--timeout':
        flags.run.timeoutMs = number(a, argv[++i], 0);
        break;
      case '--bail':
        flags.run.bail = true;
        break;
      case '--fail-on-status':
        flags.run.failOnStatus = true;
        break;
      case '-k':
      case '--insecure':
        flags.run.insecure = true;
        break;
      case '--proxy':
        flags.run.proxy = value(a, argv[++i]);
        break;
      case '--no-cookies':
        flags.run.noCookies = true;
        break;
      case '--junit':
        flags.run.junitFile = value(a, argv[++i]);
        break;
      case '--report':
        flags.run.jsonFile = value(a, argv[++i]);
        break;
      case '--env-var': {
        const pair = value(a, argv[++i]);
        const eq = pair.indexOf('=');
        if (eq < 1) throw new VoltCliError('--env-var needs key=value.');
        flags.run.envVars[pair.slice(0, eq)] = pair.slice(eq + 1);
        break;
      }
      default:
        if (a.startsWith('-')) {
          throw new VoltCliError(`Unknown flag: ${a}`);
        }
        positional.push(a);
    }
    i++;
  }
  return { command, positional, flags };
}

const HELP = `Chita CLI

Usage:
  chita list <workspaces|collections|requests|environments> [--workspace <name>]
  chita send <path>                  Send a saved request. Path is "workspace/.../request"
                                    or just the trailing parts (matched fuzzily).
  chita send --id <uuid>             Send by request id.
  chita run [path]                   Run every request of a folder, in sidebar order, with
                                    its scripts and tests. Path is "workspace/folder/sub";
                                    without one the whole workspace runs.

Flags:
  -w, --workspace <name>            Override the workspace lookup.
  -e, --env <name>                  Use a specific environment (else the active one).
  --json                            Output a single JSON object instead of pretty text.
  --body-only                       Print just the response body to stdout.
  -v, --verbose                     Include the resolved request + timing info.
  --timeout <ms>                    Per-request timeout (0 = none).
  -k, --insecure                    Do not verify TLS certificates.
  --proxy <url>                     Send through this proxy. Without it HTTPS_PROXY,
                                    HTTP_PROXY and NO_PROXY are used.
  --no-cookies                      Do not keep cookies between requests.
  --env-var <key=value>             Set or override an environment variable (repeatable).
  -h, --help                        This help text.

Flags for run:
  -n, --iterations <count>          Run the folder this many times.
  -d, --data <file>                 CSV or JSON data file: one iteration per row; the
                                    columns are available as {{variables}}.
  --delay <ms>                      Wait between requests.
  --bail                            Stop at the first failed request.
  --fail-on-status                  Count 4xx and 5xx responses as failures.
  --junit <file>                    Write a JUnit XML report.
  --report <file>                   Write a JSON report.
  --json                            Print the JSON report to stdout instead of text.
  -v, --verbose                     Also list passed tests.

Environment:
  VOLT_DB        Override the path to volt.db.
  VOLT_USER_DATA Override the userData directory (parent of volt.db).

Exit codes:
  0  2xx success (run: nothing failed)   1  non-2xx response, network error or a
  failed run   2  usage / lookup error
`;

async function main(argv: string[]) {
  const { command, positional, flags } = parseArgs(argv);
  if (flags.help || !command) {
    process.stdout.write(HELP);
    return 0;
  }

  switch (command) {
    case 'list':
      return runList(positional, flags);
    case 'send':
      return runSend(positional, flags);
    case 'run':
      return runRun(positional, flags);
    case 'where':
      // Convenience: print the resolved volt.db path and exit.
      process.stdout.write(`${dbPath()}\n`);
      return 0;
    default:
      throw new VoltCliError(`Unknown command: ${command}. Try \`chita --help\`.`);
  }
}

// ─────────────────────────────────────────────────────────
// list
// ─────────────────────────────────────────────────────────

function runList(positional: string[], flags: Flags): number {
  const what = (positional[0] ?? 'workspaces').toLowerCase();
  if (what === 'workspaces' || what === 'ws') {
    const ws = listWorkspaces();
    if (flags.json) {
      process.stdout.write(JSON.stringify(ws, null, 2) + '\n');
      return 0;
    }
    for (const w of ws) {
      process.stdout.write(`${w.id}\t${w.name}\n`);
    }
    return 0;
  }

  const workspace = pickWorkspace(flags);
  if (what === 'collections' || what === 'cols') {
    const cols = listCollections(workspace.id);
    if (flags.json) {
      process.stdout.write(JSON.stringify(cols, null, 2) + '\n');
      return 0;
    }
    for (const c of cols) {
      const breadcrumb = collectionBreadcrumb(c, cols);
      process.stdout.write(`${c.id}\t${breadcrumb}\n`);
    }
    return 0;
  }
  if (what === 'requests' || what === 'reqs') {
    const reqs = listRequests(workspace.id);
    const cols = listCollections(workspace.id);
    if (flags.json) {
      process.stdout.write(JSON.stringify(reqs, null, 2) + '\n');
      return 0;
    }
    for (const r of reqs) {
      const col = r.collectionId ? cols.find((c) => c.id === r.collectionId) ?? null : null;
      const breadcrumb = col ? collectionBreadcrumb(col, cols) : '(no collection)';
      process.stdout.write(
        `${r.id}\t${r.method.padEnd(6)}\t${breadcrumb}/${r.name}\n`,
      );
    }
    return 0;
  }
  if (what === 'environments' || what === 'envs') {
    const envs = listEnvironments(workspace.id);
    if (flags.json) {
      process.stdout.write(JSON.stringify(envs, null, 2) + '\n');
      return 0;
    }
    for (const e of envs) {
      process.stdout.write(`${e.id}\t${e.name}${e.id === workspace.activeEnvironmentId ? '\t[active]' : ''}\n`);
    }
    return 0;
  }
  throw new VoltCliError(`Unknown list target: ${what}.`);
}

// ─────────────────────────────────────────────────────────
// send
// ─────────────────────────────────────────────────────────

async function runSend(positional: string[], flags: Flags): Promise<number> {
  let req: ApiRequest | null = null;

  if (flags.id) {
    req = getRequest(flags.id);
    if (!req) throw new VoltCliError(`No request with id ${flags.id}`);
  } else {
    const pathArg = positional[0];
    if (!pathArg) throw new VoltCliError('Missing request path. Try `chita send <workspace/.../name>`.');
    const found = findRequestByPath(pathArg, flags);
    req = found;
  }

  const workspaceObj = listWorkspaces().find((w) => w.id === req.workspaceId);
  if (!workspaceObj) throw new VoltCliError(`Workspace ${req.workspaceId} not found.`);

  const cols = listCollections(req.workspaceId);

  // Environment: flag overrides, otherwise active env on the workspace.
  const envs = listEnvironments(req.workspaceId);
  let env = null;
  if (flags.env) {
    env = envs.find((e) => e.name.toLowerCase() === flags.env!.toLowerCase()) ?? null;
    if (!env) throw new VoltCliError(`Environment "${flags.env}" not found in workspace "${workspaceObj.name}".`);
  } else if (workspaceObj.activeEnvironmentId) {
    env = envs.find((e) => e.id === workspaceObj.activeEnvironmentId) ?? null;
  }

  // Same path as `chita run` and the app: variables, inherited auth and
  // headers, path variables, scripts and tests.
  const saved = loadRequests(req.workspaceId).find((r) => r.id === req.id);
  if (!saved) throw new VoltCliError(`No request with id ${req.id}`);
  const send = createSender(
    {
      workspaceId: req.workspaceId,
      name: req.name,
      folderId: null,
      collections: cols,
      environment: env,
      globals: listGlobals(req.workspaceId),
    },
    flags.run,
  );
  const { step, output, logs } = await send(
    saved,
    { id: saved.id, name: saved.name, method: saved.method, path: [] },
    { iteration: 0, count: 1, data: undefined },
  );

  const quiet = flags.json || flags.bodyOnly;
  if (!quiet) process.stderr.write(`▶ ${step.method} ${step.url}${env ? `  [env: ${env.name}]` : ''}\n`);
  if (flags.verbose && !flags.json) for (const line of logs) process.stderr.write(`  ${line}\n`);

  let result: SendResult;
  if (!output) {
    result = { ok: false, errorCode: 'NOT_SENT', errorMessage: step.error ?? 'The request was not sent.', durationMs: 0 };
  } else if (!output.ok) {
    result = { ok: false, errorCode: output.errorCode, errorMessage: output.errorMessage, durationMs: output.timing?.totalMs ?? 0 };
  } else {
    const headers: Record<string, string> = {};
    for (const [k, v] of output.headers) headers[k.toLowerCase()] = k.toLowerCase() in headers ? `${headers[k.toLowerCase()]}, ${v}` : v;
    result = {
      ok: true,
      statusCode: output.statusCode,
      headers,
      // Bodies over 10 MB are spilled to a temp file by the engine.
      body: output.body ?? (output.bodyTempFile ? fs.readFileSync(output.bodyTempFile) : Buffer.alloc(0)),
      contentType: output.bodyContentType,
      durationMs: output.timing.totalMs,
    };
  }
  const code = emitResult(result, { method: step.method, url: step.url }, flags, step.tests);

  // A failed test or script fails the command even on a 2xx response.
  const failedTests = step.tests.filter((t) => !t.passed && !t.skipped);
  if (!flags.json) {
    for (const t of failedTests) process.stderr.write(`✗ ${t.name}${t.error ? `: ${t.error}` : ''}\n`);
    if (output && step.error && output.ok) process.stderr.write(`✗ ${step.error}\n`);
  }
  return failedTests.length > 0 || step.error ? Math.max(code, 1) : code;
}

// ─────────────────────────────────────────────────────────
// run
// ─────────────────────────────────────────────────────────

/** "Personal/Billing/Auth", "Billing/Auth" or "Auth" → the folder; no path → the whole workspace. */
function findRunTarget(rawPath: string | undefined, flags: Flags): { workspace: Workspace; folder: Collection | null; collections: Collection[] } {
  let segs = (rawPath ?? '').split('/').map((x) => x.trim()).filter(Boolean);
  let workspace: Workspace | null = flags.workspace ? findWorkspaceByName(flags.workspace) : null;
  if (!workspace && segs.length > 0) {
    const candidate = findWorkspaceByName(segs[0]!);
    if (candidate) {
      workspace = candidate;
      segs = segs.slice(1);
    }
  }
  if (!workspace) workspace = pickWorkspace(flags);
  const collections = listCollections(workspace.id);
  if (segs.length === 0) return { workspace, folder: null, collections };

  const want = segs.map((x) => x.toLowerCase());
  const matches = collections.filter((c) => {
    const parts = collectionBreadcrumb(c, collections).split('/').map((x) => x.toLowerCase());
    return parts.length >= want.length && want.every((w, i) => parts[parts.length - want.length + i] === w);
  });
  if (matches.length === 0) {
    throw new VoltCliError(`No folder "${segs.join('/')}" in workspace "${workspace.name}". Try \`chita list collections\`.`);
  }
  // A full path from the top wins over a deeper folder with the same ending.
  const exact = matches.filter((c) => collectionBreadcrumb(c, collections).split('/').length === want.length);
  const pick = exact.length === 1 ? exact : matches;
  if (pick.length > 1) {
    throw new VoltCliError(
      `"${segs.join('/')}" matches ${pick.length} folders:\n` +
        pick.map((c) => `  ${collectionBreadcrumb(c, collections)}`).join('\n') +
        '\nAdd more of the path.',
    );
  }
  return { workspace, folder: pick[0]!, collections };
}

async function runRun(positional: string[], flags: Flags): Promise<number> {
  const { workspace, folder, collections } = findRunTarget(positional[0], flags);
  const envs = listEnvironments(workspace.id);
  let env = null;
  if (flags.env) {
    env = envs.find((e) => e.name.toLowerCase() === flags.env!.toLowerCase()) ?? null;
    if (!env) throw new VoltCliError(`Environment "${flags.env}" not found in workspace "${workspace.name}".`);
  } else if (workspace.activeEnvironmentId) {
    env = envs.find((e) => e.id === workspace.activeEnvironmentId) ?? null;
  }
  const name = folder ? collectionBreadcrumb(folder, collections) : workspace.name;
  const run = { ...flags.run, json: flags.json, verbose: flags.verbose };
  const quiet = flags.json;
  if (!quiet) process.stderr.write(`▶ ${name}${env ? `  [env: ${env.name}]` : ''}\n`);

  let lastIteration = -1;
  const many = (run.iterations ?? 1) > 1 || !!run.dataFile;
  const { steps, summary } = await runFolder(
    {
      workspaceId: workspace.id,
      name,
      folderId: folder?.id ?? null,
      collections,
      environment: env,
      globals: listGlobals(workspace.id),
    },
    run,
    {
      step(step) {
        if (quiet) return;
        if (many && step.iteration !== lastIteration) {
          lastIteration = step.iteration;
          process.stdout.write(`Iteration ${step.iteration + 1}\n`);
        }
        process.stdout.write(formatStep(step, run) + '\n');
      },
    },
  );
  if (quiet) process.stdout.write(JSON.stringify({ name, summary, steps }, null, 2) + '\n');
  else process.stdout.write(`\n${summary.failedRequests === 0 ? '✓' : '✗'} ${formatSummary(summary)}\n`);
  return summary.failedRequests === 0 ? 0 : 1;
}

interface SendResultOk {
  ok: true;
  statusCode: number;
  headers: Record<string, string>;
  body: Buffer;
  contentType: string | null;
  durationMs: number;
}
interface SendResultErr {
  ok: false;
  errorCode: string;
  errorMessage: string;
  durationMs: number;
}
type SendResult = SendResultOk | SendResultErr;

function emitResult(
  result: SendResult,
  resolved: { method: string; url: string },
  flags: Flags,
  tests: Array<{ name: string; passed: boolean; error?: string | null; skipped?: boolean }> = [],
): number {
  if (!result.ok) {
    if (flags.json) {
      process.stdout.write(
        JSON.stringify({ ...result, request: resolved }, null, 2) + '\n',
      );
    } else {
      process.stderr.write(`✗ ${result.errorCode}: ${result.errorMessage} (${result.durationMs}ms)\n`);
    }
    return 1;
  }

  const bodyText = result.body.toString('utf-8');
  if (flags.bodyOnly) {
    process.stdout.write(bodyText);
    if (!bodyText.endsWith('\n')) process.stdout.write('\n');
    return result.statusCode >= 200 && result.statusCode < 300 ? 0 : 1;
  }
  if (flags.json) {
    let parsedBody: unknown = bodyText;
    if ((result.contentType ?? '').includes('json')) {
      try {
        parsedBody = JSON.parse(bodyText);
      } catch {
        parsedBody = bodyText;
      }
    }
    process.stdout.write(
      JSON.stringify(
        {
          ok: true,
          statusCode: result.statusCode,
          durationMs: result.durationMs,
          headers: result.headers,
          contentType: result.contentType,
          body: parsedBody,
          tests: tests.length > 0 ? tests : undefined,
          request: flags.verbose ? resolved : undefined,
        },
        null,
        2,
      ) + '\n',
    );
    return result.statusCode >= 200 && result.statusCode < 300 ? 0 : 1;
  }

  // Pretty text output to stdout.
  process.stderr.write(`${statusGlyph(result.statusCode)} ${result.statusCode}  ${result.durationMs}ms  ${formatBytes(result.body.length)}\n`);
  if (flags.verbose) {
    for (const [k, v] of Object.entries(result.headers)) {
      process.stderr.write(`  ${k}: ${v}\n`);
    }
    process.stderr.write('\n');
  }
  process.stdout.write(maybePrettyJson(bodyText, result.contentType));
  if (!bodyText.endsWith('\n')) process.stdout.write('\n');
  return result.statusCode >= 200 && result.statusCode < 300 ? 0 : 1;
}

// ─────────────────────────────────────────────────────────
// Lookup helpers
// ─────────────────────────────────────────────────────────

function pickWorkspace(flags: Flags): Workspace {
  const all = listWorkspaces();
  if (all.length === 0) throw new VoltCliError('No workspaces in volt.db.');
  if (flags.workspace) {
    const w = findWorkspaceByName(flags.workspace);
    if (!w) {
      throw new VoltCliError(
        `Workspace "${flags.workspace}" not found. Available: ${all.map((x) => x.name).join(', ')}`,
      );
    }
    return w;
  }
  if (all.length === 1) return all[0]!;
  throw new VoltCliError(
    `Multiple workspaces present (${all
      .map((x) => x.name)
      .join(', ')}); pick one with --workspace.`,
  );
}

/**
 * Resolves a path like "Personal/auth/login" or just "login" into a
 * request row. Matches are case-insensitive and segment-by-segment from
 * the rightmost piece (the request name) backwards.
 */
function findRequestByPath(rawPath: string, flags: Flags): ApiRequest {
  const segs = rawPath.split('/').map((s) => s.trim()).filter(Boolean);
  if (segs.length === 0) throw new VoltCliError('Empty request path.');
  const requestName = segs[segs.length - 1]!;
  const folderSegs = segs.slice(0, -1);

  // Workspace: explicit --workspace wins; otherwise treat segs[0] as a workspace name
  // if it matches one, else fall back to single-workspace auto-pick.
  let workspace: Workspace | null = flags.workspace ? findWorkspaceByName(flags.workspace) : null;
  let folderInsideWs = folderSegs;
  if (!workspace && folderSegs.length > 0) {
    const candidate = findWorkspaceByName(folderSegs[0]!);
    if (candidate) {
      workspace = candidate;
      folderInsideWs = folderSegs.slice(1);
    }
  }
  if (!workspace) workspace = pickWorkspace(flags);

  const requests = listRequests(workspace.id);
  const collections = listCollections(workspace.id);
  const byCollection = new Map<string, Collection>(collections.map((c) => [c.id, c] as const));

  const candidates = requests.filter(
    (r) => r.name.toLowerCase() === requestName.toLowerCase(),
  );

  if (candidates.length === 0) {
    throw new VoltCliError(
      `No request named "${requestName}" found in workspace "${workspace.name}".`,
    );
  }

  // If the user gave a folder path, narrow by it.
  if (folderInsideWs.length > 0) {
    const matched = candidates.filter((r) => folderPathMatches(r, folderInsideWs, byCollection));
    if (matched.length === 1) return matched[0]!;
    if (matched.length > 1) {
      throw new VoltCliError(
        `Ambiguous request "${rawPath}" — ${matched.length} matches.`,
      );
    }
    throw new VoltCliError(
      `Request "${requestName}" exists but not under folder "${folderInsideWs.join('/')}".`,
    );
  }

  if (candidates.length === 1) return candidates[0]!;
  // Multiple — try to disambiguate by full breadcrumb in the error.
  const labels = candidates.map((r) => {
    const breadcrumb = r.collectionId
      ? collectionBreadcrumb(byCollection.get(r.collectionId)!, collections)
      : '(no collection)';
    return `${breadcrumb}/${r.name}`;
  });
  throw new VoltCliError(
    `Ambiguous request "${requestName}" — ${candidates.length} matches:\n  ${labels.join('\n  ')}`,
  );
}

function folderPathMatches(
  req: ApiRequest,
  folderSegs: string[],
  byId: Map<string, Collection>,
): boolean {
  // Walk the request's collection chain root→deepest. The folderSegs must
  // appear as a contiguous suffix (case-insensitive). Example: a request
  // under "API/v1/users" matches segs ["v1","users"] and ["users"], but
  // not ["v2","users"].
  const chain: string[] = [];
  let id: string | null = req.collectionId;
  while (id) {
    const c = byId.get(id);
    if (!c) break;
    chain.unshift(c.name);
    id = c.parentId;
  }
  if (folderSegs.length > chain.length) return false;
  for (let i = 0; i < folderSegs.length; i++) {
    const a = chain[chain.length - folderSegs.length + i]!;
    const b = folderSegs[i]!;
    if (a.toLowerCase() !== b.toLowerCase()) return false;
  }
  return true;
}

function collectionBreadcrumb(c: Collection, all: Collection[]): string {
  const byId = new Map(all.map((x) => [x.id, x] as const));
  const parts: string[] = [];
  let cur: Collection | undefined = c;
  while (cur) {
    parts.unshift(cur.name);
    cur = cur.parentId ? byId.get(cur.parentId) : undefined;
  }
  return parts.join('/');
}

// ─────────────────────────────────────────────────────────
// Formatting
// ─────────────────────────────────────────────────────────

function statusGlyph(code: number): string {
  if (code >= 200 && code < 300) return '✓';
  if (code >= 300 && code < 400) return '↻';
  if (code >= 400 && code < 500) return '⚠';
  return '✗';
}

function formatBytes(n: number): string {
  if (n < 1024) return `${n}B`;
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(1)}KB`;
  return `${(n / 1024 / 1024).toFixed(2)}MB`;
}

function maybePrettyJson(text: string, contentType: string | null): string {
  if (!contentType || !contentType.toLowerCase().includes('json')) return text;
  try {
    return JSON.stringify(JSON.parse(text), null, 2);
  } catch {
    return text;
  }
}

// ─────────────────────────────────────────────────────────
// Entrypoint
// ─────────────────────────────────────────────────────────

main(process.argv.slice(2))
  .then((code) => {
    closeDb();
    process.exit(code ?? 0);
  })
  .catch((e) => {
    closeDb();
    if (e instanceof VoltCliError) {
      process.stderr.write(`chita: ${e.message}\n`);
      process.exit(e.exitCode);
    }
    process.stderr.write(`chita: ${(e as Error).message}\n`);
    if (process.env.VOLT_DEBUG) {
      process.stderr.write((e as Error).stack + '\n');
    }
    process.exit(2);
  });
