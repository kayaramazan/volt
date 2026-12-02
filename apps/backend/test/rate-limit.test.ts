import { describe, it, expect } from 'vitest';
import { FixedWindowLimiter } from '../src/common/rate-limit';

describe('FixedWindowLimiter', () => {
  const clock = () => {
    let t = 1_000_000;
    return { now: () => t, advance: (ms: number) => (t += ms) };
  };

  it('allows max hits per window, then limits until the window resets', () => {
    const c = clock();
    const l = new FixedWindowLimiter({ max: 3, windowMs: 1000, now: c.now });
    expect([l.hit('a'), l.hit('a'), l.hit('a')].every((r) => r.allowed)).toBe(true);
    const r = l.hit('a');
    expect(r.allowed).toBe(false);
    expect(r.retryAfterMs).toBe(1000);
    expect(l.isLimited('a')).toBe(true);
    expect(l.isLimited('b')).toBe(false);
    c.advance(1000);
    expect(l.isLimited('a')).toBe(false);
    expect(l.hit('a').allowed).toBe(true);
  });

  it('lockOnLimit: locked for a full window from the hit that reached max', () => {
    const c = clock();
    const l = new FixedWindowLimiter({ max: 5, windowMs: 15 * 60_000, lockOnLimit: true, now: c.now });
    l.hit('k');
    c.advance(14 * 60_000);
    for (let i = 0; i < 4; i++) l.hit('k'); // 5th failure at t=14min
    expect(l.isLimited('k')).toBe(true);
    c.advance(2 * 60_000); // t=16min: a plain window would have reset at 15
    expect(l.isLimited('k')).toBe(true);
    c.advance(12 * 60_000); // t=28min: still inside 15 min of the 5th failure
    expect(l.isLimited('k')).toBe(true);
    l.hit('k'); // counted hit during the lock re-locks
    c.advance(14 * 60_000);
    expect(l.isLimited('k')).toBe(true);
    c.advance(60_000);
    expect(l.isLimited('k')).toBe(false);
  });

  it('isLimited does not count a hit', () => {
    const l = new FixedWindowLimiter({ max: 1, windowMs: 1000 });
    for (let i = 0; i < 5; i++) expect(l.isLimited('k')).toBe(false);
    expect(l.hit('k').allowed).toBe(true);
    expect(l.isLimited('k')).toBe(true);
  });

  it('reset clears a key', () => {
    const l = new FixedWindowLimiter({ max: 1, windowMs: 60_000 });
    l.hit('k');
    expect(l.isLimited('k')).toBe(true);
    l.reset('k');
    expect(l.isLimited('k')).toBe(false);
    expect(l.size).toBe(0);
  });

  it('drops expired entries when touched', () => {
    const c = clock();
    const l = new FixedWindowLimiter({ max: 1, windowMs: 100, now: c.now });
    l.hit('k');
    c.advance(100);
    l.isLimited('k');
    expect(l.size).toBe(0);
  });

  it('a flood of fresh keys never evicts a limited key; all-limited evicts the oldest', () => {
    const l = new FixedWindowLimiter({ max: 2, windowMs: 60_000, maxKeys: 4 });
    l.hit('victim');
    l.hit('victim');
    for (let i = 0; i < 1000; i++) l.hit(`flood-${i}`);
    expect(l.isLimited('victim')).toBe(true);
    expect(l.size).toBe(4);
    const all = new FixedWindowLimiter({ max: 1, windowMs: 60_000, maxKeys: 2 });
    all.hit('a');
    all.hit('b');
    all.hit('c'); // every key limited -> oldest (a) goes
    expect(all.isLimited('a')).toBe(false);
    expect(all.isLimited('b')).toBe(true);
    expect(all.size).toBe(2);
  });

  it('never holds more than maxKeys: sweeps expired first, then evicts oldest unlimited', () => {
    const c = clock();
    const l = new FixedWindowLimiter({ max: 1, windowMs: 100, maxKeys: 3, now: c.now });
    l.hit('old1');
    l.hit('old2');
    c.advance(100); // old1, old2 expired
    l.hit('live1');
    l.hit('new'); // full -> sweep removes old1/old2, live1 stays
    expect(l.size).toBe(2);
    expect(l.isLimited('live1')).toBe(true);
    l.hit('n2');
    l.hit('n3'); // full of live keys -> evicts the oldest (live1)
    expect(l.size).toBe(3);
    expect(l.isLimited('live1')).toBe(false);
    expect(l.isLimited('n3')).toBe(true);
    for (let i = 0; i < 1000; i++) l.hit(`flood-${i}`);
    expect(l.size).toBe(3);
  });

  it('uses no timers', () => {
    const before = process.getActiveResourcesInfo().filter((r) => r === 'Timeout').length;
    const l = new FixedWindowLimiter({ max: 1, windowMs: 60_000 });
    for (let i = 0; i < 100; i++) l.hit(String(i));
    const after = process.getActiveResourcesInfo().filter((r) => r === 'Timeout').length;
    expect(after).toBe(before);
  });
});
