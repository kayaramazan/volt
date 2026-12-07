// Pure helpers that decide what a docs snippet may show. The actual request
// resolution is done by `resolveLocally` (RequestEditor) so snippets match what
// Chita sends; this module only sanitizes the inputs so no secret can reach it.
//
// Rules: a variable flagged `secret`, or whose name looks secret, renders as
// SECRET_MASK; literal credentials (auth fields, sensitive headers) that are not
// a `{{variable}}` reference render as SECRET_MASK too. Globals are not used
// (their secret flags are not available here), so they stay `{{name}}`.

import type { GenBody, GenRequest } from '@/lib/codegen';

export const SECRET_MASK = '••••••';
export type VariableMode = 'as-written' | 'resolved';

const SECRET_NAME = /(secret|token|passw(or)?d|passwd|api[-_ ]?key|apikey|authorization|credential|private[-_ ]?key|session|cookie)/i;

/** True when a key / header / variable name suggests a credential. */
export function looksSecretName(name: string): boolean {
  return SECRET_NAME.test(name);
}

/** True when the whole string is only `{{variable}}` references (no literal secret text). */
function isTemplateOnly(value: string): boolean {
  const stripped = value.replace(/\{\{\s*\$?[\w.-]+\s*\}\}/g, '').replace(/^\s*(Bearer|Basic)\s+/i, '').trim();
  return stripped === '' && value.includes('{{');
}

/** Literal (non-template) values of sensitive names are masked; templates and empties stay. */
export function maskLiteral(value: string): string {
  if (!value || isTemplateOnly(value)) return value;
  return SECRET_MASK;
}

interface VarRow {
  key: string;
  value: string;
  enabled?: boolean;
  secret?: boolean;
  localValue?: string | null;
  [k: string]: unknown;
}

/** Variables with secret ones (flag or name) carrying the mask instead of their value. */
export function maskVariables<T extends VarRow>(rows: readonly T[] | undefined): T[] {
  return (rows ?? []).map((v) =>
    v.secret === true || looksSecretName(v.key) ? { ...v, value: SECRET_MASK, localValue: null } : v,
  );
}

const AUTH_CRED_FIELDS = ['token', 'password', 'value', 'clientSecret'] as const;

/** Auth with literal credentials masked; `{{var}}` references stay (and resolve/mask as variables). */
export function sanitizeAuth<A>(auth: A): A {
  if (!auth || typeof auth !== 'object') return auth;
  const out = { ...(auth as Record<string, unknown>) };
  for (const f of AUTH_CRED_FIELDS) {
    if (typeof out[f] === 'string') out[f] = maskLiteral(out[f] as string);
  }
  return out as A;
}

function sanitizeHeaders<H extends { key: string; value: string }>(rows: readonly H[] | undefined): H[] {
  return (rows ?? []).map((h) => (looksSecretName(h.key) ? { ...h, value: maskLiteral(h.value) } : h));
}

export interface SnippetScopeFolder {
  id: string;
  name?: string;
  auth?: unknown;
  headers?: unknown;
  variables?: unknown;
  [k: string]: unknown;
}
export interface SnippetEnv {
  id: string;
  name: string;
  variables?: VarRow[];
}
export interface SnippetDraft {
  headers?: unknown;
  auth?: unknown;
  [k: string]: unknown;
}

/**
 * Inputs for `resolveLocally`. As written: no environment and folders stripped
 * of variables, so `{{name}}` is kept while inherited headers/auth still apply.
 * Resolved: environment + folder variables with secrets masked.
 */
export function prepareSnippetInputs<D extends SnippetDraft>(
  draft: D,
  env: SnippetEnv | null,
  chainDeepestFirst: readonly SnippetScopeFolder[],
  mode: VariableMode,
): { draft: D; env: SnippetEnv | null; chain: SnippetScopeFolder[] } {
  const chain = chainDeepestFirst.map((f) => ({
    ...f,
    auth: sanitizeAuth(f.auth),
    headers: Array.isArray(f.headers) ? sanitizeHeaders(f.headers as Array<{ key: string; value: string }>) : f.headers,
    variables: mode === 'resolved' ? maskVariables(f.variables as VarRow[] | undefined) : [],
  }));
  return {
    draft: {
      ...draft,
      auth: sanitizeAuth(draft.auth),
      headers: sanitizeHeaders(draft.headers as Array<{ key: string; value: string }> | undefined),
    },
    env: mode === 'resolved' && env ? { ...env, variables: maskVariables(env.variables) } : null,
    chain,
  };
}

/** Map `resolveLocally().resolved` onto the code generator input. */
export function toGenRequest(resolved: {
  method: string;
  url: string;
  headers: Record<string, string>;
  body: unknown;
}): GenRequest {
  return {
    method: resolved.method,
    url: resolved.url,
    headers: resolved.headers,
    body: (resolved.body as GenBody) ?? { type: 'none' },
  };
}

/** Masks a displayed header value when the header name is sensitive and the value is a literal. */
export function displayHeaderValue(key: string, value: string): string {
  return looksSecretName(key) ? maskLiteral(value) : value;
}
