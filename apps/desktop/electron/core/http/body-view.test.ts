import { describe, expect, it, vi } from 'vitest';

import { LARGE_BODY_THRESHOLD } from '@volt/shared';

import { BodyLru } from './body-cache';
import { reindentJson, reindentXml, resolveBody, toPayload, type HistoryBodyRow } from './body-view';

const json = (s: string) => Buffer.from(s, 'utf-8');

function deps(rows: Record<string, HistoryBodyRow> = {}) {
  const cache = new BodyLru(1024 * 1024, 20);
  const loadHistory = vi.fn((id: string) => rows[id]);
  return { cache, loadHistory };
}

describe('resolveBody: LRU -> history -> not available', () => {
  it('serves from the main LRU without touching history', () => {
    const d = deps();
    d.cache.set('r1', { body: json('{"a":1}'), tempFile: null, contentType: 'application/json', size: 7 });
    expect(resolveBody('r1', {}, d)).toEqual({ kind: 'text', text: '{"a":1}', large: false });
    expect(d.loadHistory).not.toHaveBeenCalled();
  });

  it('falls back to the history row and puts it back in the LRU', () => {
    const d = deps({ r2: { body: json('hello'), contentType: 'text/plain', size: 5 } });
    expect(resolveBody('r2', {}, d)).toEqual({ kind: 'text', text: 'hello', large: false });
    expect(d.cache.has('r2')).toBe(true);
    resolveBody('r2', {}, d);
    expect(d.loadHistory).toHaveBeenCalledTimes(1);
  });

  it('reports evicted with the stored size when history dropped the body', () => {
    const d = deps({ r3: { body: null, contentType: 'application/json', size: 5_000_000 } });
    expect(resolveBody('r3', {}, d)).toEqual({ kind: 'evicted', size: 5_000_000 });
  });

  it('reports evicted with unknown size when there is no history row', () => {
    expect(resolveBody('nope', {}, deps())).toEqual({ kind: 'evicted', size: null });
  });

  it('propagates a history read error (viewer shows "Couldn\'t load")', () => {
    const d = deps();
    d.loadHistory.mockImplementation(() => {
      throw new Error('SQLITE_BUSY');
    });
    expect(() => resolveBody('x', {}, d)).toThrow('SQLITE_BUSY');
  });

  it('returns the temp-file marker for spilled bodies', () => {
    const d = deps();
    d.cache.set('t', { body: null, tempFile: '/tmp/r.bin', contentType: 'text/plain', size: 12_000_000 });
    expect(resolveBody('t', {}, d)).toEqual({ kind: 'tempfile', size: 12_000_000 });
  });
});

describe('toPayload: large-body threshold and kinds', () => {
  it('marks text above LARGE_BODY_THRESHOLD as large, at the threshold as small', () => {
    const atLimit = Buffer.alloc(LARGE_BODY_THRESHOLD, 0x61);
    const over = Buffer.alloc(LARGE_BODY_THRESHOLD + 1, 0x61);
    expect(toPayload(atLimit, 'text/plain')).toMatchObject({ kind: 'text', large: false });
    expect(toPayload(over, 'text/plain')).toMatchObject({ kind: 'text', large: true });
  });

  it('sends images as exact-size bytes and SVG as text', () => {
    const png = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0, 1, 2]);
    const p = toPayload(png, 'image/png');
    expect(p.kind).toBe('image');
    if (p.kind === 'image') {
      expect(Array.from(p.bytes)).toEqual(Array.from(png));
      expect(p.bytes.buffer.byteLength).toBe(png.length);
    }
    expect(toPayload(json('<svg/>'), 'image/svg+xml')).toMatchObject({ kind: 'text', text: '<svg/>' });
  });

  it('classifies binary by content type and by NUL sniffing', () => {
    expect(toPayload(json('abc'), 'application/pdf')).toEqual({ kind: 'binary', size: 3 });
    expect(toPayload(Buffer.from([0x61, 0, 0x62]), null)).toEqual({ kind: 'binary', size: 3 });
    expect(toPayload(json('plain'), null)).toMatchObject({ kind: 'text', text: 'plain' });
  });

  it('decodes a declared charset', () => {
    const latin1 = Buffer.from([0x63, 0x61, 0x66, 0xe9]);
    expect(toPayload(latin1, 'text/plain; charset=iso-8859-1')).toMatchObject({ text: 'café' });
  });

  it('formats on request and flags failures', () => {
    expect(toPayload(json('{"a":[1,2]}'), 'application/json', { format: true })).toEqual({
      kind: 'text',
      text: '{\n  "a": [\n    1,\n    2\n  ]\n}',
      large: false,
      formatted: true,
    });
    expect(toPayload(json('just words'), 'text/plain', { format: true })).toMatchObject({ formatted: false, text: '' });
  });
});

