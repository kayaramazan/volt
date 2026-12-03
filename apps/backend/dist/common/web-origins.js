"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.parseWebOrigins = parseWebOrigins;
exports.webOrigins = webOrigins;
exports.isWebOrigin = isWebOrigin;
exports.corsOptionsFor = corsOptionsFor;
/** Exact origins from a comma list. Wildcards, "null" and non-origins are dropped. */
function parseWebOrigins(raw) {
    const out = new Set();
    for (const part of (raw ?? '').split(',')) {
        const s = part.trim();
        if (!s || s === 'null' || s.includes('*'))
            continue;
        try {
            const u = new URL(s);
            if ((u.protocol === 'https:' || u.protocol === 'http:') && u.origin === s)
                out.add(s);
        }
        catch {
            /* not an origin */
        }
    }
    return out;
}
let cached = null;
/** WEB_ORIGINS from the environment (re-parsed only when the variable changes). */
function webOrigins() {
    const raw = process.env.WEB_ORIGINS;
    if (!cached || cached.raw !== raw)
        cached = { raw, set: parseWebOrigins(raw) };
    return cached.set;
}
function isWebOrigin(origin) {
    return !!origin && webOrigins().has(origin);
}
const METHODS = ['GET', 'POST', 'PATCH', 'DELETE'];
const HEADERS = ['Content-Type', 'Authorization', 'Accept', 'Last-Event-ID'];
/**
 * Per-request CORS options. WEB_ORIGINS: credentials. Other allowed origins
 * (CORS_ORIGINS, the link page, Electron's "null"): no credentials, so a
 * browser never sends the cookie from them. Anything else: no CORS headers.
 */
function corsOptionsFor(origin, allowed, web = webOrigins()) {
    const base = { methods: METHODS, allowedHeaders: HEADERS };
    if (!origin)
        return { ...base, origin: false };
    // 8b review: browsers cache the preflight for 10 min (default 5 s).
    if (web.has(origin))
        return { ...base, origin: true, credentials: true, maxAge: 600 };
    if (origin === 'null' || allowed.some((o) => o === origin || matchesWildcard(o, origin))) {
        return { ...base, origin: true, credentials: false };
    }
    return { ...base, origin: false };
}
function matchesWildcard(pattern, value) {
    if (!pattern.includes('*'))
        return false;
    const escaped = pattern.replace(/[.+?^${}()|[\]\\]/g, '\\$&').replace(/\*/g, '.*');
    return new RegExp('^' + escaped + '$').test(value);
}
//# sourceMappingURL=web-origins.js.map