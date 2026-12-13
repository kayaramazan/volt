// Phase 8b review: deployment rules for the web session cookie and the
// client IP. Pure functions of the environment, so they are unit-tested and
// evaluated once at startup (no timers).
import { publicUrlFromEnv } from '../mail/mail.service';
import { parseWebOrigins } from './web-origins';

/**
 * `Secure` on the session cookie. Rule: Secure when any WEB_ORIGINS entry is
 * https, or the API's PUBLIC_URL is https, or NODE_ENV is production (never
 * weaker than before). A local dev setup on plain http (localhost web and
 * API, NODE_ENV unset) gets a non-Secure cookie so http sign-in still works.
 */
export function sessionCookieSecure(env: NodeJS.ProcessEnv): boolean {
  const httpsWeb = [...parseWebOrigins(env.WEB_ORIGINS)].some((o) => o.startsWith('https:'));
  const httpsApi = publicUrlFromEnv(env).startsWith('https:');
  return httpsWeb || httpsApi || env.NODE_ENV === 'production';
}

/**
 * Express `trust proxy` hop count: TRUST_PROXY_HOPS (default 1 = nginx only).
 * Set it to the number of proxies in front of the backend (e.g. 2 with a CDN
 * in front of nginx) so `req.ip`, and every per-IP limit, sees the client.
 */
export function trustProxyHops(env: NodeJS.ProcessEnv): number {
  const raw = env.TRUST_PROXY_HOPS?.trim();
  if (!raw) return 1;
  const n = Number(raw);
  return Number.isInteger(n) && n >= 0 && n <= 10 ? n : 1;
}

/**
 * Public suffixes with two labels (8b second pass): country second levels,
 * and shared hosting where every customer subdomain is its own site. A small
 * built-in list, not the full PSL; anything else counts as a one-label suffix.
 */
const TWO_LABEL_SUFFIXES: ReadonlySet<string> = new Set([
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
export function siteOf(host: string): string {
  const h = host.toLowerCase().replace(/\.$/, '');
  if (h === 'localhost' || /^[\d.]+$/.test(h) || h.includes(':')) return h;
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
export function sameSiteWarnings(env: NodeJS.ProcessEnv): string[] {
  const out: string[] = [];
  let api: URL;
  try {
    api = new URL(publicUrlFromEnv(env));
  } catch {
    return [`PUBLIC_URL is not a URL; the web session cookie layout cannot be checked.`];
  }
  for (const origin of parseWebOrigins(env.WEB_ORIGINS)) {
    const web = new URL(origin);
    if (env.NODE_ENV === 'production' && web.protocol === 'http:') {
      out.push(`WEB_ORIGINS entry ${origin} is http in production; the Secure session cookie is never sent over it.`);
    }
    if (siteOf(web.hostname) !== siteOf(api.hostname) || web.protocol !== api.protocol) {
      out.push(
        `WEB_ORIGINS entry ${origin} is not same-site with the API (${api.origin}); the SameSite=Lax session cookie will not be sent and web sign-in will fail. Serve both under one registrable domain and scheme (e.g. https://volt.dev and https://api.volt.dev).`,
      );
    }
  }
  return out;
}

const POLAR_PRODUCT_VARS = [
  'POLAR_PRODUCT_PRO_MONTHLY',
  'POLAR_PRODUCT_PRO_YEARLY',
  'POLAR_PRODUCT_BUSINESS_MONTHLY',
  'POLAR_PRODUCT_BUSINESS_YEARLY',
] as const;

/**
 * What is missing for billing to work end to end, once POLAR_ACCESS_TOKEN
 * turns it on. Empty when billing is off or fully configured. Each entry
 * names the setting and what breaks without it.
 */
export function billingWarnings(env: NodeJS.ProcessEnv): string[] {
  if (!env.POLAR_ACCESS_TOKEN) return [];
  const out: string[] = [];
  if (!env.POLAR_WEBHOOK_SECRET) {
    out.push('POLAR_WEBHOOK_SECRET is not set: Polar webhooks are refused (503), so renewals, cancellations and failed payments are not picked up.');
  }
  const missing = POLAR_PRODUCT_VARS.filter((k) => !env[k]?.trim());
  if (missing.length > 0) {
    out.push(`${missing.join(', ')} not set: checkout for those plans fails.`);
  }
  if (!env.WEB_APP_URL && parseWebOrigins(env.WEB_ORIGINS).size === 0) {
    out.push('Neither WEB_APP_URL nor WEB_ORIGINS is set: checkout and the billing portal cannot return to the web account area.');
  }
  if (env.NODE_ENV === 'production' && env.POLAR_SERVER === 'sandbox') {
    out.push('POLAR_SERVER=sandbox in production: checkouts use the Polar sandbox and no real payment is taken.');
  }
  return out;
}
