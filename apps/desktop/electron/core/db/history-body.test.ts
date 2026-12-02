import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { HISTORY_BODY_BUDGET, HISTORY_BODY_CAP } from '@volt/shared';

import {
  bodyForHistory,
  createPruneCounter,
  dropOversizedBodies,
  pruneHistoryBodies,
  runHistoryBodyCleanup,
  type SqlDb,
} from './history-body';

// better-sqlite3 is built for Electron's ABI, so tests use Node's built-in
// SQLite on a temp file with the same history_entries columns. Builtins are
// loaded via getBuiltinModule: the renderer vite plugin rewrites node imports.
type Builtin = <T>(id: string) => T;
const builtin = (process as unknown as { getBuiltinModule: Builtin }).getBuiltinModule;
const fs = builtin<typeof import('node:fs')>('node:fs');
const os = builtin<typeof import('node:os')>('node:os');
const path = builtin<typeof import('node:path')>('node:path');
const { DatabaseSync } = builtin<{
  DatabaseSync: new (file: string) => SqlDb & { exec(sql: string): void; close(): void };
}>('node:sqlite');

let dir: string;
let db: SqlDb & { exec(sql: string): void; close(): void };

beforeEach(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'volt-history-'));
  db = new DatabaseSync(path.join(dir, 'volt.db'));
  db.exec(`
    CREATE TABLE app_state (key TEXT PRIMARY KEY, value TEXT NOT NULL);
    CREATE TABLE history_entries (
      id TEXT PRIMARY KEY,
      workspace_id TEXT NOT NULL,
      url TEXT NOT NULL,
      response_body BLOB,
      response_size_bytes INTEGER,
      started_at INTEGER NOT NULL,
      pinned INTEGER NOT NULL DEFAULT 0,
      deleted_at INTEGER
    );
    CREATE INDEX history_workspace_time_idx ON history_entries(workspace_id, started_at DESC);
  `);
});

afterEach(() => {
  db.close();
  fs.rmSync(dir, { recursive: true, force: true });
});

function insert(id: string, ws: string, bytes: number | null, startedAt: number, pinned = false) {
  db.prepare(
    'INSERT INTO history_entries(id, workspace_id, url, response_body, response_size_bytes, started_at, pinned) VALUES (?, ?, ?, ?, ?, ?, ?)',
  ).run(id, ws, 'http://x', bytes == null ? null : Buffer.alloc(bytes, 1), bytes, startedAt, pinned ? 1 : 0);
}

function rows() {
  return db
    .prepare(
      'SELECT id, LENGTH(response_body) AS len, response_size_bytes AS size, pinned FROM history_entries ORDER BY id',
    )
    .all() as Array<{ id: string; len: number | null; size: number | null; pinned: number }>;
}

const flagStore = () => {
  let v: string | null = null;
  return { getFlag: () => v, setFlag: (x: string) => (v = x), get: () => v };
};
const noYield = () => Promise.resolve();

describe('bodyForHistory', () => {
  it('keeps bodies up to the cap (same Buffer, no copy) and drops larger ones', () => {
    const small = Buffer.alloc(10);
    expect(bodyForHistory(small, 10)).toBe(small);
    expect(bodyForHistory(Buffer.alloc(11), 10)).toBeNull();
    expect(bodyForHistory(null, 10)).toBeNull();
  });
});

describe('pruneHistoryBodies', () => {
  it('NULLs the oldest unpinned bodies beyond the budget, keeps rows, pinned and other workspaces', () => {
    insert('a', 'w1', 40, 1);
    insert('b', 'w1', 40, 2, true); // pinned, oldest-but-one
    insert('c', 'w1', 40, 3);
    insert('d', 'w1', 40, 4);
    insert('e', 'w2', 40, 0);
    // Unpinned newest-first: d(40) c(80) a(120) -> a exceeds 100.
    expect(pruneHistoryBodies(db, 'w1', 100)).toBe(1);
    const r = Object.fromEntries(rows().map((x) => [x.id, x]));
    expect(r.a).toMatchObject({ len: null, size: 40 });
    expect(r.b!.len).toBe(40);
    expect(r.c!.len).toBe(40);
    expect(r.d!.len).toBe(40);
    expect(r.e!.len).toBe(40);
    expect(rows()).toHaveLength(5);
    expect(pruneHistoryBodies(db, 'w1', 100)).toBe(0); // idempotent
  });

  it('honours the batch limit', () => {
    for (let i = 0; i < 5; i++) insert(`r${i}`, 'w', 10, i);
    expect(pruneHistoryBodies(db, 'w', 10, 2)).toBe(2);
    expect(pruneHistoryBodies(db, 'w', 10, 2)).toBe(2);
    expect(pruneHistoryBodies(db, 'w', 10, 2)).toBe(0);
    expect(rows().filter((x) => x.len != null).map((x) => x.id)).toEqual(['r4']);
  });
});

