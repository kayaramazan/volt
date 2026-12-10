// Turn a SAVED request row into a `request:send` payload exactly the way the
// Send button does: env > collection chain > globals, path variables, auth
// (incl. OAuth token fetch), user send settings. Env, globals and collections
// are re-read from main on every call so a value written by a previous send's
// script (or a chain extract rule) is visible to the next one.
//
// Shared by the macOS widget bridge and the request-chain runner.

import {
  applySendSettings,
  buildUrlFromParams,
  collectColChain,
  loadSendSettings,
  mergeUrlQueryIntoRows,
  resolveLocally,
  setHeaderCI,
} from '@/components/request/RequestEditor';
import { buildVariableMap, substituteVariables, type ScopeCollection } from '@/lib/variables';
import { voltApi } from '@/lib/volt-api';
import { dataRowVariables, resolveEffectiveAuth, type InheritScope } from '@volt/shared';
import { rowId } from '@/lib/util';

export type SavedRequestRow = Record<string, unknown> & {
  id: string;
  workspaceId: string;
  collectionId?: string | null;
  name: string;
  method: string;
  url: string;
};

/** Payload for `voltApi['request:send']`. */
export type SendInput = Parameters<(typeof voltApi)['request:send']>[0];

export type PrepareResult =
  | { ok: true; saved: SavedRequestRow; input: SendInput }
  | { ok: false; saved: SavedRequestRow | null; error: string };

/** Per-field replacements for the saved row (a request-chain node's overrides). */
export interface SendOverrides {
  queryParams?: unknown[];
  headers?: unknown[];
  body?: { type: string } & Record<string, unknown>;
}

export async function prepareSavedSend(
  requestId: string,
  inFlightPrefix = 'saved-send',
  overrides?: SendOverrides,
  /** Collection runner: iteration number and this iteration's data-file row. */
  iteration?: { index: number; count: number; data?: Record<string, unknown> },
): Promise<PrepareResult> {
  const saved = (await voltApi['apiRequest:get']({ id: requestId })) as SavedRequestRow | null;
  if (!saved) return { ok: false, saved: null, error: 'Request not found (was it deleted?)' };
  const workspaceId = saved.workspaceId;

  const [environments, activeEnv, collections, globals] = await Promise.all([
    voltApi['env:list']({ workspaceId }) as Promise<
      Array<{ id: string; name: string; variables?: Array<{ key: string; value: string }> }>
    >,
    voltApi['env:getActive']({ workspaceId }) as Promise<{ environmentId: string | null } | null>,
    voltApi['collection:list']({ workspaceId }) as Promise<
      Array<{ id: string; parentId: string | null; variables?: unknown }>
    >,
    voltApi['globals:list']({ workspaceId }) as Promise<Record<string, unknown>>,
  ]);
  const environmentId = activeEnv?.environmentId ?? null;
  const env = environments?.find((x) => x.id === environmentId) ?? null;
  const collectionChain = saved.collectionId
    ? collectColChain(saved.collectionId, collections ?? [])
    : [];

  // Same shape RequestEditor builds from a saved row.
  // An overridden Params table fully replaces the URL's query string.
  const qp = overrides?.queryParams
    ? (overrides.queryParams as never[])
    : mergeUrlQueryIntoRows(saved.url, (saved.queryParams as never) ?? []);
  const body = overrides?.body ?? saved.body;
  const draft = {
    method: saved.method,
    url: buildUrlFromParams(saved.url, qp),
    headers: overrides?.headers ?? saved.headers,
    queryParams: qp,
    pathVariables: (saved.pathVariables as unknown) ?? [],
    bodyType: overrides?.body
      ? overrides.body.type
      : ((saved.bodyType as string | undefined) ??
        (saved.body as { type?: string } | undefined)?.type ??
        'none'),
    body,
    auth: saved.auth,
  };

  let oauthHeader: string | null = null;
  // `inherit` → nearest ancestor folder's auth (OAuth config included).
  const auth = resolveEffectiveAuth(saved.auth, collectionChain as InheritScope[])
    .auth as Record<string, unknown> & { type?: string; headerPrefix?: string };
  if (auth.type === 'oauth2') {
    const vars = buildVariableMap(globals ?? {}, env, collectionChain as ScopeCollection[]);
    const cfg = Object.fromEntries(
      Object.entries(auth).map(([k, v]) => [
        k,
        typeof v === 'string' ? substituteVariables(v, vars) : v,
      ]),
    );
    const r = (await voltApi['oauth:ensureToken'](cfg as never)) as {
      ok: boolean;
      accessToken?: string;
      error?: string;
    };
    if (!r.ok) return { ok: false, saved, error: r.error ?? 'OAuth token unavailable' };
    oauthHeader = `${auth.headerPrefix ?? 'Bearer'} ${r.accessToken}`;
  }

  const { resolved, variables, unresolvedUrlVar } = resolveLocally(
    draft as never,
    env,
    collectionChain,
    globals ?? {},
    { extraVars: dataRowVariables(iteration?.data) },
  );
  const preRequestScript = (saved.preRequestScript as string | undefined) ?? '';
  // A pre-request script may still set the variable, so only bail without one.
  if (unresolvedUrlVar && !preRequestScript.trim()) {
    return { ok: false, saved, error: `Unresolved variable {{${unresolvedUrlVar}}} in URL` };
  }
  if (oauthHeader) setHeaderCI(resolved.headers, 'Authorization', oauthHeader);
  applySendSettings(resolved, loadSendSettings());

  return {
    ok: true,
    saved,
    input: {
      inFlightId: rowId(inFlightPrefix),
      requestId,
      requestName: saved.name ?? '',
      request: resolved as never,
      preRequestScript,
      postResponseScript: (saved.postResponseScript as string | undefined) ?? '',
      variables,
      workspaceId,
      environmentId,
      ...(iteration ? { iteration } : {}),
    },
  };
}

/** URL a chain node will send to: the saved URL with its overridden query, if any. */
export function nodeUrl(savedUrl: string, overrides?: SendOverrides): string {
  return overrides?.queryParams
    ? buildUrlFromParams(savedUrl, overrides.queryParams as never[])
    : savedUrl;
}
