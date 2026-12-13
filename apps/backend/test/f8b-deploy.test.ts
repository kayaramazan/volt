// Phase 8b review (backend): cookie Secure rule, trust-proxy hops, same-site
// startup warnings, preflight caching, IPv6 /64 limiter keys, public-suffix
// aware same-site check. No DB (per-IP limits: f8b-ip-limits.test.ts).
import { describe, it, expect } from 'vitest';
import { billingWarnings, sameSiteWarnings, sessionCookieSecure, siteOf, trustProxyHops } from '../src/common/deploy-checks';
import { corsOptionsFor, parseWebOrigins } from '../src/common/web-origins';

describe('8b: session cookie Secure', () => {
  it('https web origin or API, or production; plain http localhost dev is not Secure', () => {
    expect(sessionCookieSecure({ WEB_ORIGINS: 'https://volt.dev', PUBLIC_URL: 'https://api.volt.dev' })).toBe(true);
    expect(sessionCookieSecure({ WEB_ORIGINS: 'https://volt.dev' })).toBe(true); // NODE_ENV forgotten
    expect(sessionCookieSecure({ PUBLIC_URL: 'https://api.volt.dev' })).toBe(true);
    expect(sessionCookieSecure({ NODE_ENV: 'production', WEB_ORIGINS: 'http://localhost:3100' })).toBe(true);
    expect(sessionCookieSecure({ WEB_ORIGINS: 'http://localhost:3100', PUBLIC_URL: 'http://localhost:4000' })).toBe(false);
    expect(sessionCookieSecure({})).toBe(false);
  });
});

describe('8b: trust proxy hops', () => {
  it('TRUST_PROXY_HOPS, default 1, invalid falls back to 1', () => {
    expect(trustProxyHops({})).toBe(1);
    expect(trustProxyHops({ TRUST_PROXY_HOPS: '2' })).toBe(2);
    expect(trustProxyHops({ TRUST_PROXY_HOPS: '0' })).toBe(0);
    for (const bad of ['x', '-1', '1.5', '99']) expect(trustProxyHops({ TRUST_PROXY_HOPS: bad })).toBe(1);
  });
});

describe('8b: same-site startup warnings', () => {
  it('none for volt.dev + api.volt.dev and for localhost dev', () => {
    expect(siteOf('api.volt.dev')).toBe('volt.dev');
    expect(sameSiteWarnings({ NODE_ENV: 'production', WEB_ORIGINS: 'https://volt.dev,https://www.volt.dev', PUBLIC_URL: 'https://api.volt.dev' })).toEqual([]);
    expect(sameSiteWarnings({ WEB_ORIGINS: 'http://localhost:3100', PUBLIC_URL: 'http://localhost:4000' })).toEqual([]);
    expect(sameSiteWarnings({ PUBLIC_URL: 'https://api.volt.dev' })).toEqual([]); // no web area configured
  });
  it('warns for another registrable domain, a scheme mismatch, and http in production', () => {
    expect(sameSiteWarnings({ WEB_ORIGINS: 'https://volt.dev', PUBLIC_URL: 'https://volt-api.fly.dev' })).toHaveLength(1);
    expect(sameSiteWarnings({ WEB_ORIGINS: 'http://volt.dev', PUBLIC_URL: 'https://api.volt.dev' })[0]).toMatch(/not same-site/);
    const prod = sameSiteWarnings({ NODE_ENV: 'production', WEB_ORIGINS: 'http://volt.dev', PUBLIC_URL: 'http://api.volt.dev' });
    expect(prod).toHaveLength(1);
    expect(prod[0]).toMatch(/http in production/);
  });
});

describe('8b: CORS preflight caching', () => {
  it('maxAge 600 on the credentialed web branch only', () => {
    const web = parseWebOrigins('https://volt.dev');
    expect(corsOptionsFor('https://volt.dev', [], web)).toMatchObject({ credentials: true, maxAge: 600 });
    expect(corsOptionsFor('null', [], web).maxAge).toBeUndefined();
  });
});