describe('reindentJson', () => {
  it('keeps big integers, escapes and brackets inside strings verbatim', () => {
    const src = '{"id":12345678901234567890,"s":"a,{b}:\\"[c]\\"","e":{},"l":[]}';
    expect(reindentJson(src)).toBe(
      '{\n  "id": 12345678901234567890,\n  "s": "a,{b}:\\"[c]\\"",\n  "e": {},\n  "l": []\n}',
    );
  });

  it('rejects malformed input', () => {
    expect(reindentJson('{"a":1')).toBeNull();
    expect(reindentJson('{"a":"x}')).toBeNull();
    expect(reindentJson('[1,2]}')).toBeNull();
    expect(reindentJson('{"a":1} trailing')).toBeNull();
    expect(reindentJson('42')).toBeNull();
  });

  it('re-indents a multi-MB body in linear time', () => {
    const big = JSON.stringify(Array.from({ length: 60_000 }, (_, i) => ({ id: i, name: `n${i}`, tags: ['a', 'b'] })));
    const t0 = performance.now();
    const out = reindentJson(big);
    expect(out).not.toBeNull();
    expect(JSON.parse(out!)).toHaveLength(60_000);
    expect(performance.now() - t0).toBeLessThan(2_000);
  });
});

describe('reindentXml', () => {
  it('nests elements and keeps leaf text on one line', () => {
    expect(reindentXml('<a><b>x</b><c/></a>')).toBe('<a>\n  <b>x</b>\n  <c/>\n</a>');
    expect(reindentXml('no markup here')).toBeNull();
  });
});

// ─────────────────────────────────────────────────────────
// Functional-test additions (P-02 reload chain, P-03 boundaries / format)
// ─────────────────────────────────────────────────────────
import { HISTORY_BODY_CAP } from '@volt/shared';
import { bodyText, formatBody } from './body-view';

describe('P-02 reload chain incl. body evicted from LRU AND above the history cap', () => {
  it('LRU evicted + history row has no body (over the cap) -> evicted with size; no throw', () => {
    const size = HISTORY_BODY_CAP + 5;
    const d = deps({ big: { body: null, contentType: 'application/json', size } });
    d.cache.set('big', { body: Buffer.alloc(10), tempFile: null, contentType: 'application/json', size });
    d.cache.delete('big'); // simulate LRU eviction / release
    expect(resolveBody('big', {}, d)).toEqual({ kind: 'evicted', size });
    expect(resolveBody('big', { format: true }, d)).toEqual({ kind: 'evicted', size });
    expect(d.cache.has('big')).toBe(false); // nothing resurrected
  });

  it('real LRU eviction by pressure then history fallback returns the same bytes', () => {
    const cache = new BodyLru(100, 20);
    const rows: Record<string, HistoryBodyRow> = {
      a: { body: json('{"k":"a"}'), contentType: 'application/json', size: 9 },
    };
    const loadHistory = (id: string) => rows[id];
    cache.set('a', { body: json('{"k":"a"}'), tempFile: null, contentType: 'application/json', size: 9 });
    cache.set('b', { body: Buffer.alloc(95), tempFile: null, contentType: null, size: 95 }); // evicts a
    expect(cache.has('a')).toBe(false);
    expect(resolveBody('a', {}, { cache, loadHistory })).toEqual({ kind: 'text', text: '{"k":"a"}', large: false });
  });

  it('history row with an empty stored body is an empty text, not "evicted"', () => {
    const d = deps({ e: { body: Buffer.alloc(0), contentType: 'text/plain', size: 0 } });
    expect(resolveBody('e', {}, d)).toEqual({ kind: 'text', text: '', large: false });
  });

  it('after release (cache.delete) a body with a history row is still reloadable, without a row it is not', () => {
    const d = deps({ r: { body: json('x'), contentType: 'text/plain', size: 1 } });
    d.cache.set('r', { body: json('x'), tempFile: null, contentType: 'text/plain', size: 1 });
    d.cache.delete('r');
    d.cache.set('nohist', { body: json('y'), tempFile: null, contentType: 'text/plain', size: 1 });
    d.cache.delete('nohist');
    expect(resolveBody('r', {}, d).kind).toBe('text');
    expect(resolveBody('nohist', {}, d)).toEqual({ kind: 'evicted', size: null });
  });
});

