"use strict";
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
Object.defineProperty(exports, "__esModule", { value: true });
exports.resolveEffectiveAuth = resolveEffectiveAuth;
exports.collectInheritedHeaders = collectInheritedHeaders;
function asAuth(a) {
    return a && typeof a === 'object' && typeof a.type === 'string'
        ? a
        : null;
}
/**
 * Resolve `inherit` auth against a folder chain ordered direct-parent first
 * (the order `collectColChain` produces). Missing auth on a folder counts as
 * `inherit`. Nothing to inherit → `{ type: 'none' }`.
 */
function resolveEffectiveAuth(auth, chainDeepestFirst) {
    const own = asAuth(auth) ?? { type: 'none' };
    if (own.type !== 'inherit')
        return { auth: own, source: null };
    for (const c of chainDeepestFirst) {
        const a = asAuth(c.auth);
        if (a && a.type !== 'inherit')
            return { auth: a, source: c };
    }
    return { auth: { type: 'none' }, source: null };
}
/**
 * Enabled folder headers in effect for a request in this chain (direct-parent
 * first). A deeper folder overrides a shallower one with the same name.
 * Returned in root → deepest order.
 */
function collectInheritedHeaders(chainDeepestFirst) {
    const byName = new Map();
    for (const c of [...chainDeepestFirst].reverse()) {
        const rows = Array.isArray(c.headers) ? c.headers : [];
        for (const r of rows) {
            if (r.enabled === false || !r.key)
                continue;
            const lower = r.key.toLowerCase();
            byName.delete(lower); // re-insert so order follows the winning folder
            byName.set(lower, { key: r.key, value: r.value ?? '', source: c });
        }
    }
    return [...byName.values()];
}
//# sourceMappingURL=inherit.js.map