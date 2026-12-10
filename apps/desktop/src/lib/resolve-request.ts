// Turns a request (draft or saved row) into the ResolvedRequest that goes to
// the engine: {{variable}} substitution (env > folder chain > globals),
// inherited headers and auth, path variables and the query string.
//
// Pure: no React, no DOM, no IPC. The request editor, the saved-request
// sender (widget, chains, runner) and the CLI all resolve through this file,
// so a request sends the same way everywhere.

import { collectInheritedHeaders, resolveEffectiveAuth, type InheritScope } from '@volt/shared';

import { buildVariableMap, substituteVariables, type ScopeCollection } from './variables';

function kvId(): string {
  return `kv-${Math.random().toString(36).slice(2, 10)}`;
}

export interface SendSettings {
  followRedirects: boolean;
  verifyTls: boolean;
  /** 0 = no timeout. */
  timeoutMs: number;
}

export function applySendSettings(
  resolved: { timeoutMs: number; followRedirects: boolean; ignoreTlsErrors: boolean },
  s: SendSettings,
) {
  resolved.timeoutMs = s.timeoutMs;
  resolved.followRedirects = s.followRedirects;
  resolved.ignoreTlsErrors = !s.verifyTls;
}

export function collectColChain(collectionId: string, collections: Array<{ id: string; parentId: string | null; variables?: unknown }>): unknown[] {
  const chain: typeof collections = [];
  let cur = collections.find((c) => c.id === collectionId);
  while (cur) {
    chain.push(cur);
    cur = cur.parentId ? collections.find((c) => c.id === cur!.parentId) : undefined;
  }
  return chain;
}

/** Set a header, replacing any existing one with the same name in any casing. */
export function setHeaderCI(headers: Record<string, string>, name: string, value: string) {
  const lower = name.toLowerCase();
  for (const k of Object.keys(headers)) {
    if (k.toLowerCase() === lower) delete headers[k];
  }
  headers[name] = value;
}

/** UTF-8-safe base64 — plain btoa() throws on any non-Latin1 character. */
export function utf8ToBase64(s: string): string {
  const bytes = new TextEncoder().encode(s);
  let bin = '';
  for (const b of bytes) bin += String.fromCharCode(b);
  return btoa(bin);
}

/**
 * Client-side resolution — handles {{var}} substitution from environment +
 * collection chain. Secret refs are not resolved here (they go via IPC to
 * keytar in main process); we send them as-is for now and rely on main
 * process to substitute. For MVP we just do simple env merging.
 */
