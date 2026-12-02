// Folder → request inheritance for auth and headers.
//
// Collections (folders) can carry their own auth config and header rows.
// A request whose auth is `{ type: 'inherit' }` uses the nearest ancestor
// folder whose auth is not `inherit`; folder headers are sent with every
// request below the folder, deeper folders and the request itself overriding
// a header with the same name (case-insensitive).
//
// Pure functions shared by the renderer (send path, UI hints) and the main
// process (exports, MCP) so both see the same effective values.

export interface InheritScope {
  id?: string;
  name?: string;
  auth?: unknown;
  headers?: unknown;
}

export type AuthLike = { type: string; [k: string]: unknown };

export interface EffectiveAuth {
  auth: AuthLike;
  /** Folder the auth came from; null when it's the request's own (or none). */
  source: InheritScope | null;
}

function asAuth(a: unknown): AuthLike | null {
  return a && typeof a === 'object' && typeof (a as AuthLike).type === 'string'
    ? (a as AuthLike)
    : null;
}

/**
 * Resolve `inherit` auth against a folder chain ordered direct-parent first
 * (the order `collectColChain` produces). Missing auth on a folder counts as
 * `inherit`. Nothing to inherit → `{ type: 'none' }`.
 */
export function resolveEffectiveAuth(
  auth: unknown,
  chainDeepestFirst: readonly InheritScope[],
): EffectiveAuth {
  const own = asAuth(auth) ?? { type: 'none' };
  if (own.type !== 'inherit') return { auth: own, source: null };
  for (const c of chainDeepestFirst) {
    const a = asAuth(c.auth);
    if (a && a.type !== 'inherit') return { auth: a, source: c };
  }
  return { auth: { type: 'none' }, source: null };
}

export interface InheritedHeader {
  key: string;
  value: string;
  source: InheritScope;
}

/**
 * Enabled folder headers in effect for a request in this chain (direct-parent
 * first). A deeper folder overrides a shallower one with the same name.
 * Returned in root → deepest order.
 */
export function collectInheritedHeaders(
  chainDeepestFirst: readonly InheritScope[],
): InheritedHeader[] {
  const byName = new Map<string, InheritedHeader>();
  for (const c of [...chainDeepestFirst].reverse()) {
    const rows = Array.isArray(c.headers) ? c.headers : [];
    for (const r of rows as Array<{ key?: string; value?: string; enabled?: boolean }>) {
      if (r.enabled === false || !r.key) continue;
      const lower = r.key.toLowerCase();
      byName.delete(lower); // re-insert so order follows the winning folder
      byName.set(lower, { key: r.key, value: r.value ?? '', source: c });
    }
  }
  return [...byName.values()];
}