describe('8b second pass: IPv6 /64 limiter keys', async () => {
  const { ipKey } = await import('../src/common/rate-limit');
  it('IPv4 unchanged, IPv6 grouped by /64, mapped IPv4 as IPv4', () => {
    expect(ipKey('203.0.113.7')).toBe('203.0.113.7');
    expect(ipKey('2001:db8:1:2:aaaa::1')).toBe('2001:db8:1:2::/64');
    expect(ipKey('2001:0db8:0001:0002:ffff:ffff:ffff:ffff')).toBe('2001:db8:1:2::/64');
    expect(ipKey('2001:db8:1:3::1')).toBe('2001:db8:1:3::/64');
    expect(ipKey('::1')).toBe('0:0:0:0::/64');
    expect(ipKey('::ffff:198.51.100.4')).toBe('198.51.100.4');
    expect(ipKey('[2001:db8:1:2::5]')).toBe('2001:db8:1:2::/64');
  });
});

describe('8b second pass: public-suffix aware same-site check', () => {
  it('two-label country suffixes and shared hosting suffixes', () => {
    expect(siteOf('api.volt.co.uk')).toBe('volt.co.uk');
    expect(siteOf('volt.com.tr')).toBe('volt.com.tr');
    expect(siteOf('foo.onrender.com')).toBe('foo.onrender.com');
    expect(siteOf('api.volt.dev')).toBe('volt.dev');
    expect(sameSiteWarnings({ WEB_ORIGINS: 'https://volt.co.uk', PUBLIC_URL: 'https://api.volt.co.uk' })).toEqual([]);
    expect(sameSiteWarnings({ WEB_ORIGINS: 'https://acme.co.uk', PUBLIC_URL: 'https://api.other.co.uk' })).toHaveLength(1);
    for (const sfx of ['onrender.com', 'pages.dev', 'vercel.app', 'netlify.app', 'fly.dev', 'herokuapp.com', 'github.io', 'workers.dev', 'azurewebsites.net', 'web.app', 'firebaseapp.com']) {
      expect(sameSiteWarnings({ WEB_ORIGINS: `https://foo.${sfx}`, PUBLIC_URL: `https://bar.${sfx}` }), sfx).toHaveLength(1);
    }
  });
});

describe('billing settings check', () => {
  const full = {
    NODE_ENV: 'production',
    POLAR_ACCESS_TOKEN: 'polar_oat_x',
    POLAR_WEBHOOK_SECRET: 'whsec_x',
    POLAR_PRODUCT_PRO_MONTHLY: 'a',
    POLAR_PRODUCT_PRO_YEARLY: 'b',
    POLAR_PRODUCT_BUSINESS_MONTHLY: 'c',
    POLAR_PRODUCT_BUSINESS_YEARLY: 'd',
    WEB_APP_URL: 'https://example.com',
  };

  it('nothing to say when billing is off or complete', () => {
    expect(billingWarnings({})).toEqual([]);
    expect(billingWarnings({ POLAR_WEBHOOK_SECRET: 'whsec_x' })).toEqual([]);
    expect(billingWarnings(full)).toEqual([]);
    expect(billingWarnings({ ...full, WEB_APP_URL: undefined, WEB_ORIGINS: 'https://example.com' })).toEqual([]);
  });

  it('names each missing setting', () => {
    expect(billingWarnings({ ...full, POLAR_WEBHOOK_SECRET: '' })[0]).toMatch(/POLAR_WEBHOOK_SECRET/);
    const products = billingWarnings({ ...full, POLAR_PRODUCT_PRO_YEARLY: ' ', POLAR_PRODUCT_BUSINESS_MONTHLY: undefined });
    expect(products).toHaveLength(1);
    expect(products[0]).toMatch(/^POLAR_PRODUCT_PRO_YEARLY, POLAR_PRODUCT_BUSINESS_MONTHLY not set/);
    expect(billingWarnings({ ...full, WEB_APP_URL: undefined })[0]).toMatch(/WEB_APP_URL/);
    expect(billingWarnings({ POLAR_ACCESS_TOKEN: 'x' })).toHaveLength(3);
  });

  it('sandbox in production is called out, in development it is not', () => {
    expect(billingWarnings({ ...full, POLAR_SERVER: 'sandbox' })[0]).toMatch(/sandbox/);
    expect(billingWarnings({ ...full, NODE_ENV: 'development', POLAR_SERVER: 'sandbox' })).toEqual([]);
  });
});