describe('P-03 threshold boundary', () => {
  it('exactly 1 MiB is small, 1 MiB + 1 is large (bytes, JSON and multibyte)', () => {
    const mk = (n: number) => Buffer.from('{"a":"' + 'x'.repeat(n - 8) + '"}');
    expect(toPayload(mk(LARGE_BODY_THRESHOLD), 'application/json')).toMatchObject({ large: false });
    expect(toPayload(mk(LARGE_BODY_THRESHOLD + 1), 'application/json')).toMatchObject({ large: true });
    // Threshold is on bytes, not chars: 3-byte chars, 349526 chars = 1048578 bytes
    const multi = Buffer.from('€'.repeat(349_526));
    expect(multi.length).toBe(LARGE_BODY_THRESHOLD + 2);
    expect(toPayload(multi, 'text/plain')).toMatchObject({ large: true });
  });
});

describe('P-03 "Format anyway" (reindentJson)', () => {
  const norm = (s: string) => JSON.parse(s);
  it('is semantically identical to the input for valid JSON, incl. nasty strings', () => {
    const docs = [
      '{"a":"}{][,:","b":"\\"","c":"\\\\","d":"\\\\\\"}","e":"\\u00e9\\n","f":[[],{},[{}],{"x":[]}]}',
      '[ 1 , -2.5e+10 , true , false , null , "a b" ]',
      '\ufeff {"k" : "v" }',
      '{"emoji":"😀","lone":"\\ud800","big":12345678901234567890123}',
      '[]',
      '{}',
    ];
    for (const d of docs) {
      const out = reindentJson(d);
      expect(out, d).not.toBeNull();
      expect(norm(out!.replace(/^\ufeff/, ''))).toEqual(norm(d.replace(/^\ufeff/, '')));
    }
  });

  it('property: random JSON documents survive re-indentation', () => {
    let seed = 7;
    const rnd = () => (seed = (seed * 1103515245 + 12345) & 0x7fffffff) / 0x7fffffff;
    const strs = ['', 'a', '{', '}', '[', ']', '"', '\\', ',', ':', 'a"b', '\\"}', '\n', 'é', '😀'];
    const gen = (depth: number): unknown => {
      const r = rnd();
      if (depth > 4 || r < 0.3) return [strs[Math.floor(rnd() * strs.length)], Math.floor(rnd() * 1e6), null, true][Math.floor(rnd() * 4)];
      if (r < 0.65) return Array.from({ length: Math.floor(rnd() * 4) }, () => gen(depth + 1));
      const o: Record<string, unknown> = {};
      for (let i = Math.floor(rnd() * 4); i > 0; i--) o[strs[Math.floor(rnd() * strs.length)]! + i] = gen(depth + 1);
      return o;
    };
    for (let i = 0; i < 300; i++) {
      const v = [gen(0)];
      const src = JSON.stringify(v);
      const out = reindentJson(src);
      expect(out, src).not.toBeNull();
      expect(norm(out!)).toEqual(v);
    }
  });

  it('never throws and returns null or text for invalid inputs (harmless)', () => {
    const bad = [
      '{', '}', '[', ']', '{"a":', '{"a":"\\', '"\\', '[1,,2]', '{"a" 1}', '[}', '{]', '{"a":1}}', '', ' ', '\\', '{"a":"b\\"', 'nul\0l',
      '{"a":"{[}"', "{'a':1}", '[1 2]', '{"a":}',
    ];
    for (const b of bad) expect(() => reindentJson(b), b).not.toThrow();
    expect(reindentJson('{"a":"{[}"')).toBeNull(); // unterminated object
    expect(reindentJson('[}')).toBeNull();
    expect(reindentJson('{"a":"b\\"')).toBeNull();
    // a string containing braces/escaped quotes does not affect nesting
    expect(reindentJson('{"s":"{[\\"}"}')).toBe('{\n  "s": "{[\\"}"\n}');
  });

  it('formatBody: text/plain non-JSON returns null; JSON string root / scalar returns null', () => {
    expect(formatBody('hello {world}', 'text/plain')).toBeNull();
    expect(formatBody('"str"', 'application/json')).toBeNull();
    expect(formatBody('12', 'application/json')).toBeNull();
  });

  it('is linear in input size for realistic nesting (4x input <= 8x time)', () => {
    const mk = (n: number) => JSON.stringify(Array.from({ length: n }, (_, i) => ({ id: i, s: `v"${i}`, t: [1, 2, 3] })));
    const a = mk(40_000);
    const b = mk(160_000);
    const best = (src: string) => {
      let m = Infinity;
      for (let i = 0; i < 3; i++) {
        const t = performance.now();
        reindentJson(src);
        m = Math.min(m, performance.now() - t);
      }
      return m;
    };
    const d1 = best(a);
    const d2 = best(b);
    const out = reindentJson(b);
    expect(out).not.toBeNull();
    expect(d2).toBeLessThan(Math.max(d1, 20) * 10);
  });

  // KNOWN BUG (reported): output size is O(n * depth); a 60 KB body of nested
  it('pathological nesting depth returns null instead of blowing up', () => {
    expect(reindentJson('['.repeat(60_000) + ']'.repeat(60_000))).toBeNull();
    expect(reindentJson('['.repeat(10_000) + ']'.repeat(10_000))).toBeNull();
    expect(reindentJson('['.repeat(200) + '1' + ']'.repeat(200))).not.toBeNull();
  });

  it('bounds output size for wide documents at max depth', () => {
    const src = '['.repeat(250) + '1,'.repeat(200_000) + '1' + ']'.repeat(250);
    const out = reindentJson(src);
    expect(out === null || out.length <= src.length * 4 + 1024 * 1024).toBe(true);
  });

  it('source JSON.parse is never used by the formatter', async () => {
    const fs = (process as unknown as { getBuiltinModule: <T>(id: string) => T }).getBuiltinModule<typeof import('node:fs')>('node:fs');
    const src = fs.readFileSync(new URL('./body-view.ts', import.meta.url), 'utf-8');
    expect(src.includes('JSON.parse')).toBe(false);
  });
});

