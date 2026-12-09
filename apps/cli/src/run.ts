// `chita run`: run every request of a folder (or a whole workspace) in
// sidebar order, with scripts and tests, and report the result.
//
// Requests are resolved, sent and scripted by the desktop app's own code
// (resolve-request, engine-core, sandbox), so a run here behaves like the
// runner in the app. Unlike the app, nothing is written back: variables a
// script sets live for the run only, and no history is recorded.

import fs from 'node:fs';
import { randomUUID } from 'node:crypto';

import {
  dataRowVariables,
  orderRunItems,
  parseDataFile,
  resolveEffectiveAuth,
  runItems,
  stepFailed,
  toJUnitXml,
  type DataRow,
  type InheritScope,
  type ResolvedRequest,
  type RunItem,
  type RunStepResult,
  type RunSummary,
} from '@volt/shared';

import { CookieJar } from '../../desktop/electron/core/http/cookies';
import { envProxyFor } from '../../desktop/electron/core/http/proxy';
import {
  cancelRequest,
  executeRequest,
  setEngineHost,
  type EngineOutput,
} from '../../desktop/electron/core/http/engine-core';
import {
  runPostResponse,
  runPreRequest,
  setScriptHost,
  type EnvVariable,
} from '../../desktop/electron/core/scripts/sandbox';
import {
  applyScriptRequestView,
  toScriptRequestView,
  toScriptResponseView,
} from '../../desktop/electron/core/scripts/views';
import {
  buildUrlFromParams,
  collectColChain,
  mergeUrlQueryIntoRows,
  resolveLocally,
} from '../../desktop/src/lib/resolve-request';

import { openDb, VoltCliError, type Collection, type Environment } from './db';

export interface RunFlags {
  iterations?: number;
  dataFile?: string;
  delayMs?: number;
  bail: boolean;
  failOnStatus: boolean;
  timeoutMs?: number;
  insecure: boolean;
  /** Proxy for every request; overrides the environment variables. */
  proxy?: string;
  /** Do not keep cookies between the requests of this command. */
  noCookies: boolean;
  junitFile?: string;
  jsonFile?: string;
  envVars: Record<string, string>;
  json: boolean;
  verbose: boolean;
}

export interface RequestRow {
  id: string;
  collectionId: string | null;
  name: string;
  method: string;
  url: string;
  sortOrder: number;
  headers: unknown[];
  queryParams: unknown[];
  pathVariables: unknown[];
  bodyType: string;
  body: { type?: string } & Record<string, unknown>;
  auth: unknown;
  preRequestScript: string;
  postResponseScript: string;
}

function json<T>(s: unknown, fallback: T): T {
  if (typeof s !== 'string' || !s) return fallback;
  try {
    return JSON.parse(s) as T;
  } catch {
    return fallback;
  }
}

/** Full request rows of a workspace. SELECT *: older databases lack newer columns. */
export function loadRequests(workspaceId: string): RequestRow[] {
  const rows = openDb()
    .prepare(`SELECT * FROM api_requests WHERE workspace_id = ? AND deleted_at IS NULL`)
    .all(workspaceId) as Array<Record<string, unknown>>;
  return rows.map((r) => {
    const body = json(r.body, { type: 'none' } as RequestRow['body']);
    return {
      id: r.id as string,
      collectionId: (r.collection_id as string | null) ?? null,
      name: (r.name as string) ?? '',
      method: (r.method as string) ?? 'GET',
      url: (r.url as string) ?? '',
      sortOrder: (r.sort_order as number) ?? 0,
      headers: json(r.headers, []),
      queryParams: json(r.query_params, []),
      pathVariables: json(r.path_variables, []),
      bodyType: (r.body_type as string) || body.type || 'none',
      body,
      auth: json(r.auth, { type: 'none' }),
      preRequestScript: (r.pre_request_script as string) ?? '',
      postResponseScript: (r.post_response_script as string) ?? '',
    };
  });
}