export function resolveLocally(
  draft: {
    method: string;
    url: string;
    headers: unknown;
    queryParams: unknown;
    pathVariables?: unknown;
    bodyType: string;
    body: unknown;
    auth: unknown;
  },
  env: { id: string; name: string; variables?: Array<{ key: string; value: string }> } | null,
  collections: unknown[],
  globals: Record<string, unknown> = {},
  opts: {
    maskSecrets?: boolean;
    /** Runner data-file row: wins over every other scope for this send. */
    extraVars?: Record<string, string>;
  } = {},
) {
  // Precedence (Postman): env > collection chain (deepest first) > globals.
  // Disabled rows are skipped; {{$guid}} / {{$timestamp}} / … are generated.
  // Secrets resolve to this device's value (F1-04: local ?? shared).
  const vars = buildVariableMap(globals, env, collections as ScopeCollection[], opts);
  for (const [k, v] of Object.entries(opts.extraVars ?? {})) {
    vars.set(k, { value: v, scope: 'env', scopeId: null, scopeName: 'Data file' });
  }
  const subst = (s: string) => substituteVariables(s, vars);

  // Headers: folder headers first (root → deepest), then the request's own
  // rows — a request header overrides an inherited one with the same name.
  const headers: Record<string, string> = {};
  const chain = collections as InheritScope[];
  for (const h of collectInheritedHeaders(chain)) {
    setHeaderCI(headers, subst(h.key), subst(h.value));
  }
  for (const h of (draft.headers as Array<{ key: string; value: string; enabled?: boolean }>) ?? []) {
    if (h.enabled === false) continue;
    if (h.key) setHeaderCI(headers, subst(h.key), subst(h.value));
  }

  // URL. The Params table is the source of truth for the query string (the
  // URL bar and the table are kept in sync while editing); pairs that exist
  // only in the raw URL (examples / rows saved before the sync landed) are
  // merged in rather than appended, so nothing is sent twice. Path segments
  // like `/users/:id` are filled from the Path Variables table. Unresolved
  // `{{name}}` placeholders in the URL are reported to the caller.
  const unresolvedInUrl = new Set<string>();
  const substUrl = (s: string) => substituteVariables(s, vars, unresolvedInUrl);
  const qpRows = mergeUrlQueryIntoRows(draft.url, (draft.queryParams as QpRow[]) ?? []);
  let url = substUrl(
    applyPathVariables(splitUrl(draft.url).base, (draft.pathVariables as QpRow[]) ?? [], substUrl),
  );
  const enabledQp = qpRows.filter((q) => q.enabled !== false && (q.key || q.value));
  if (enabledQp.length > 0) {
    url +=
      '?' +
      enabledQp
        .map((q) => `${encodeQueryComponent(substUrl(q.key))}=${encodeQueryComponent(substUrl(q.value))}`)
        .join('&');
  }
  const unresolvedUrlVar: string | null = unresolvedInUrl.size > 0 ? [...unresolvedInUrl][0]! : null;

  // Auth — `inherit` resolves to the nearest ancestor folder's auth.
  const auth = resolveEffectiveAuth(draft.auth, chain).auth;
  // Auth helper wins over a manually typed header with the same name (any
  // casing) — otherwise the request goes out with two Authorization headers.
  if (auth.type === 'bearer' && (auth.token as string)) {
    setHeaderCI(headers, 'Authorization', `Bearer ${subst(auth.token as string)}`);
  } else if (auth.type === 'basic') {
    const encoded = utf8ToBase64(
      `${subst((auth.username as string) ?? '')}:${subst((auth.password as string) ?? '')}`,
    );
    setHeaderCI(headers, 'Authorization', `Basic ${encoded}`);
  } else if (auth.type === 'apiKey') {
    const k = subst((auth.key as string) ?? '');
    const v = subst((auth.value as string) ?? '');
    if (k) {
      if (auth.placement === 'query') {
        url += (url.includes('?') ? '&' : '?') + `${encodeQueryComponent(k)}=${encodeQueryComponent(v)}`;
      } else {
        setHeaderCI(headers, k, v);
      }
    }
  }

  // Body
  const body = draft.body as { type: string; [k: string]: unknown };
  let resolvedBody: unknown = { type: 'none' };
  if (body.type === 'raw') {
    resolvedBody = { type: 'raw', content: subst((body.content as string) ?? '') };
    // Default Content-Type from `language` when user hasn't set one — otherwise
    // most JSON/XML APIs treat the body as empty.
    const hasContentType = Object.keys(headers).some((k) => k.toLowerCase() === 'content-type');
    if (!hasContentType) {
      const ct = rawLanguageContentType(body.language as string | undefined);
      if (ct) headers['Content-Type'] = ct;
    }
  } else if (body.type === 'urlencoded') {
    const fields = (body.fields as Array<{ key: string; value: string; enabled?: boolean }>) ?? [];
    const content = fields
      .filter((f) => f.enabled !== false && f.key)
      .map((f) => `${encodeURIComponent(subst(f.key))}=${encodeURIComponent(subst(f.value))}`)
      .join('&');
    resolvedBody = { type: 'urlencoded', content };
  } else if (body.type === 'form') {
    resolvedBody = {
      type: 'form',
      fields: ((body.fields as Array<{ key: string; kind: 'text' | 'file'; value: string; enabled?: boolean }>) ?? [])
        .filter((f) => f.enabled !== false)
        .map((f) => ({
          key: subst(f.key),
          kind: f.kind,
          value: f.kind === 'text' ? subst(f.value) : f.value,
        })),
    };
  } else if (body.type === 'binary') {
    resolvedBody = { type: 'binary', filePath: body.filePath as string };
  } else if (body.type === 'graphql') {
    // GraphQL: substitute vars in both the query and the variables JSON. The
    // engine validates the variables blob is JSON before sending.
    resolvedBody = {
      type: 'graphql',
      query: subst((body.query as string) ?? ''),
      variables: subst((body.variables as string) ?? ''),
      operationName: body.operationName as string | undefined,
    };
    const hasContentType = Object.keys(headers).some(
      (k) => k.toLowerCase() === 'content-type',
    );
    if (!hasContentType) headers['Content-Type'] = 'application/json';
  }

  return {
    resolved: {
      method: draft.method,
      url,
      headers,
      body: resolvedBody,
      timeoutMs: 60_000,
      followRedirects: true,
      ignoreTlsErrors: false,
    },
    variables: Object.fromEntries(Array.from(vars, ([k, v]) => [k, v.value])),
    unresolvedUrlVar,
  };
}

export type QpRow = { id: string; key: string; value: string; enabled?: boolean; description?: string };

