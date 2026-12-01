import { describe, expect, it } from 'vitest';

import { MAIN_BODY_CACHE_BYTES, MAIN_BODY_CACHE_ENTRIES } from '@volt/shared';

import { BodyLru, bodyCache, type CachedBody } from './body-cache';

const entry = (bytes: number): CachedBody => ({
  body: Buffer.alloc(bytes),
  tempFile: null,
  contentType: 'application/json',
  size: bytes,
});

describe('BodyLru', () => {
  it('uses the decision-note bounds for the shared instance', () => {
    expect(bodyCache.maxBytes).toBe(MAIN_BODY_CACHE_BYTES);
    expect(bodyCache.maxEntries).toBe(MAIN_BODY_CACHE_ENTRIES);
    expect(MAIN_BODY_CACHE_BYTES).toBe(32 * 1024 * 1024);
    expect(MAIN_BODY_CACHE_ENTRIES).toBe(20);
  });

  it('evicts the least recently used entry past the entry bound', () => {
    const c = new BodyLru(1_000, 3);
    c.set('a', entry(1));
    c.set('b', entry(1));
    c.set('c', entry(1));
    c.get('a'); // a is now most recent
    c.set('d', entry(1));
    expect(c.has('b')).toBe(false);
    expect([c.has('a'), c.has('c'), c.has('d')]).toEqual([true, true, true]);
    expect(c.size).toBe(3);
  });

  it('evicts oldest entries until the byte bound holds', () => {
    const c = new BodyLru(100, 50);
    c.set('a', entry(40));
    c.set('b', entry(40));
    c.set('c', entry(40));
    expect(c.has('a')).toBe(false);
    expect(c.totalBytes).toBe(80);
    c.set('d', entry(90));
    expect(c.size).toBe(1);
    expect(c.totalBytes).toBe(90);
  });

  it('never caches a body larger than the whole budget and keeps the rest', () => {
    const c = new BodyLru(100, 50);
    c.set('a', entry(10));
    c.set('huge', entry(101));
    expect(c.has('huge')).toBe(false);
    expect(c.has('a')).toBe(true);
    expect(c.totalBytes).toBe(10);
  });

  it('counts temp-file entries as zero bytes and keeps accounting on replace/delete/clear', () => {
    const c = new BodyLru(100, 50);
    c.set('t', { body: null, tempFile: '/tmp/x.bin', contentType: null, size: 50_000_000 });
    expect(c.totalBytes).toBe(0);
    c.set('a', entry(30));
    c.set('a', entry(20)); // replace
    expect(c.totalBytes).toBe(20);
    expect(c.delete('a')).toBe(true);
    expect(c.delete('a')).toBe(false);
    expect(c.totalBytes).toBe(0);
    c.set('b', entry(5));
    c.clear();
    expect(c.size).toBe(0);
    expect(c.totalBytes).toBe(0);
  });
});

describe('BodyLru functional additions (P-02)', () => {
  it('holds 32 MiB / 20 entries under a mixed-size random workload and never retains a dropped body', () => {
    const c = new BodyLru(MAIN_BODY_CACHE_BYTES, MAIN_BODY_CACHE_ENTRIES);
    let seed = 12345;
    const rnd = () => (seed = (seed * 1103515245 + 12345) & 0x7fffffff) / 0x7fffffff;
    const sizes = [10, 1_000, 100_000, 1_000_000, 5_000_000, 12_000_000, 31_000_000];
    const live = new Set<string>();
    for (let i = 0; i < 400; i++) {
      const id = `r${i}`;
      const op = rnd();
      if (op < 0.7) {
        c.set(id, entry(sizes[Math.floor(rnd() * sizes.length)]!));
      } else if (op < 0.85 && c.size) {
        c.get(`r${Math.floor(rnd() * i)}`);
      } else {
        c.delete(`r${Math.floor(rnd() * i)}`);
      }
      live.add(id);
      expect(c.totalBytes).toBeLessThanOrEqual(MAIN_BODY_CACHE_BYTES);
      expect(c.size).toBeLessThanOrEqual(MAIN_BODY_CACHE_ENTRIES);
    }
    // Accounting equals the real sum of held Buffers.
    let sum = 0;
    for (const id of live) {
      const e = c.get(id);
      if (e) sum += e.body!.length;
    }
    expect(sum).toBe(c.totalBytes);
  });

  it('a single body bigger than the budget is not cached and does not evict others; exactly the budget is', () => {
    const c = new BodyLru(MAIN_BODY_CACHE_BYTES, MAIN_BODY_CACHE_ENTRIES);
    c.set('small', entry(1000));
    c.set('huge', entry(MAIN_BODY_CACHE_BYTES + 1));
    expect(c.has('huge')).toBe(false);
    expect(c.has('small')).toBe(true);
    c.set('exact', entry(MAIN_BODY_CACHE_BYTES)); // fits only by evicting small
    expect(c.has('exact')).toBe(true);
    expect(c.has('small')).toBe(false);
    expect(c.totalBytes).toBe(MAIN_BODY_CACHE_BYTES);
    // Replacing an id with an over-budget body removes the old entry (no stale body).
    c.set('exact', entry(MAIN_BODY_CACHE_BYTES + 1));
    expect(c.has('exact')).toBe(false);
    expect(c.totalBytes).toBe(0);
  });

  it('21st entry evicts exactly the least recently used', () => {
    const c = new BodyLru(MAIN_BODY_CACHE_BYTES, MAIN_BODY_CACHE_ENTRIES);
    for (let i = 0; i < 20; i++) c.set(`e${i}`, entry(1));
    c.get('e0');
    c.set('e20', entry(1));
    expect(c.has('e1')).toBe(false);
    expect(c.has('e0')).toBe(true);
    expect(c.size).toBe(20);
  });
});
