import { describe, expect, it } from 'vitest';
import { CookieJar, domainMatches, parseSetCookie, pathMatches } from './cookies';

const u = (s: string) => new URL(s);
const NOW = 1_800_000_000_000;

describe('parseSetCookie', () => {
  it('host-only cookie with the default path of the request', () => {
    expect(parseSetCookie('sid=abc', u('https://api.test/v1/login'), NOW)).toMatchObject({
      name: 'sid', value: 'abc', domain: 'api.test', hostOnly: true, path: '/v1', secure: false, expiresAt: null,
    });
  });
  it('attributes: Domain, Path, Secure, HttpOnly, Max-Age over Expires', () => {
    const c = parseSetCookie('t="x=y"; Domain=.test.io; Path=/a; Secure; HttpOnly; Max-Age=60; Expires=Wed, 01 Jan 2020 00:00:00 GMT', u('https://api.test.io/'), NOW)!;
    expect(c).toMatchObject({ value: 'x=y', domain: 'test.io', hostOnly: false, path: '/a', secure: true, httpOnly: true, expiresAt: NOW + 60_000 });
  });
  it('rejects a foreign or top-level Domain, a nameless cookie and Secure over http', () => {
    expect(parseSetCookie('a=1; Domain=evil.com', u('https://api.test.io/'), NOW)).toBeNull();
    expect(parseSetCookie('a=1; Domain=io', u('https://api.test.io/'), NOW)).toBeNull();
    expect(parseSetCookie('=1', u('https://api.test.io/'), NOW)).toBeNull();
    expect(parseSetCookie('a=1; Secure', u('http://api.test.io/'), NOW)).toBeNull();
    expect(parseSetCookie('a=1; Secure', u('http://localhost:3000/'), NOW)).not.toBeNull();
  });
});

describe('matching rules', () => {
  it('domain', () => {
    expect(domainMatches('api.test.io', { domain: 'test.io', hostOnly: false })).toBe(true);
    expect(domainMatches('api.test.io', { domain: 'test.io', hostOnly: true })).toBe(false);
    expect(domainMatches('nottest.io', { domain: 'test.io', hostOnly: false })).toBe(false);
    expect(domainMatches('10.0.0.1', { domain: '0.0.1', hostOnly: false })).toBe(false);
  });
  it('path', () => {
    expect(pathMatches('/a/b', '/a')).toBe(true);
    expect(pathMatches('/ab', '/a')).toBe(false);
    expect(pathMatches('/a', '/a/')).toBe(false);
    expect(pathMatches('/x', '/')).toBe(true);
  });
});

describe('CookieJar', () => {
  it('stores, sends, replaces and deletes', () => {
    let changes = 0;
    const jar = new CookieJar([], () => changes++);
    jar.setFromResponse(u('https://api.test.io/login'), ['sid=1; Path=/', 'pref=dark; Domain=test.io; Path=/'], NOW);
    expect(jar.cookieHeader(u('https://api.test.io/me'), undefined, NOW)).toBe('sid=1; pref=dark');
    expect(jar.cookieHeader(u('https://www.test.io/'), undefined, NOW)).toBe('pref=dark');
    expect(jar.cookieHeader(u('https://other.io/'), undefined, NOW)).toBeNull();
    jar.setFromResponse(u('https://api.test.io/login'), ['sid=2; Path=/'], NOW + 1);
    expect(jar.cookieHeader(u('https://api.test.io/me'), undefined, NOW + 2)).toBe('sid=2; pref=dark');
    jar.setFromResponse(u('https://api.test.io/logout'), ['sid=; Path=/; Max-Age=0'], NOW + 3);
    expect(jar.cookieHeader(u('https://api.test.io/me'), undefined, NOW + 4)).toBe('pref=dark');
    expect(changes).toBe(3);
  });
  it('a cookie typed on the request wins over the jar', () => {
    const jar = new CookieJar();
    jar.setFromResponse(u('https://a.test.io/'), ['sid=jar; Path=/', 'x=1; Path=/'], NOW);
    expect(jar.cookieHeader(u('https://a.test.io/'), 'sid=mine', NOW)).toBe('sid=mine; x=1');
  });
  it('expiry, Secure and path ordering', () => {
    const jar = new CookieJar();
    jar.setFromResponse(u('https://a.test.io/'), ['s=1; Path=/; Secure', 'short=1; Path=/; Max-Age=10', 'deep=1; Path=/a/b'], NOW);
    expect(jar.cookieHeader(u('http://a.test.io/a/b/c'), undefined, NOW)).toBe('deep=1; short=1');
    expect(jar.cookieHeader(u('https://a.test.io/a/b/c'), undefined, NOW + 11_000)).toBe('deep=1; s=1');
    expect(jar.all(NOW + 11_000)).toHaveLength(2);
  });
  it('remove and clear', () => {
    const jar = new CookieJar();
    jar.setFromResponse(u('https://a.test.io/'), ['a=1; Path=/', 'b=1; Path=/'], NOW);
    expect(jar.remove({ domain: 'a.test.io', name: 'a' })).toBe(1);
    expect(jar.all(NOW).map((c) => c.name)).toEqual(['b']);
    jar.clear();
    expect(jar.all(NOW)).toEqual([]);
  });
  it('ignores malformed stored rows', () => {
    expect(new CookieJar([null as never, { name: 'a' } as never]).all()).toEqual([]);
  });
});
