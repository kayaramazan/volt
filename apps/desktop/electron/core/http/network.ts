// Desktop network settings: the proxy (off / system / custom) and the cookie
// jar. Device-only: stored in app_state, never synced. The proxy password
// lives in the OS keychain.

import { session } from 'electron';

import { deleteSecret, getSecret, setSecret } from '../auth/keychain';
import { getState, setState } from '../db/queries';

import { CookieJar, type StoredCookie } from './cookies';
import type { ProxyTarget } from './engine-core';
import {
  DEFAULT_PROXY_SETTINGS,
  bypassesProxy,
  normalizeProxyUrl,
  parseResolvedProxy,
  proxyToken,
  type ProxyMode,
  type ProxySettings,
} from './proxy';

const SETTINGS_KEY = 'settings.network';
const JAR_KEY = 'cookies.jar';
const PASSWORD_ACCOUNT = 'proxy-password';

export interface NetworkSettings {
  proxy: ProxySettings;
  /** Keep cookies from responses and send them on later requests. */
  cookiesEnabled: boolean;
}

let cached: NetworkSettings | null = null;

export function getNetworkSettings(): NetworkSettings {
  if (cached) return cached;
  let stored: Partial<NetworkSettings> & { proxy?: Partial<ProxySettings> } = {};
  try {
    stored = JSON.parse(getState(SETTINGS_KEY) ?? '{}') ?? {};
  } catch {
    stored = {};
  }
  const mode = stored.proxy?.mode;
  cached = {
    proxy: {
      mode: mode === 'off' || mode === 'system' || mode === 'custom' ? mode : DEFAULT_PROXY_SETTINGS.mode,
      url: typeof stored.proxy?.url === 'string' ? stored.proxy.url : '',
      username: typeof stored.proxy?.username === 'string' ? stored.proxy.username : '',
      bypass: typeof stored.proxy?.bypass === 'string' ? stored.proxy.bypass : DEFAULT_PROXY_SETTINGS.bypass,
    },
    cookiesEnabled: stored.cookiesEnabled !== false,
  };
  return cached;
}

// undefined = not read from the keychain yet.
let password: string | null | undefined;
async function proxyPassword(): Promise<string | null> {
  if (password === undefined) password = await getSecret(PASSWORD_ACCOUNT).catch(() => null);
  return password;
}

export async function hasProxyPassword(): Promise<boolean> {
  return !!(await proxyPassword());
}

/**
 * Save the settings. `proxyPassword`: a string replaces the stored password,
 * null removes it, undefined keeps it. Throws with a message for the user.
 */
export async function setNetworkSettings(input: {
  proxy: { mode: ProxyMode; url: string; username: string; bypass: string };
  cookiesEnabled: boolean;
  proxyPassword?: string | null;
}): Promise<NetworkSettings> {
  const url = input.proxy.url.trim();
  if (input.proxy.mode === 'custom' && !normalizeProxyUrl(url)) {
    throw new Error('Enter the proxy as host:port or an http(s):// URL.');
  }
  const next: NetworkSettings = {
    proxy: {
      mode: input.proxy.mode,
      url: url ? (normalizeProxyUrl(url) ?? url) : '',
      username: input.proxy.username.trim(),
      bypass: input.proxy.bypass.trim(),
    },
    cookiesEnabled: input.cookiesEnabled,
  };
  if (input.proxyPassword !== undefined) {
    if (input.proxyPassword) await setSecret(PASSWORD_ACCOUNT, input.proxyPassword);
    else await deleteSecret(PASSWORD_ACCOUNT).catch(() => {});
    password = input.proxyPassword || null;
  }
  setState(SETTINGS_KEY, JSON.stringify(next));
  cached = next;
  return next;
}

/** Engine hook: the proxy for one request, by the user's setting. */
export async function proxyFor(url: URL): Promise<ProxyTarget | null> {
  const { proxy } = getNetworkSettings();
  if (proxy.mode === 'off') return null;
  if (proxy.mode === 'custom') {
    const uri = normalizeProxyUrl(proxy.url);
    if (!uri || bypassesProxy(url, proxy.bypass)) return null;
    return { uri, token: proxyToken(proxy.username, await proxyPassword()) };
  }
  // System: the OS proxy settings (and PAC file), as Chromium resolves them.
  // Its own bypass rules (localhost, the system's exceptions) are applied.
  try {
    const uri = parseResolvedProxy(await session.defaultSession.resolveProxy(url.toString()));
    return uri ? { uri } : null;
  } catch {
    return null;
  }
}

// ─────────────────────────────────────────────────────────
// Cookie jar
// ─────────────────────────────────────────────────────────

let jar: CookieJar | null = null;
let saveTimer: ReturnType<typeof setTimeout> | null = null;

function saveJar() {
  if (saveTimer) clearTimeout(saveTimer);
  saveTimer = null;
  if (!jar) return;
  try {
    setState(JAR_KEY, JSON.stringify(jar.all()));
  } catch (e) {
    console.error('[cookies] could not save the jar:', e);
  }
}

/** The jar itself, for the cookie manager (also when sending cookies is off). */
export function storedJar(): CookieJar {
  if (!jar) {
    let initial: StoredCookie[] = [];
    try {
      const parsed = JSON.parse(getState(JAR_KEY) ?? '[]');
      if (Array.isArray(parsed)) initial = parsed as StoredCookie[];
    } catch {
      initial = [];
    }
    // Many responses can set cookies in a burst (a runner): write once.
    jar = new CookieJar(initial, () => {
      if (!saveTimer) saveTimer = setTimeout(saveJar, 400);
    });
  }
  return jar;
}

/** Engine hook: null when the user turned cookies off. */
export function cookieJar(): CookieJar | null {
  return getNetworkSettings().cookiesEnabled ? storedJar() : null;
}

/** Write a pending change now (app quit). */
export function flushCookies(): void {
  if (saveTimer) saveJar();
}