/** Split a raw (unsubstituted) URL into base, query (without `?`) and hash. */
export function splitUrl(url: string): { base: string; query: string | null; hash: string } {
  const hashIdx = url.indexOf('#');
  const hash = hashIdx >= 0 ? url.slice(hashIdx) : '';
  const noHash = hashIdx >= 0 ? url.slice(0, hashIdx) : url;
  const qIdx = noHash.indexOf('?');
  if (qIdx < 0) return { base: noHash, query: null, hash };
  return { base: noHash.slice(0, qIdx), query: noHash.slice(qIdx + 1), hash };
}

/** `a=1&b&c=` → [['a','1'],['b',''],['c','']]. Raw text, no decoding, so `{{var}}` survives. */
export function parseQueryPairs(query: string | null): Array<[string, string]> {
  if (!query) return [];
  return query
    .split('&')
    .filter((p) => p.length > 0)
    .map((p) => {
      const eq = p.indexOf('=');
      return eq < 0 ? [p, ''] : [p.slice(0, eq), p.slice(eq + 1)];
    });
}

/** Params table → URL bar. Enabled rows become the query; the base + hash are kept. */
export function buildUrlFromParams(url: string, rows: QpRow[]): string {
  const { base, hash } = splitUrl(url);
  const pairs = rows
    .filter((r) => r.enabled !== false && (r.key || r.value))
    .map((r) => (r.value ? `${r.key}=${r.value}` : r.key));
  return base + (pairs.length > 0 ? `?${pairs.join('&')}` : '') + hash;
}

/**
 * Union of the table rows and any pairs present only in the URL's query
 * (older saved requests / examples where only the URL was edited). Used
 * when loading a draft and at send time so nothing is lost or sent twice.
 */
export function mergeUrlQueryIntoRows(url: string, rows: QpRow[]): QpRow[] {
  const pairs = parseQueryPairs(splitUrl(url).query);
  if (pairs.length === 0) return rows;
  const enabled = rows.filter((r) => r.enabled !== false);
  const extra: QpRow[] = [];
  for (const [key, value] of pairs) {
    const present =
      enabled.some((r) => r.key === key && r.value === value) ||
      extra.some((r) => r.key === key && r.value === value);
    if (!present) extra.push({ id: kvId(), key, value, enabled: true });
  }
  return extra.length > 0 ? [...rows, ...extra] : rows;
}

// `/:name` path segments (host:port is never matched because we only look at
// the part after the authority).
export const PATH_VAR_RE = /\/:([A-Za-z_][\w.-]*)(?=\/|$)/g;

/** Index where the path begins in a raw URL base (after scheme + authority), or -1. */
export function pathStart(base: string): number {
  const schemeIdx = base.indexOf('://');
  return schemeIdx >= 0 ? base.indexOf('/', schemeIdx + 3) : base.indexOf('/');
}

/** Ordered, de-duplicated `:name` keys in the URL path. */
export function derivePathVarKeys(url: string): string[] {
  const base = splitUrl(url).base;
  const start = pathStart(base);
  if (start < 0) return [];
  const keys: string[] = [];
  for (const m of base.slice(start).matchAll(PATH_VAR_RE)) {
    const k = m[1]!;
    if (!keys.includes(k)) keys.push(k);
  }
  return keys;
}

/** Replace `/:name` segments with the (substituted) value from the table; empty values are left as-is. */
export function applyPathVariables(base: string, rows: QpRow[], subst: (s: string) => string): string {
  const start = pathStart(base);
  if (start < 0 || rows.length === 0) return base;
  const head = base.slice(0, start);
  const path = base.slice(start).replace(PATH_VAR_RE, (match, name: string) => {
    const row = rows.find((r) => r.key === name && r.enabled !== false);
    const value = row ? subst(row.value) : '';
    return value ? `/${value}` : match;
  });
  return head + path;
}

/**
 * Percent-encode a query key/value like Postman: everything that needs
 * encoding is encoded, but a value the user already encoded (`a%20b`,
 * `%7Bid%7D`) is left alone instead of being double-encoded to `%2520`.
 */
export function encodeQueryComponent(s: string): string {
  return encodeURIComponent(s).replace(/%25([0-9A-Fa-f]{2})/g, '%$1');
}

export function rawLanguageContentType(lang: string | undefined): string | null {
  switch (lang) {
    case 'json':
      return 'application/json';
    case 'xml':
      return 'application/xml';
    case 'html':
      return 'text/html';
    case 'javascript':
      return 'application/javascript';
    case 'text':
      return 'text/plain';
    default:
      return null;
  }
}