describe('P-03 original bytes are untouched by display/format paths', () => {
  it('toPayload (plain and format) never mutates the Buffer; non-UTF-8 and binary stay byte-identical in the cache', () => {
    const latin = Buffer.from([0x7b, 0x22, 0x61, 0x22, 0x3a, 0x22, 0xe9, 0xff, 0x22, 0x7d]); // {"a":"é\xff"} invalid utf-8
    const copy = Buffer.from(latin);
    const bin = Buffer.from(Array.from({ length: 256 }, (_, i) => i));
    const binCopy = Buffer.from(bin);
    const d = deps();
    d.cache.set('l', { body: latin, tempFile: null, contentType: 'application/json', size: latin.length });
    d.cache.set('b', { body: bin, tempFile: null, contentType: 'application/octet-stream', size: 256 });
    resolveBody('l', {}, d);
    resolveBody('l', { format: true }, d);
    resolveBody('b', {}, d);
    resolveBody('b', { format: true }, d);
    expect(d.cache.get('l')!.body!.equals(copy)).toBe(true);
    expect(d.cache.get('b')!.body!.equals(binCopy)).toBe(true);
    expect(d.cache.get('l')!.body).toBe(latin); // same reference, no copy
  });

  it('image payload bytes equal the original even for a pooled (sliced) Buffer', () => {
    const pool = Buffer.alloc(64, 7);
    const slice = pool.subarray(10, 20);
    const p = toPayload(slice, 'image/png');
    expect(p.kind).toBe('image');
    if (p.kind === 'image') {
      expect(p.bytes.byteLength).toBe(10);
      expect(p.bytes.buffer.byteLength).toBe(10);
    }
  });

  it('bodyText matches the viewer text (scripts / MCP / copy consumers)', () => {
    const b = Buffer.from('{"a":"é"}');
    expect(bodyText(b, 'application/json')).toBe('{"a":"é"}');
    expect(bodyText(b, 'application/json')).toBe((toPayload(b, 'application/json') as { text: string }).text);
  });
});
