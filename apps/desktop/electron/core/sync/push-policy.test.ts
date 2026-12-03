import { describe, it, expect } from 'vitest';
import {
  BACKOFF_MAX_MS,
  PushHttpError,
  backoffDelayMs,
  buildPushBody,
  classifyPushStatus,
  formatOversize,
  nextTransientState,
  packChunks,
  parseRetryAfter,
  serializeChange,
  sortParentsFirst,
  type OversizeChange,
  type SerializedChange,
} from './push-policy';

const item = (i: number, bytes = 10): SerializedChange => ({
  table: 'request',
  rowId: `r${i}`,
  label: `R${i}`,
  json: '{}',
  bytes,
});

describe('packChunks', () => {
  const limits = { maxChanges: 200, maxBytes: 1000, singleMaxBytes: 1900 };

  it('splits by change count and keeps order', () => {
    const chunks = [...packChunks(Array.from({ length: 450 }, (_, i) => item(i, 1)), () => {}, limits)];
    expect(chunks.map((c) => c.length)).toEqual([200, 200, 50]);
    expect(chunks.flat().map((c) => c.rowId)).toEqual(Array.from({ length: 450 }, (_, i) => `r${i}`));
  });

  it('splits by bytes; a change above maxBytes but within the single cap travels alone', () => {
    const chunks = [...packChunks([item(0, 400), item(1, 400), item(2, 400), item(3, 1500), item(4, 10)], () => {}, limits)];
    expect(chunks.map((c) => c.map((x) => x.rowId))).toEqual([['r0', 'r1'], ['r2'], ['r3'], ['r4']]);
    for (const c of chunks) {
      const total = c.reduce((s, x) => s + x.bytes, 0);
      expect(c.length === 1 || total <= limits.maxBytes).toBe(true);
    }
  });

  it('reports and skips changes over the single-change cap', () => {
    const over: OversizeChange[] = [];
    const chunks = [...packChunks([item(0), item(1, 5000), item(2)], (o) => over.push(o), limits)];
    expect(chunks.flat().map((c) => c.rowId)).toEqual(['r0', 'r2']);
    expect(over).toEqual([{ table: 'request', rowId: 'r1', label: 'R1', bytes: 5000 }]);
  });

  it('is lazy: the source is consumed only as chunks are taken', () => {
    let produced = 0;
    function* src() {
      for (let i = 0; i < 1000; i++) {
        produced++;
        yield item(i);
      }
    }
    const it = packChunks(src(), () => {}, limits);
    it.next();
    expect(produced).toBeLessThanOrEqual(201);
  });

  it('uses the shared defaults (200 changes / 1 MiB)', () => {
    const chunks = [...packChunks(Array.from({ length: 401 }, (_, i) => item(i)), () => {})];
    expect(chunks.map((c) => c.length)).toEqual([200, 200, 1]);
  });
});

describe('buildPushBody', () => {
  it('produces the same JSON as stringifying the whole payload', () => {
    const changes = [
      { op: 'upsert', table: 'request', rowId: 'a', data: { name: 'x "q" é' } },
      { op: 'delete', table: 'collection', rowId: 'b' },
    ];
    const body = buildPushBody('ws', '42', changes.map((c) => serializeChange(c, 'l')));
    // F8-03: `refusals: true` asks the server for per-row plan refusals.
    expect(JSON.parse(body)).toEqual({ workspaceId: 'ws', baseRevision: '42', changes, refusals: true });
  });

  it('measures bytes as UTF-8', () => {
    expect(serializeChange({ table: 't', rowId: 'r', s: 'é' }, 'l').bytes).toBe(
      Buffer.byteLength(JSON.stringify({ table: 't', rowId: 'r', s: 'é' })),
    );
  });
});

describe('sortParentsFirst', () => {
  it('puts dirty parents before their children, stable otherwise', () => {
    const rows = [
      { id: 'c', parentId: 'b' },
      { id: 'x', parentId: null },
      { id: 'b', parentId: 'a' },
      { id: 'a', parentId: null },
      { id: 'y', parentId: 'not-dirty' },
    ];
    const ids = sortParentsFirst(rows).map((r) => r.id);
    expect(ids.indexOf('a')).toBeLessThan(ids.indexOf('b'));
    expect(ids.indexOf('b')).toBeLessThan(ids.indexOf('c'));
    expect(ids).toEqual(['x', 'a', 'y', 'b', 'c']);
  });

  it('terminates on cycles', () => {
    const out = sortParentsFirst([
      { id: 'a', parentId: 'b' },
      { id: 'b', parentId: 'a' },
    ]);
    expect(out).toHaveLength(2);
  });
});

describe('classifyPushStatus', () => {
  it.each([400, 403, 404, 413, 422])('%i is permanent', (s) => expect(classifyPushStatus(s)).toBe('permanent'));
  it.each([429, 500, 502, 503, 504])('%i is transient', (s) => expect(classifyPushStatus(s)).toBe('transient'));
  it('409 is a conflict and 401 is auth', () => {
    expect(classifyPushStatus(409)).toBe('conflict');
    expect(classifyPushStatus(401)).toBe('auth');
  });
  it('PushHttpError carries the kind', () => {
    expect(new PushHttpError(413, null).kind).toBe('permanent');
    expect(new PushHttpError(503, 1000).kind).toBe('transient');
  });
});

describe('backoff', () => {
  it('doubles from 5 s, caps at 5 min, jitters +-20 %', () => {
    expect(backoffDelayMs(1, () => 0.5)).toBe(5_000);
    expect(backoffDelayMs(2, () => 0.5)).toBe(10_000);
    expect(backoffDelayMs(3, () => 0.5)).toBe(20_000);
    expect(backoffDelayMs(20, () => 0.5)).toBe(BACKOFF_MAX_MS);
    expect(backoffDelayMs(1, () => 0)).toBe(4_000);
    expect(backoffDelayMs(1, () => 1)).toBe(6_000);
  });

  it('honours Retry-After when longer than the backoff', () => {
    const s = nextTransientState(undefined, 1000, 30_000, 'r', () => 0.5);
    expect(s).toEqual({ failures: 1, nextAttemptAt: 31_000, parked: false, reason: 'r' });
    const s2 = nextTransientState(s, 1000, null, 'r', () => 0.5);
    expect(s2.failures).toBe(2);
    expect(s2.nextAttemptAt).toBe(11_000);
  });

  it('parses Retry-After seconds and dates', () => {
    expect(parseRetryAfter('7')).toBe(7000);
    expect(parseRetryAfter(null)).toBeNull();
    expect(parseRetryAfter('garbage')).toBeNull();
    const now = Date.parse('2026-12-01T00:00:00Z');
    expect(parseRetryAfter('Tue, 01 Dec 2026 00:00:10 GMT', now)).toBe(10_000);
  });
});

describe('formatOversize', () => {
  it('names the row and its size', () => {
    expect(formatOversize({ table: 'request', rowId: 'r', label: 'Upload', bytes: 3 * 1024 * 1024 })).toBe(
      'Request "Upload" too large to sync, 3.0 MB',
    );
  });
});