function loadFolderOrder(workspaceId: string): Map<string, number> {
  const rows = openDb()
    .prepare(`SELECT id, sort_order AS sortOrder FROM collections WHERE workspace_id = ? AND deleted_at IS NULL`)
    .all(workspaceId) as Array<{ id: string; sortOrder: number | null }>;
  return new Map(rows.map((r) => [r.id, r.sortOrder ?? 0]));
}

/** Default headers as set in the app (Settings → Default headers), or the built-in ones. */
function loadAutoHeaders(): Array<{ key: string; value: string; enabled: boolean }> {
  const fallback = [
    { key: 'User-Agent', value: 'Chita-CLI', enabled: true },
    { key: 'Accept', value: '*/*', enabled: true },
    { key: 'Accept-Encoding', value: 'gzip, deflate, br', enabled: true },
  ];
  try {
    const row = openDb().prepare(`SELECT value FROM app_state WHERE key = 'settings.auto_headers'`).get() as
      | { value: string }
      | undefined;
    const parsed = json<Array<{ key?: unknown; value?: unknown; enabled?: boolean }> | null>(row?.value, null);
    if (!Array.isArray(parsed)) return fallback;
    return parsed
      .filter((h) => h && typeof h.key === 'string' && typeof h.value === 'string')
      .map((h) => ({ key: h.key as string, value: h.value as string, enabled: h.enabled !== false }));
  } catch {
    return fallback;
  }
}

export interface RunPlan {
  workspaceId: string;
  name: string;
  folderId: string | null;
  collections: Collection[];
  environment: Environment | null;
  globals: Record<string, unknown>;
}

export type SenderFlags = Pick<RunFlags, 'envVars' | 'timeoutMs' | 'insecure' | 'proxy' | 'noCookies'>;

export interface SentRequest {
  step: RunStepResult;
  /** The engine's result; null when the request was not sent. */
  output: EngineOutput | null;
  /** Console output of the request's scripts. */
  logs: string[];
}

/**
 * Sends saved requests one after another with shared, run-scoped variable
 * state: what a script sets is visible to the requests that follow.
 */
