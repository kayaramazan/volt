"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.sessionCookieSecure = sessionCookieSecure;
exports.trustProxyHops = trustProxyHops;
exports.siteOf = siteOf;
exports.sameSiteWarnings = sameSiteWarnings;
// Phase 8b review: deployment rules for the web session cookie and the
// client IP. Pure functions of the environment, so they are unit-tested and
// evaluated once at startup (no timers).
const mail_service_1 = require("../mail/mail.service");
const web_origins_1 = require("./web-origins");
/**
 * `Secure` on the session cookie. Rule: Secure when any WEB_ORIGINS entry is
 * https, or the API's PUBLIC_URL is https, or NODE_ENV is production (never
 * weaker than before). A local dev setup on plain http (localhost web and
 * API, NODE_ENV unset) gets a non-Secure cookie so http sign-in still works.
 */
function sessionCookieSecure(env) {
    const httpsWeb = [...(0, web_origins_1.parseWebOrigins)(env.WEB_ORIGINS)].some((o) => o.startsWith('https:'));
    const httpsApi = (0, mail_service_1.publicUrlFromEnv)(env).startsWith('https:');
    return httpsWeb || httpsApi || env.NODE_ENV === 'production';
}
/**
 * Express `trust proxy` hop count: TRUST_PROXY_HOPS (default 1 = nginx only).
 * Set it to the number of proxies in front of the backend (e.g. 2 with a CDN
 * in front of nginx) so `req.ip`, and every per-IP limit, sees the client.
 */
function trustProxyHops(env) {
    const raw = env.TRUST_PROXY_HOPS?.trim();
    if (!raw)
        return 1;
    const n = Number(raw);
    return Number.isInteger(n) && n >= 0 && n <= 10 ? n : 1;
}
/**
 * Public suffixes with two labels (8b second pass): country second levels,
 * and shared hosting where every customer subdomain is its own site. A small
 * built-in list, not the full PSL; anything else counts as a one-label suffix.
 */
const TWO_LABEL_SUFFIXES = new Set([
    // country second levels
    'co.uk', 'org.uk', 'ac.uk', 'gov.uk', 'me.uk', 'ltd.uk', 'plc.uk',
    'com.au', 'net.au', 'org.au', 'edu.au', 'gov.au',
    'com.tr', 'net.tr', 'org.tr', 'gen.tr', 'web.tr', 'biz.tr', 'edu.tr', 'gov.tr',
    'co.jp', 'ne.jp', 'or.jp', 'ac.jp', 'go.jp',
    'co.nz', 'org.nz', 'net.nz',
    'com.br', 'net.br', 'org.br',
    'co.in', 'net.in', 'org.in', 'firm.in',
    'co.za', 'org.za',
    'com.cn', 'net.cn', 'org.cn',
    'com.mx', 'com.ar', 'com.sg', 'com.hk', 'com.tw', 'co.kr', 'co.il', 'com.my', 'co.id',
    // shared hosting: each customer subdomain is a separate site
    'onrender.com', 'pages.dev', 'vercel.app', 'netlify.app', 'fly.dev', 'herokuapp.com',
    'github.io', 'workers.dev', 'azurewebsites.net', 'web.app', 'firebaseapp.com',
]);
/** Registrable domain (eTLD+1) using the list above; localhost and IPs as-is. */
function siteOf(host) {
    const h = host.toLowerCase().replace(/\.$/, '');
    if (h === 'localhost' || /^[\d.]+$/.test(h) || h.includes(':'))
        return h;
    const labels = h.split('.');
    const take = labels.length >= 3 && TWO_LABEL_SUFFIXES.has(labels.slice(-2).join('.')) ? 3 : 2;
    return labels.slice(-take).join('.');
}
/**
 * Why the SameSite=Lax cookie would never reach the API from the web
 * account area: a WEB_ORIGINS entry on another site (registrable domain) or
 * scheme than the API's PUBLIC_URL, or plain http in production. Empty when
 * the layout works (https://volt.dev + https://api.volt.dev, or localhost).
 */
function sameSiteWarnings(env) {
    const out = [];
    let api;
    try {
        api = new URL((0, mail_service_1.publicUrlFromEnv)(env));
    }
    catch {
        return [`PUBLIC_URL is not a URL; the web session cookie layout cannot be checked.`];
    }
    for (const origin of (0, web_origins_1.parseWebOrigins)(env.WEB_ORIGINS)) {
        const web = new URL(origin);
        if (env.NODE_ENV === 'production' && web.protocol === 'http:') {
            out.push(`WEB_ORIGINS entry ${origin} is http in production; the Secure session cookie is never sent over it.`);
        }
        if (siteOf(web.hostname) !== siteOf(api.hostname) || web.protocol !== api.protocol) {
            out.push(`WEB_ORIGINS entry ${origin} is not same-site with the API (${api.origin}); the SameSite=Lax session cookie will not be sent and web sign-in will fail. Serve both under one registrable domain and scheme (e.g. https://volt.dev and https://api.volt.dev).`);
        }
    }
    return out;
}
//# sourceMappingURL=deploy-checks.js.map