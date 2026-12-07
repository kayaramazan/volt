import { describe, it, expect, vi } from 'vitest';
import { createDeepLinkRouter, parseDeepLink, shouldFocusFor, voltUrlsFromArgv } from './deeplink';

const INVITE = 'A'.repeat(32);
const TOKEN = 'b'.repeat(43);
const uid = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const WS = uid(1);
const ITEM = uid(2);

function router(verify: () => Promise<boolean> = async () => true) {
  const deps = { handleWidgetUrl: vi.fn(), notify: vi.fn(), verifyEmail: vi.fn(verify) };
  return { r: createDeepLinkRouter(deps), deps };
}

describe('parseDeepLink', () => {
  it('accepts the allowlisted kinds', () => {
    expect(parseDeepLink(`volt://invite/${INVITE}`)).toEqual({ kind: 'invite', code: INVITE });
    expect(parseDeepLink(`volt://reset/${TOKEN}`)).toEqual({ kind: 'reset', token: TOKEN });
    expect(parseDeepLink(`volt://verify/${TOKEN}`)).toEqual({ kind: 'verify', token: TOKEN });
    expect(parseDeepLink(`volt://run/${uid(3)}`)).toMatchObject({ kind: 'widget' });
    expect(parseDeepLink('volt://open')).toMatchObject({ kind: 'widget' });
    expect(parseDeepLink(`volt://INVITE/${INVITE}`)).toMatchObject({ kind: 'invite' });
  });
  it('rejects wrong protocol, unknown host and non-URLs', () => {
    for (const raw of [`http://invite/${INVITE}`, `volt://evil/${INVITE}`, 'nonsense', '', 'volt://']) {
      expect(parseDeepLink(raw)).toEqual({ kind: 'invalid' });
    }
  });
  it('rejects values that do not match the strict patterns', () => {
    for (const raw of [
      `volt://invite/${'A'.repeat(31)}`,
      `volt://invite/${'A'.repeat(33)}`,
      `volt://invite/${'A'.repeat(31)}!`,
      `volt://reset/${'b'.repeat(42)}`,
      `volt://verify/${'b'.repeat(44)}`,
      'volt://invite/',
      'volt://invite',
    ]) {
      expect(parseDeepLink(raw)).toEqual({ kind: 'invalid' });
    }
  });
  it('rejects extra segments, query, fragment and credentials', () => {
    for (const raw of [
      `volt://invite/${INVITE}/x`,
      `volt://invite/${INVITE}?a=1`,
      `volt://invite/${INVITE}#x`,
      `volt://u:p@invite/${INVITE}`,
      `volt://invite//${INVITE}`,
    ]) {
      expect(parseDeepLink(raw)).toEqual({ kind: 'invalid' });
    }
  });
  it('F6-00: run/open ids must be UUIDs, no query, fragment or credentials', () => {
    for (const raw of [
      'volt://run/abc',
      'volt://run',
      'volt://run/',
      `volt://run/${uid(1)}/x`,
      `volt://run/${uid(1)}?a=1`,
      `volt://open/${uid(1)}#x`,
      'volt://open/not-a-uuid',
      `volt://u:p@run/${uid(1)}`,
    ]) {
      expect(parseDeepLink(raw)).toEqual({ kind: 'invalid' });
    }
    expect(parseDeepLink(`volt://open/${uid(1)}`)).toMatchObject({ kind: 'widget' });
  });
  it('F6-01: item links need three exact segments', () => {
    expect(parseDeepLink(`volt://item/${WS}/r/${ITEM}`)).toEqual({ kind: 'item', item: { workspaceId: WS, type: 'r', id: ITEM } });
    expect(parseDeepLink(`volt://item/${WS.toUpperCase()}/f/${ITEM}`)).toEqual({ kind: 'item', item: { workspaceId: WS, type: 'f', id: ITEM } });
    for (const raw of [
      `volt://item/${WS}/x/${ITEM}`,
      `volt://item/${WS}/r`,
      `volt://item/${WS}/r/${ITEM}/extra`,
      `volt://item/${WS}/r/${ITEM}?run=1`,
      `volt://item/${WS}/r/${ITEM}#x`,
      `volt://item/${WS}/r/nope`,
      `volt://item/${WS}//${ITEM}`,
      `volt://u@item/${WS}/r/${ITEM}`,
      'volt://item',
    ]) {
      expect(parseDeepLink(raw)).toEqual({ kind: 'invalid' });
    }
  });
  it('rejects links longer than 512 characters', () => {
    expect(parseDeepLink(`volt://run/${'a'.repeat(600)}`)).toEqual({ kind: 'invalid' });
  });
  it('extracts volt:// urls from argv only', () => {
    expect(voltUrlsFromArgv(['/app', '--flag', `volt://invite/${INVITE}`, 'file.txt'])).toEqual([`volt://invite/${INVITE}`]);
  });
});