export function createSender(plan: RunPlan, flags: SenderFlags) {
  // Run-scoped variable state: what scripts write is visible to the requests
  // that follow, and is dropped when the run ends.
  const envVars: EnvVariable[] = (plan.environment?.variables ?? []).map((v) => ({ ...v }));
  for (const [key, value] of Object.entries(flags.envVars)) {
    const row = envVars.find((v) => v.key === key);
    if (row) Object.assign(row, { value, localValue: undefined, enabled: true });
    else envVars.push({ key, value, enabled: true });
  }
  const globals: Record<string, string> = {};
  for (const [k, v] of Object.entries(plan.globals)) {
    if (k && v != null) globals[k] = typeof v === 'string' ? v : JSON.stringify(v);
  }
  // --env-var without an environment still needs a scope to live in.
  const env =
    plan.environment || envVars.length > 0
      ? { id: plan.environment?.id ?? 'cli-env', name: plan.environment?.name ?? 'CLI', variables: envVars }
      : null;

  // Cookies live for this command; the proxy comes from --proxy or the usual
  // HTTPS_PROXY / HTTP_PROXY / NO_PROXY variables.
  const jar = flags.noCookies ? null : new CookieJar();
  const fixedProxy = flags.proxy ? envProxyFor(new URL('https://proxy.invalid'), { HTTPS_PROXY: flags.proxy }) : null;
  if (flags.proxy && !fixedProxy) throw new VoltCliError('--proxy needs host:port or an http(s):// URL.');
  setEngineHost({
    autoHeaders: loadAutoHeaders,
    cookieJar: () => jar,
    proxyFor: async (url) => fixedProxy ?? envProxyFor(url, process.env),
  });
  setScriptHost({
    getGlobal: (_ws, key) => globals[key],
    setGlobal: (_ws, key, value) => {
      if (value === null) delete globals[key];
      else globals[key] = value;
    },
    deleteGlobal: (_ws, key) => {
      delete globals[key];
    },
    listGlobals: () => ({ ...globals }),
    executeRequest,
    cancelRequest,
  });

  const applyEnvChanges = (changes: Record<string, string | null> | undefined) => {
    for (const [key, value] of Object.entries(changes ?? {})) {
      const i = envVars.findIndex((v) => v.key === key);
      if (value === null) {
        if (i >= 0) envVars.splice(i, 1);
      } else if (i >= 0) Object.assign(envVars[i]!, { value, localValue: undefined, enabled: true });
      else envVars.push({ key, value, enabled: true });
    }
  };
  const envCtx = () => (env ? { name: env.name, variables: envVars.map((v) => ({ ...v })) } : null);


  return async function send(
    saved: RequestRow,
    item: RunItem,
    ctx: { iteration: number; count: number; data: DataRow | undefined },
  ): Promise<SentRequest> {
    const logs: string[] = [];
    const notSent = (step: RunStepResult): SentRequest => ({ step, output: null, logs });
    const base: RunStepResult = {
      iteration: ctx.iteration,
      requestId: item.id,
      name: item.name,
      path: item.path,
      method: item.method,
      url: saved.url,
      status: null,
      durationMs: 0,
      sizeBytes: 0,
      error: null,
      tests: [],
    };
    const chain = saved.collectionId ? collectColChain(saved.collectionId, plan.collections as never) : [];
    const auth = resolveEffectiveAuth(saved.auth as never, chain as InheritScope[]).auth as { type?: string };
    if (auth.type === 'oauth2') {
      return notSent({ ...base, error: 'OAuth 2.0 requests cannot be run from the CLI yet: the token is fetched by the desktop app.' });
    }
    const qp = mergeUrlQueryIntoRows(saved.url, saved.queryParams as never);
    const { resolved: r, variables, unresolvedUrlVar } = resolveLocally(
      {
        method: saved.method,
        url: buildUrlFromParams(saved.url, qp),
        headers: saved.headers,
        queryParams: qp,
        pathVariables: saved.pathVariables,
        bodyType: saved.bodyType,
        body: saved.body,
        auth: saved.auth,
      },
      env,
      chain,
      globals,
      { extraVars: dataRowVariables(ctx.data) },
    );
    const resolved = r as unknown as ResolvedRequest;
    if (unresolvedUrlVar && !saved.preRequestScript.trim()) {
      return notSent({ ...base, error: `Unresolved variable {{${unresolvedUrlVar}}} in URL` });
    }
    if (flags.timeoutMs !== undefined) resolved.timeoutMs = flags.timeoutMs;
    if (flags.insecure) resolved.ignoreTlsErrors = true;

    const varMap = new Map(Object.entries(variables));
    const scriptOptions = {
      requestName: saved.name,
      requestId: saved.id,
      workspaceId: plan.workspaceId,
      iteration: ctx.iteration,
      iterationCount: ctx.count,
      iterationData: ctx.data,
    };
    const tests: RunStepResult['tests'] = [];

    if (saved.preRequestScript.trim()) {
      const pre = await runPreRequest(saved.preRequestScript, toScriptRequestView(resolved), varMap, envCtx(), scriptOptions);
      tests.push(...pre.tests);
      logs.push(...pre.logs);
      applyEnvChanges(pre.envMutations?.changes);
      if (!pre.ok) return notSent({ ...base, url: resolved.url, tests, error: `Pre-request script: ${pre.error}` });
      applyScriptRequestView(resolved, pre.request);
    }

    const output = await executeRequest(`cli-${randomUUID()}`, resolved);
    const step: RunStepResult = {
      ...base,
      url: resolved.url,
      method: resolved.method,
      status: output.ok ? output.statusCode : null,
      durationMs: output.timing?.totalMs ?? 0,
      sizeBytes: output.ok ? output.bodySizeBytes : 0,
      error: output.ok ? null : `${output.errorCode}: ${output.errorMessage}`,
      tests,
    };

    if (saved.postResponseScript.trim()) {
      const post = await runPostResponse(
        saved.postResponseScript,
        toScriptRequestView(resolved),
        toScriptResponseView(output, null),
        varMap,
        envCtx(),
        scriptOptions,
      );
      tests.push(...post.tests);
      logs.push(...post.logs);
      applyEnvChanges(post.envMutations?.changes);
      if (post.error && !step.error) step.error = `Post-response script: ${post.error}`;
    }
    return { step, output, logs };
  };
}