describe('createPruneCounter', () => {
  it('fires every N inserts per workspace', () => {
    const c = createPruneCounter(3);
    const fired = [1, 2, 3, 4, 5, 6].map(() => c.tick('w'));
    expect(fired).toEqual([false, false, true, false, false, true]);
    expect(c.tick('other')).toBe(false);
  });
});

describe('runHistoryBodyCleanup (one-off, existing DB)', () => {
  it('drops oversized unpinned bodies in batches, applies the budget, sets the flag once', async () => {
    for (let i = 0; i < 7; i++) insert(`big${i}`, 'w1', 300, i);
    insert('bigPinned', 'w1', 300, 100, true);
    for (let i = 0; i < 6; i++) insert(`s${i}`, 'w1', 50, 10 + i);
    insert('noBody', 'w1', null, 50);
    const flag = flagStore();
    let yields = 0;
    const changed = await runHistoryBodyCleanup(db, {
      cap: 200,
      budget: 120,
      batch: 3,
      ...flag,
      yieldFn: () => {
        yields++;
        return Promise.resolve();
      },
    });
    const r = Object.fromEntries(rows().map((x) => [x.id, x]));
    // 7 oversized + 4 small beyond the 120-byte budget (s5, s4 kept = 100).
    expect(changed).toBe(11);
    for (let i = 0; i < 7; i++) expect(r[`big${i}`]).toMatchObject({ len: null, size: 300 });
    expect(r.bigPinned!.len).toBe(300);
    expect(r.s5!.len).toBe(50);
    expect(r.s4!.len).toBe(50);
    expect(r.s0!.len).toBeNull();
    expect(rows()).toHaveLength(15); // never deletes rows
    expect(yields).toBeGreaterThan(2); // batched
    expect(flag.get()).not.toBeNull();

    // Flag set: a second start does nothing.
    expect(await runHistoryBodyCleanup(db, { cap: 200, budget: 120, batch: 3, ...flag, yieldFn: noYield })).toBe(-1);
  });

  it('is idempotent and resumable when the flag was never written', async () => {
    for (let i = 0; i < 5; i++) insert(`b${i}`, 'w', 300, i);
    // Simulate a quit after the first batch.
    expect(dropOversizedBodies(db, 200, 2)).toBe(2);
    const flag = flagStore();
    expect(await runHistoryBodyCleanup(db, { cap: 200, budget: 10_000, batch: 2, ...flag, yieldFn: noYield })).toBe(3);
    const again = flagStore();
    expect(await runHistoryBodyCleanup(db, { cap: 200, budget: 10_000, batch: 2, ...again, yieldFn: noYield })).toBe(0);
    expect(rows().every((x) => x.len == null && x.size === 300)).toBe(true);
  });
});

// ─────────────────────────────────────────────────────────
// Functional-test additions: real constants, realistic volume, crash/resume
// ─────────────────────────────────────────────────────────
const MiB = 1024 * 1024;

function seedRealistic() {
  // 3000 small rows over 2 workspaces, 30 oversized (1 MiB + 1), 5 pinned
  // oversized, 1 row exactly at the cap, rows without body.
  db.exec('BEGIN');
  for (let i = 0; i < 3000; i++) insert(`s${i}`, i % 2 ? 'w1' : 'w2', 2048, 1000 + i);
  for (let i = 0; i < 30; i++) insert(`big${i}`, i % 2 ? 'w1' : 'w2', HISTORY_BODY_CAP + 1, 5000 + i);
  for (let i = 0; i < 5; i++) insert(`pin${i}`, 'w1', HISTORY_BODY_CAP + 1, 9000 + i, true);
  insert('atcap', 'w1', HISTORY_BODY_CAP, 9100);
  for (let i = 0; i < 20; i++) insert(`nob${i}`, 'w1', null, 100 + i);
  db.exec('COMMIT');
}

