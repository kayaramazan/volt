import { describe, expect, it } from 'vitest';
import { bypassesProxy, envProxyFor, normalizeProxyUrl, parseResolvedProxy, proxyToken } from './proxy';

const u = (s: string) => new URL(s);

describe('proxy helpers', () => {
  it('normalizes the proxy URL and drops credentials', () => {
    expect(normalizeProxyUrl('proxy.corp:8080')).toBe('http://proxy.corp:8080');
    expect(normalizeProxyUrl(' https://user:pw@proxy.corp:3128/x ')).toBe('https://proxy.corp:3128');
    expect(normalizeProxyUrl('socks5://proxy.corp:1080')).toBeNull();
    expect(normalizeProxyUrl('')).toBeNull();
  });
  it('bypass list: hosts, domains, ports and *', () => {
    const list = 'localhost, 127.0.0.1 ::1 .corp.test, *.intra.io api.test:8443';
    expect(bypassesProxy(u('http://localhost:3000/'), list)).toBe(true);
    expect(bypassesProxy(u('http://[::1]:3000/'), list)).toBe(true);
    expect(bypassesProxy(u('https://git.corp.test/'), list)).toBe(true);
    expect(bypassesProxy(u('https://corp.test/'), list)).toBe(true);
    expect(bypassesProxy(u('https://notcorp.test/'), list)).toBe(false);
    expect(bypassesProxy(u('https://a.intra.io/'), list)).toBe(true);
    expect(bypassesProxy(u('https://api.test:8443/'), list)).toBe(true);
    expect(bypassesProxy(u('https://api.test/'), list)).toBe(false);
    expect(bypassesProxy(u('https://example.com/'), '*')).toBe(true);
    expect(bypassesProxy(u('https://example.com/'), '')).toBe(false);
  });
  it('reads a PAC-style answer', () => {
    expect(parseResolvedProxy('DIRECT')).toBeNull();
    expect(parseResolvedProxy('PROXY 10.0.0.1:8080; DIRECT')).toBe('http://10.0.0.1:8080');
    expect(parseResolvedProxy('HTTPS secure.corp:443')).toBe('https://secure.corp:443');
    expect(parseResolvedProxy('SOCKS5 10.0.0.1:1080; PROXY 10.0.0.2:8080')).toBe('http://10.0.0.2:8080');
    expect(parseResolvedProxy('SOCKS5 10.0.0.1:1080')).toBeNull();
  });
  it('environment variables', () => {
    const env = { HTTPS_PROXY: 'http://bob:s%40crt@proxy.corp:8080', http_proxy: 'proxy.corp:3128', NO_PROXY: 'localhost,.corp.test' };
    expect(envProxyFor(u('https://api.example.com/'), env)).toEqual({ uri: 'http://proxy.corp:8080', token: proxyToken('bob', 's@crt') });
    expect(envProxyFor(u('http://api.example.com/'), env)).toEqual({ uri: 'http://proxy.corp:3128', token: undefined });
    expect(envProxyFor(u('https://git.corp.test/'), env)).toBeNull();
    expect(envProxyFor(u('https://api.example.com/'), {})).toBeNull();
  });
});