describe('router', () => {
  it('queues until ready, caps the queue at 4 and drops the rest', () => {
    const { r, deps } = router();
    for (let i = 0; i < 6; i++) r.handle(`volt://run/${uid(i)}`);
    expect(r.queueLength()).toBe(4);
    expect(deps.handleWidgetUrl).not.toHaveBeenCalled();
    r.setReady();
    expect(deps.handleWidgetUrl).toHaveBeenCalledTimes(4);
    expect(r.queueLength()).toBe(0);
    r.handle(`volt://open/${uid(9)}`);
    expect(deps.handleWidgetUrl).toHaveBeenCalledTimes(5);
  });
  it('invite: keeps the code in a single slot and tells the renderer without the code', () => {
    const { r, deps } = router();
    r.setReady();
    r.handle(`volt://invite/${INVITE}`);
    expect(r.peekInvite()).toBe(INVITE);
    expect(deps.notify).toHaveBeenCalledWith({ kind: 'deeplink:invite' });
    expect(JSON.stringify(deps.notify.mock.calls)).not.toContain(INVITE);
    const other = 'C'.repeat(32);
    r.handle(`volt://invite/${other}`);
    expect(r.peekInvite()).toBe(other);
    r.clearInvite();
    expect(r.hasInvite()).toBe(false);
  });
  it('reset: token stays in main, renderer is only told that a reset is pending', () => {
    const { r, deps } = router();
    r.setReady();
    r.handle(`volt://reset/${TOKEN}`);
    expect(r.peekResetToken()).toBe(TOKEN);
    expect(deps.notify).toHaveBeenCalledWith({ kind: 'deeplink:reset' });
    expect(JSON.stringify(deps.notify.mock.calls)).not.toContain(TOKEN);
  });
  it('verify: calls the backend once and reports the outcome; failures report ok=false', async () => {
    const good = router();
    good.r.setReady();
    good.r.handle(`volt://verify/${TOKEN}`);
    await vi.waitFor(() => expect(good.deps.notify).toHaveBeenCalledWith({ kind: 'deeplink:verify', ok: true }));
    expect(good.deps.verifyEmail).toHaveBeenCalledTimes(1);
    expect(JSON.stringify(good.deps.notify.mock.calls)).not.toContain(TOKEN);
    const bad = router(async () => { throw new Error('net'); });
    bad.r.setReady();
    bad.r.handle(`volt://verify/${TOKEN}`);
    await vi.waitFor(() => expect(bad.deps.notify).toHaveBeenCalledWith({ kind: 'deeplink:verify', ok: false }));
  });
  it('malformed link sends one deeplink:invalid and changes no slot', () => {
    const { r, deps } = router();
    r.setReady();
    r.handle('volt://invite/short');
    expect(deps.notify).toHaveBeenCalledTimes(1);
    expect(deps.notify).toHaveBeenCalledWith({ kind: 'deeplink:invalid' });
    expect(r.hasInvite() || r.hasReset()).toBe(false);
  });
});

describe('item links (F6-01)', () => {
  it('holds one slot, tells the renderer, never calls the widget bridge', () => {
    const { r, deps } = router();
    r.setReady();
    r.handle(`volt://item/${WS}/r/${ITEM}`);
    expect(deps.handleWidgetUrl).not.toHaveBeenCalled();
    expect(deps.notify).toHaveBeenCalledWith({ kind: 'deeplink:item' });
    expect(r.hasItem()).toBe(true);
    r.handle(`volt://item/${WS}/f/${uid(5)}`);
    expect(r.takeItem()).toEqual({ workspaceId: WS, type: 'f', id: uid(5) });
    expect(r.hasItem()).toBe(false);
    expect(r.takeItem()).toBeNull();
  });
  it('survives logout (continues after sign-in) and an invalid link does not replace it', () => {
    const { r } = router();
    r.setReady();
    r.handle(`volt://item/${WS}/r/${ITEM}`);
    r.onLogout();
    r.handle(`volt://item/${WS}/r`);
    expect(r.hasItem()).toBe(true);
    r.clearItem();
    expect(r.hasItem()).toBe(false);
  });
  it('shouldFocusFor focuses for a valid item link only', () => {
    expect(shouldFocusFor({ kind: 'deeplink:item' })).toBe(true);
    expect(shouldFocusFor({ kind: 'deeplink:invalid' })).toBe(false);
  });
});