export interface RunOutcome {
  items: RunItem[];
  steps: RunStepResult[];
  summary: RunSummary;
}

export async function runFolder(
  plan: RunPlan,
  flags: RunFlags,
  on: { step(step: RunStepResult): void } = { step: () => {} },
): Promise<RunOutcome> {
  let data: DataRow[] | undefined;
  if (flags.dataFile) {
    let text: string;
    try {
      text = fs.readFileSync(flags.dataFile, 'utf-8');
    } catch (e) {
      throw new VoltCliError(`Cannot read the data file ${flags.dataFile}: ${(e as Error).message}`);
    }
    try {
      data = parseDataFile(text, flags.dataFile);
    } catch (e) {
      throw new VoltCliError((e as Error).message);
    }
  }

  const requests = loadRequests(plan.workspaceId);
  const byId = new Map(requests.map((r) => [r.id, r]));
  const folderOrder = loadFolderOrder(plan.workspaceId);
  const items = orderRunItems(
    plan.folderId,
    plan.collections.map((c) => ({ id: c.id, parentId: c.parentId, name: c.name, sortOrder: folderOrder.get(c.id) })),
    requests
      .filter((r) => r.bodyType !== 'grpc')
      .map((r) => ({ id: r.id, collectionId: r.collectionId, name: r.name, method: r.method, sortOrder: r.sortOrder })),
  );
  if (items.length === 0) throw new VoltCliError(`"${plan.name}" has no requests to run.`);

  const send = createSender(plan, flags);
  const options = {
    iterations: flags.iterations,
    data,
    delayMs: flags.delayMs,
    bail: flags.bail,
    failOnStatus: flags.failOnStatus,
  };

  const { steps, summary } = await runItems(items, options, {
    onStep: on.step,
    async sendOne(item, ctx) {
      return (await send(byId.get(item.id)!, item, ctx)).step;
    },
  });

  if (flags.junitFile) fs.writeFileSync(flags.junitFile, toJUnitXml(plan.name, steps, options));
  if (flags.jsonFile) fs.writeFileSync(flags.jsonFile, JSON.stringify({ name: plan.name, summary, steps }, null, 2) + '\n');
  return { items, steps, summary };
}

// ─────────────────────────────────────────────────────────
// Output
// ─────────────────────────────────────────────────────────

export function formatStep(step: RunStepResult, opts: { failOnStatus: boolean; verbose: boolean }): string {
  const failed = stepFailed(step, opts);
  const passed = step.tests.filter((t) => t.passed).length;
  const lines = [
    `  ${failed ? '✗' : '✓'} ${step.method.padEnd(6)} ${[...step.path, step.name].join(' / ')}  ${step.status ?? '—'}  ${Math.round(step.durationMs)}ms` +
      (step.tests.length ? `  ${passed}/${step.tests.length} tests` : ''),
  ];
  if (step.error) lines.push(`      ${step.error}`);
  for (const t of step.tests) {
    if (t.skipped) {
      if (opts.verbose) lines.push(`      - ${t.name} (skipped)`);
    } else if (!t.passed) lines.push(`      ✗ ${t.name}${t.error ? `: ${t.error}` : ''}`);
    else if (opts.verbose) lines.push(`      ✓ ${t.name}`);
  }
  return lines.join('\n');
}

export function formatSummary(s: RunSummary): string {
  const t = s.tests;
  return (
    `${s.requests} request${s.requests === 1 ? '' : 's'}, ${s.failedRequests} failed` +
    ` · ${t.total} test${t.total === 1 ? '' : 's'}, ${t.failed} failed` +
    (s.iterations > 1 ? ` · ${s.iterations} iterations` : '') +
    ` · ${s.durationMs < 1000 ? `${Math.round(s.durationMs)}ms` : `${(s.durationMs / 1000).toFixed(1)}s`}` +
    (s.stopped ? ' · stopped at the first failure' : '')
  );
}