const snapshot = () => JSON.stringify(rows());

describe('P-04 one-off cleanup on a realistic DB (real constants)', () => {
  it('drops only >cap unpinned bodies, keeps size, pinned, at-cap and every row; flag only at end', async () => {
    seedRealistic();
    const before = rows();
    const flag = flagStore();
    const flagAtYield: Array<string | null> = [];
    const changed = await runHistoryBodyCleanup(db, {
      ...flag,
      yieldFn: () => {
        flagAtYield.push(flag.get());
        return Promise.resolve();
      },
    });
    const after = Object.fromEntries(rows().map((r) => [r.id, r]));
    expect(changed).toBe(30);
    expect(rows()).toHaveLength(before.length); // never deletes rows
    for (let i = 0; i < 30; i++) expect(after[`big${i}`]).toMatchObject({ len: null, size: HISTORY_BODY_CAP + 1 });
    for (let i = 0; i < 5; i++) expect(after[`pin${i}`]!.len).toBe(HISTORY_BODY_CAP + 1);
    expect(after.atcap!.len).toBe(HISTORY_BODY_CAP); // exactly the cap is kept
    expect(after.s0!.len).toBe(2048);
    expect(after.nob0!.len).toBeNull();
    // Flag untouched at every yield point, set only once at the end.
    expect(flagAtYield.every((f) => f === null)).toBe(true);
    expect(flagAtYield.length).toBeGreaterThanOrEqual(1);
    expect(flag.get()).not.toBeNull();
  });

  it('yields between batches and each batch changes at most 50 rows (does not block startup)', async () => {
    seedRealistic();
    const flag = flagStore();
    let yields = 0;
    let maxBatchMs = 0;
    let last = performance.now();
    await runHistoryBodyCleanup(db, {
      ...flag,
      yieldFn: () => {
        const now = performance.now();
        maxBatchMs = Math.max(maxBatchMs, now - last);
        yields++;
        return new Promise<void>((r) => setImmediate(() => { last = performance.now(); r(); }));
      },
    });
    expect(yields).toBeGreaterThanOrEqual(2);
    expect(maxBatchMs).toBeLessThan(500);
    // default batch bound of the primitive
    for (let i = 0; i < 120; i++) insert(`more${i}`, 'w3', 300, i);
    expect(dropOversizedBodies(db, 100)).toBe(50); // default HISTORY_CLEANUP_BATCH
  });

  it('simulated crash mid-way: flag unset, no data loss, resume reaches the same end state, re-run is a no-op', async () => {
    seedRealistic();
    const crashed = flagStore();
    let calls = 0;
    await expect(
      runHistoryBodyCleanup(db, {
        ...crashed,
        batch: 7,
        yieldFn: () => (++calls === 2 ? Promise.reject(new Error('power loss')) : Promise.resolve()),
      }),
    ).rejects.toThrow('power loss');
    expect(crashed.get()).toBeNull();
    const mid = rows();
    expect(mid).toHaveLength(3000 + 30 + 5 + 1 + 20);
    const midNulled = mid.filter((r) => r.len == null && (r.size ?? 0) > HISTORY_BODY_CAP).length;
    expect(midNulled).toBeGreaterThan(0);
    expect(midNulled).toBeLessThan(30); // genuinely partial
    for (const r of mid.filter((x) => x.pinned)) expect(r.len).toBe(HISTORY_BODY_CAP + 1);

    const resumed = flagStore();
    await runHistoryBodyCleanup(db, { ...resumed, batch: 7, yieldFn: noYield });
    expect(resumed.get()).not.toBeNull();
    const endState = snapshot();

    // Reference: uninterrupted run on identical data yields the same state.
    db.exec('DELETE FROM history_entries');
    seedRealistic();
    await runHistoryBodyCleanup(db, { ...flagStore(), batch: 7, yieldFn: noYield });
    expect(snapshot()).toBe(endState);

    // Idempotent re-run without flag (flag lost): changes nothing.
    expect(await runHistoryBodyCleanup(db, { ...flagStore(), yieldFn: noYield })).toBe(0);
    expect(snapshot()).toBe(endState);
  });

  it('crash during the budget phase also resumes safely', async () => {
    // w: 100 unpinned 900 KiB bodies (~88 MiB) + a pinned one; budget 64 MiB.
    for (let i = 0; i < 100; i++) insert(`b${i}`, 'w', 900 * 1024, i);
    insert('pin', 'w', 900 * 1024, 0, true);
    const f = flagStore();
    let calls = 0;
    await expect(
      runHistoryBodyCleanup(db, {
        ...f,
        batch: 5,
        yieldFn: () => (++calls === 3 ? Promise.reject(new Error('crash')) : Promise.resolve()),
      }),
    ).rejects.toThrow('crash');
    expect(f.get()).toBeNull();
    await runHistoryBodyCleanup(db, { ...f, batch: 5, yieldFn: noYield });
    const r = rows();
    expect(r).toHaveLength(101);
    const kept = r.filter((x) => !x.pinned && x.len != null);
    const total = kept.reduce((a, x) => a + x.len!, 0);
    expect(total).toBeLessThanOrEqual(HISTORY_BODY_BUDGET);
    expect(total).toBeGreaterThan(HISTORY_BODY_BUDGET - 900 * 1024); // not over-pruned
    // newest are the ones kept
    expect(kept.map((x) => Number(x.id.slice(1))).sort((a, b) => a - b)[0]).toBe(100 - kept.length);
    expect(r.find((x) => x.id === 'pin')!.len).toBe(900 * 1024);
    expect(r.every((x) => x.size === 900 * 1024)).toBe(true);
  });
});