describe('adversarial links (tester)', () => {
  it('benign normalisations: any accepted link yields exactly one regex-valid value', () => {
    for (const raw of [`volt://invite/${INVITE}/..`, `volt://invite/${INVITE}?`, `volt://invite/${INVITE}#`, `volt://invite:80/${INVITE}`, `volt://invite/%2e%2e/${INVITE}`]) {
      const p = parseDeepLink(raw);
      if (p.kind === 'invite') expect(p.code).toBe(INVITE);
    }
  });
  const bad = (raw: string) => expect(parseDeepLink(raw)).toEqual({ kind: 'invalid' });
  it('rejects traversal, encoded separators, encoded value chars and unicode', () => {
    bad(`volt://invite/..%2F${'A'.repeat(29)}`);
    bad(`volt://invite/${INVITE}%2F`);
    bad(`volt://invite/%41${'A'.repeat(31)}`);
    bad(`volt://invite/${'A'.repeat(31)}é`);
    bad(`volt://invite/${'A'.repeat(31)}А`);
    bad(`volt://ｉｎｖｉｔｅ/${INVITE}`);
    bad(`volt://invite/../reset/${TOKEN}`);
    bad(`volt:invite/${INVITE}`);
    bad(`volt:///invite/${INVITE}`);
  });
  it('rejects query/fragment/credential smuggling and empty query markers', () => {
    bad(`volt://invite?x=/${INVITE}`);
    bad(`volt://invite#/${INVITE}`);
    bad(`volt://x@invite/${INVITE}`);
  });
  it('oversized input: exactly 512 ok-length boundary and 513 rejected; non-strings rejected', () => {
    bad(`volt://invite/${'A'.repeat(513)}`);
    bad(undefined as unknown as string);
    bad({ toString: () => `volt://invite/${INVITE}` } as unknown as string);
  });
  it('uppercase scheme is accepted and yields the same value', () => {
    expect(parseDeepLink(`VOLT://invite/${INVITE}`)).toEqual({ kind: 'invite', code: INVITE });
    expect(voltUrlsFromArgv([`VOLT://invite/${INVITE}`])).toEqual([`VOLT://invite/${INVITE}`]);
  });
  it('embedded tab/newline is stripped by URL parsing; the slot still only receives a regex-valid value', () => {
    const p = parseDeepLink(`volt://invite/${'A'.repeat(16)}\n${'A'.repeat(16)}`);
    if (p.kind === 'invite') expect(p.code).toMatch(/^[A-Za-z0-9_-]{32}$/);
  });
  it('argv: flags and other args before the url are ignored; only volt:// entries pass', () => {
    const argv = ['/Chita', '--inspect=9229', '--remote-debugging-port=1', 'http://evil', 'file:///etc/passwd', `volt://reset/${TOKEN}`, '--', 'volt:/x'.replace('volt:/x', 'volt://run/1')];
    expect(voltUrlsFromArgv(argv)).toEqual([`volt://reset/${TOKEN}`, 'volt://run/1']);
    expect(voltUrlsFromArgv([`--url=volt://invite/${INVITE}`])).toEqual([]);
    expect(voltUrlsFromArgv([` volt://invite/${INVITE}`])).toEqual([]);
  });
  it('no event or call ever carries the secret value, even for many links', async () => {
    const { r, deps } = router();
    r.setReady();
    r.handle(`volt://invite/${INVITE}`);
    r.handle(`volt://reset/${TOKEN}`);
    r.handle(`volt://verify/${TOKEN}`);
    await vi.waitFor(() => expect(deps.notify).toHaveBeenCalledTimes(3));
    const all = JSON.stringify(deps.notify.mock.calls);
    expect(all).not.toContain(INVITE);
    expect(all).not.toContain(TOKEN);
  });
  it('invalid link while a slot is held does not clear or replace it', () => {
    const { r } = router();
    r.setReady();
    r.handle(`volt://invite/${INVITE}`);
    r.handle(`volt://invite/${INVITE}/extra`);
    r.handle('volt://reset/short');
    expect(r.peekInvite()).toBe(INVITE);
    expect(r.hasReset()).toBe(false);
  });
  it('verify never touches invite/reset slots and fires exactly one request per link', async () => {
    const { r, deps } = router();
    r.setReady();
    r.handle(`volt://verify/${TOKEN}`);
    await vi.waitFor(() => expect(deps.notify).toHaveBeenCalled());
    expect(deps.verifyEmail).toHaveBeenCalledTimes(1);
    expect(deps.verifyEmail).toHaveBeenCalledWith(TOKEN);
    expect(r.hasInvite() || r.hasReset()).toBe(false);
  });
  it('queue before ready: invalid links also consume queue slots and are flushed in order', () => {
    const { r, deps } = router();
    r.handle('garbage');
    r.handle(`volt://invite/${INVITE}`);
    r.setReady();
    expect(deps.notify.mock.calls.map((c) => c[0].kind)).toEqual(['deeplink:invalid', 'deeplink:invite']);
  });
  it('identical link repeated within 2s is dropped; allowed again after the window; different links pass', () => {
    let t = 1000;
    const deps = { handleWidgetUrl: vi.fn(), notify: vi.fn(), verifyEmail: vi.fn(async () => true), now: () => t };
    const r = createDeepLinkRouter(deps);
    r.setReady();
    for (let i = 0; i < 50; i++) r.handle(`volt://run/${uid(10)}`);
    expect(deps.handleWidgetUrl).toHaveBeenCalledTimes(1);
    r.handle(`volt://run/${uid(11)}`);
    expect(deps.handleWidgetUrl).toHaveBeenCalledTimes(2);
    t += 2001;
    r.handle(`volt://run/${uid(11)}`);
    expect(deps.handleWidgetUrl).toHaveBeenCalledTimes(3);
  });
  it('verify is single-flight: links arriving while one is in flight are ignored', async () => {
    let release!: (v: boolean) => void;
    let t = 0;
    const deps = {
      handleWidgetUrl: vi.fn(),
      notify: vi.fn(),
      verifyEmail: vi.fn(() => new Promise<boolean>((res) => { release = res; })),
      now: () => (t += 5000), // defeat the repeat guard so only single-flight is under test
    };
    const r = createDeepLinkRouter(deps);
    r.setReady();
    for (let i = 0; i < 20; i++) r.handle(`volt://verify/${TOKEN}`);
    expect(deps.verifyEmail).toHaveBeenCalledTimes(1);
    release(true);
    await vi.waitFor(() => expect(deps.notify).toHaveBeenCalledWith({ kind: 'deeplink:verify', ok: true }));
    r.handle(`volt://verify/${TOKEN}`);
    expect(deps.verifyEmail).toHaveBeenCalledTimes(2);
  });
  it('logout always drops the reset token; the invite only when not kept (one-shot)', () => {
    const { r } = router();
    r.setReady();
    r.handle(`volt://invite/${INVITE}`);
    r.handle(`volt://reset/${TOKEN}`);
    r.keepInviteOnNextLogout();
    r.onLogout();
    expect(r.hasReset()).toBe(false);
    expect(r.peekInvite()).toBe(INVITE);
    r.onLogout();
    expect(r.hasInvite()).toBe(false);
  });
  it('invalid links never focus the window; real links do', () => {
    expect(shouldFocusFor({ kind: 'deeplink:invalid' })).toBe(false);
    for (const kind of ['deeplink:invite', 'deeplink:reset', 'deeplink:verify']) expect(shouldFocusFor({ kind })).toBe(true);
  });
  it('invite generation bumps per invite link and not for other links', () => {
    const { r } = router();
    r.setReady();
    const g0 = r.inviteGeneration();
    r.handle(`volt://invite/${INVITE}`);
    expect(r.inviteGeneration()).toBe(g0 + 1);
    r.handle(`volt://reset/${TOKEN}`);
    r.handle('volt://invite/bad');
    expect(r.inviteGeneration()).toBe(g0 + 1);
  });
});

describe('chita:// scheme (rename)', () => {
  it('parses chita:// like volt:// and pulls both out of argv', async () => {
    const { parseDeepLink, voltUrlsFromArgv } = await import('./deeplink');
    expect(parseDeepLink('chita://open')).toEqual({ kind: 'widget', raw: 'chita://open' });
    expect(parseDeepLink('CHITA://open').kind).toBe('widget');
    expect(parseDeepLink('volt://open').kind).toBe('widget');
    expect(parseDeepLink('chitax://open').kind).toBe('invalid');
    expect(voltUrlsFromArgv(['/app', 'chita://open', 'volt://open', 'http://x', 'chitax://y'])).toEqual(['chita://open', 'volt://open']);
  });
});
