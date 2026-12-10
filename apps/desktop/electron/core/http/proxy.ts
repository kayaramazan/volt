// Proxy selection. Pure and host-free: the desktop adds the system lookup
// (Electron's resolveProxy) and the keychain; the CLI uses the environment.

import type { ProxyTarget } from './engine-core';

export type ProxyMode = 'off' | 'system' | 'custom';

export interface ProxySettings {
  mode: ProxyMode;
  /** Custom mode: "http://proxy.corp:8080" (the scheme may be left out). */
  url: string;
  username: string;
  /** Custom mode: hosts that connect directly, comma or space separated. */
  bypass: string;
}

export const DEFAULT_PROXY_SETTINGS: ProxySettings = {
  mode: 'system',
  url: '',
  username: '',
  bypass: 'localhost, 127.0.0.1, ::1',
};

/** "proxy.corp:8080" → "http://proxy.corp:8080"; null when it is not an http(s) proxy URL. */
export function normalizeProxyUrl(input: string): string | null {
  const text = input.trim();
  if (!text) return null;
  try {
    const u = new URL(/^[a-z][a-z0-9+.-]*:\/\//i.test(text) ? text : `http://${text}`);
    if ((u.protocol !== 'http:' && u.protocol !== 'https:') || !u.hostname) return null;
    // Credentials belong in their own fields (and the keychain), not the URL.
    u.username = '';
    u.password = '';
    return u.origin;
  } catch {
    return null;
  }
}

/**
 * True when `host` is on the bypass list. Entries: an exact host, a domain
 * with its sub-domains (".corp.test", "*.corp.test" or "corp.test"), an
 * optional ":port", or "*" for everything.
 */
export function bypassesProxy(url: URL, list: string): boolean {
  const host = url.hostname.toLowerCase().replace(/^\[|\]$/g, '');
  const port = url.port || (url.protocol === 'https:' ? '443' : '80');
  for (const raw of list.split(/[\s,]+/)) {
    let entry = raw.trim().toLowerCase();
    if (!entry) continue;
    if (entry === '*') return true;
    // "host:port" (not an IPv6 literal, which has several colons).
    const colon = entry.lastIndexOf(':');
    if (colon > 0 && entry.indexOf(':') === colon) {
      if (entry.slice(colon + 1) !== port) continue;
      entry = entry.slice(0, colon);
    }
    entry = entry.replace(/^\[|\]$/g, '').replace(/^\*?\./, '');
    if (host === entry || host.endsWith(`.${entry}`)) return true;
  }
  return false;
}

export function proxyToken(username: string, password: string | null): string | undefined {
  if (!username) return undefined;
  return `Basic ${Buffer.from(`${username}:${password ?? ''}`).toString('base64')}`;
}

/**
 * First usable entry of a PAC-style answer such as "PROXY 10.0.0.1:8080;
 * DIRECT" (what Electron's session.resolveProxy returns). SOCKS proxies are
 * not supported and are skipped; "DIRECT" means no proxy.
 */
export function parseResolvedProxy(answer: string): string | null {
  for (const part of answer.split(';')) {
    const [kind, hostPort] = part.trim().split(/\s+/);
    if (!kind) continue;
    const k = kind.toUpperCase();
    if (k === 'DIRECT') return null;
    if ((k === 'PROXY' || k === 'HTTP') && hostPort) return `http://${hostPort}`;
    if (k === 'HTTPS' && hostPort) return `https://${hostPort}`;
  }
  return null;
}

/** The usual HTTPS_PROXY / HTTP_PROXY / ALL_PROXY / NO_PROXY variables. */
export function envProxyFor(url: URL, env: Record<string, string | undefined>): ProxyTarget | null {
  const get = (name: string) => env[name.toLowerCase()] || env[name.toUpperCase()] || '';
  if (bypassesProxy(url, get('NO_PROXY'))) return null;
  const raw = (url.protocol === 'https:' ? get('HTTPS_PROXY') : get('HTTP_PROXY')) || get('ALL_PROXY');
  if (!raw) return null;
  const uri = normalizeProxyUrl(raw);
  if (!uri) return null;
  let token: string | undefined;
  try {
    const u = new URL(/^[a-z][a-z0-9+.-]*:\/\//i.test(raw) ? raw : `http://${raw}`);
    if (u.username) token = proxyToken(decodeURIComponent(u.username), decodeURIComponent(u.password));
  } catch {
    /* no credentials */
  }
  return { uri, token };
}