describe('P-04 budget (real 64 MiB constant)', () => {
  it('prunes oldest unpinned only, never rows, per workspace; exact budget is not pruned', () => {
    // Exactly at budget: 64 x 1 MiB -> nothing pruned.
    for (let i = 0; i < 64; i++) insert(`a${i}`, 'wA', MiB, i);
    expect(pruneHistoryBodies(db, 'wA')).toBe(0);
    insert('a64', 'wA', MiB, 64); // one over -> only the single oldest goes
    expect(pruneHistoryBodies(db, 'wA')).toBe(1);
    const r = Object.fromEntries(rows().map((x) => [x.id, x]));
    expect(r.a0).toMatchObject({ len: null, size: MiB });
    expect(r.a1!.len).toBe(MiB);
    expect(rows()).toHaveLength(65);
  });

  it('pinned rows are neither pruned nor counted against the budget', () => {
    for (let i = 0; i < 10; i++) insert(`p${i}`, 'wP', MiB, i, true);
    for (let i = 0; i < 64; i++) insert(`u${i}`, 'wP', MiB, 100 + i);
    expect(pruneHistoryBodies(db, 'wP')).toBe(0);
    expect(rows().filter((x) => x.pinned && x.len === MiB)).toHaveLength(10);
  });

  it('rows with equal started_at prune deterministically and still keep within budget', () => {
    for (let i = 0; i < 70; i++) insert(`t${String(i).padStart(2, '0')}`, 'wT', MiB, 5);
    expect(pruneHistoryBodies(db, 'wT')).toBe(6);
    const kept = rows().filter((x) => x.len != null);
    expect(kept).toHaveLength(64);
  });
});

describe('P-04 cap boundary and byte fidelity', () => {
  it('bodyForHistory: exactly HISTORY_BODY_CAP kept (same Buffer), +1 dropped, size is the caller\'s', () => {
    const at = Buffer.alloc(HISTORY_BODY_CAP);
    expect(bodyForHistory(at)).toBe(at);
    expect(bodyForHistory(Buffer.alloc(HISTORY_BODY_CAP + 1))).toBeNull();
    expect(bodyForHistory(Buffer.alloc(0))).toHaveLength(0);
  });

  it('a binary / non-UTF-8 body round-trips through the BLOB column byte for byte', () => {
    const all = Buffer.from(Array.from({ length: 256 }, (_, i) => i));
    db.prepare('INSERT INTO history_entries(id, workspace_id, url, response_body, response_size_bytes, started_at) VALUES (?,?,?,?,?,?)')
      .run('bin', 'w', 'u', all, 256, 1);
    const row = db.prepare('SELECT response_body AS b FROM history_entries WHERE id = ?').all('bin')[0] as { b: Uint8Array };
    expect(Buffer.from(row.b).equals(all)).toBe(true);
  });
});
