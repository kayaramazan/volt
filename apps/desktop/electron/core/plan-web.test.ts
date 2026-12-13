import { describe, expect, it, vi } from 'vitest';

import { isWebAppUrl, openAccountWeb, voltIpcError, webOrigin } from './plan-web';

const WEB = 'https://volt.dev';
const deps = (res: Response | Error) => {
  const opened: string[] = [];
  return {
    opened,
    d: {
      authedFetch: vi.fn(async () => {
        if (res instanceof Error) throw res;
        return res;
      }),
      openExternal: (u: string) => void opened.push(u),
      webOrigin: WEB,
    },
  };
};

describe('openAccountWeb (F8-07 handoff)', () => {
  it('opens the one-time link the backend returns', async () => {
    const url = `${WEB}/account/handoff/?token=t&to=%2Faccount%2Fbilling%2F`;
    const { opened, d } = deps(Response.json({ url, expiresInSeconds: 60 }));
    expect(await openAccountWeb('/account/billing/', d)).toEqual({ handoff: true });
    expect(opened).toEqual([url]);
    expect(d.authedFetch).toHaveBeenCalledWith('/api/auth/web-handoff', { method: 'POST', body: '{"to":"/account/billing/"}' });
  });

  it('server refuses (old server, 429): opens the plain account page', async () => {
    const { opened, d } = deps(new Response('{}', { status: 404 }));
    expect(await openAccountWeb('/account/billing/', d)).toEqual({ handoff: false });
    expect(opened).toEqual([`${WEB}/account/billing/`]);
  });

  it('never opens a link outside the web app', async () => {
    const { opened, d } = deps(Response.json({ url: 'file:///etc/passwd' }));
    await openAccountWeb('/account/', d);
    expect(opened).toEqual([`${WEB}/account/`]);
    expect(isWebAppUrl('https://evil.example/account/', WEB)).toBe(false);
  });

  it('a network failure is reported, nothing opens', async () => {
    const { opened, d } = deps(Object.assign(new Error('fetch failed'), { code: 'ECONNREFUSED' }));
    await expect(openAccountWeb('/account/', d)).rejects.toThrow('fetch failed');
    expect(opened).toEqual([]);
  });

  it('the plain account page keeps the site base path', async () => {
    const { opened, d } = deps(new Response('{}', { status: 404 }));
    await openAccountWeb('/account/', { ...d, webOrigin: 'https://example.github.io/app/' });
    expect(opened).toEqual(['https://example.github.io/app/account/']);
  });

  it('web origin per build, overridable', () => {
    expect(webOrigin(true)).toBe('https://kayaramazan.github.io/volt');
    expect(webOrigin(false)).toBe('http://localhost:3000');
  });

  it('IPC errors carry the code and plan details as text', () => {
    const e = Object.assign(new Error('Your plan allows 3 workspaces.'), { code: 'PLAN_LIMIT_EXCEEDED', details: { limit: 'workspaces', max: 3 } });
    expect(voltIpcError(e).message).toBe('VOLT_ERR:PLAN_LIMIT_EXCEEDED|Your plan allows 3 workspaces.\nVOLT_DETAILS:{"limit":"workspaces","max":3}');
    const plain = new Error('x');
    expect(voltIpcError(plain)).toBe(plain);
  });
});
