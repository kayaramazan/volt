// F6-03 fork and merge, pure parts (docs/decisions/F6.md F6b): group hashes,
// UUIDv5, the 3-way classification, direction plans and the push changes a
// merge builds. No database.
import { describe, it, expect } from 'vitest';
import { groupHash, hashGroups, hashGroup, canonicalJson, FORK_ROW_GROUP } from '@volt/shared';

import { uuidV5, forkIdOf, sourceKeyOf } from '../src/sync/fork-ids';
import {
  buildMerge, convergedBases, diffFork, gonePairs, hashesOf, planDirection, previewRows, unresolved,
  type PairRow, type PlanInput, type SideRow,
} from '../src/sync/fork-merge';

const FORK = '11111111-1111-4111-8111-111111111111';
const ROOT_S = '00000000-0000-4000-8000-0000000000a1';
const REQ_S = '00000000-0000-4000-8000-0000000000b1';
const ROOT_F = forkIdOf(FORK, ROOT_S);
const REQ_F = forkIdOf(FORK, REQ_S);

const reqCols = (o: Record<string, unknown> = {}, parent: string = ROOT_S) => ({
  collectionId: parent, name: 'R', method: 'GET', url: 'https://a.test', headers: [], queryParams: [], pathVariables: [],
  bodyType: 'none', body: {}, auth: { type: 'none' }, preRequestScript: '', postResponseScript: '', description: '',
  examples: [], sortOrder: 0, ...o,
});
const colCols = (o: Record<string, unknown> = {}) => ({
  parentId: null, name: 'Root', description: '', sortOrder: 0, variables: [], auth: { type: 'inherit' }, headers: [], mocks: [], ...o,
});
const row = (table: 'request' | 'collection', id: string, cols: Record<string, unknown>, deleted = false): SideRow => ({ table, id, deleted, cols });

/** Fork of ROOT with one request, all equal; the base is taken from the equal state. */
function input(over: { src?: Record<string, unknown>; fk?: Record<string, unknown>; srcDel?: boolean; fkDel?: boolean } = {}): PlanInput {
  const baseReq = hashGroups('request', reqCols());
  const baseCol = hashGroups('collection', colCols());
  const pairs: PairRow[] = [
    { table: 'collection', sourceRowId: ROOT_S, forkRowId: ROOT_F, base: baseCol },
    { table: 'request', sourceRowId: REQ_S, forkRowId: REQ_F, base: baseReq },
  ];
  return {
    forkId: FORK, rootSourceId: ROOT_S, pairs,
    source: new Map([[ROOT_S, row('collection', ROOT_S, colCols())], [REQ_S, row('request', REQ_S, reqCols(over.src), over.srcDel)]]),
    fork: new Map([[ROOT_F, row('collection', ROOT_F, colCols())], [REQ_F, row('request', REQ_F, reqCols(over.fk, ROOT_F), over.fkDel)]]),
    sourceOnly: [], forkOnly: [],
  };
}
const reqDiff = (inp: PlanInput) => diffFork(inp).find((d) => d.rowId === REQ_S)!;

describe('group hashes and ids', () => {
  it('hash is 8 bytes, stable, key-order independent', () => {
    expect(groupHash('')).toBe('cbf29ce484222325'); // FNV-1a 64 offset basis
    expect(groupHash('a')).toBe('af63dc4c8601ec8c'); // known FNV-1a 64 vector
    expect(groupHash('abc')).toHaveLength(16);
    expect(canonicalJson({ b: 1, a: { d: 2, c: 3 } })).toBe(canonicalJson({ a: { c: 3, d: 2 }, b: 1 }));
    expect(hashGroup('request', { headers: [{ k: 1, a: 2 }] }, 'headers')).toBe(hashGroup('request', { headers: [{ a: 2, k: 1 }] }, 'headers'));
  });

  it('every group has a hash and an edit changes only its group', () => {
    const a = hashGroups('request', reqCols());
    const b = hashGroups('request', reqCols({ url: 'https://b.test' }));
    expect(Object.keys(a)).toEqual(['name', 'method', 'address', 'headers', 'body', 'auth', 'preRequestScript', 'postResponseScript', 'description', 'examples', 'place']);
    expect(Object.keys(a).filter((g) => a[g] !== b[g])).toEqual(['address']);
  });

  it('uuidV5 matches the RFC vector and is deterministic', () => {
    expect(uuidV5('www.example.com', '6ba7b810-9dad-11d1-80b4-00c04fd430c8')).toBe('2ed6657d-e927-568b-95e1-2665a8aea6a2');
    expect(forkIdOf(FORK, REQ_S)).toBe(forkIdOf(FORK, REQ_S));
    expect(forkIdOf(FORK, REQ_S)).not.toBe(sourceKeyOf(FORK, REQ_S));
  });
});

describe('diffFork (3-way by group hash)', () => {
  it('equal sides: no differing rows', () => {
    expect(planDirection(diffFork(input()), 'toSource')).toEqual([]);
  });

  it('a group changed on one side only goes to the other side', () => {
    const d = reqDiff(input({ fk: { url: 'https://fork.test' } }));
    expect(d.groups).toEqual({ address: 'fork' });
    expect(reqDiff(input({ src: { name: 'N' } })).groups).toEqual({ name: 'source' });
    const toSource = planDirection(diffFork(input({ fk: { url: 'https://fork.test' } })), 'toSource');
    expect(toSource).toHaveLength(1);
    expect(toSource[0]).toMatchObject({ status: 'changed', apply: ['address'], conflicts: [] });
    // fromSource: the fork-side change stays, nothing to take.
    expect(planDirection(diffFork(input({ fk: { url: 'https://fork.test' } })), 'fromSource')).toEqual([]);
  });

  it('different groups on both sides merge without conflict in either direction', () => {
    const inp = input({ src: { name: 'N' }, fk: { url: 'https://fork.test' } });
    expect(reqDiff(inp).groups).toEqual({ name: 'source', address: 'fork' });
    expect(planDirection(diffFork(inp), 'toSource')[0]).toMatchObject({ apply: ['address'], conflicts: [] });
    expect(planDirection(diffFork(inp), 'fromSource')[0]).toMatchObject({ apply: ['name'], conflicts: [] });
  });

  it('same group changed to different values is a conflict; to the same value is not', () => {
    const c = input({ src: { url: 'https://s.test' }, fk: { url: 'https://f.test' } });
    expect(reqDiff(c).groups).toEqual({ address: 'conflict' });
    const p = planDirection(diffFork(c), 'toSource')[0]!;
    expect(p).toMatchObject({ status: 'conflict', conflicts: ['address'] });
    const same = input({ src: { url: 'https://x.test' }, fk: { url: 'https://x.test' } });
    expect(reqDiff(same).groups).toEqual({});
    expect(planDirection(diffFork(same), 'toSource')).toEqual([]);
    // the converged pair refreshes its base
    expect(convergedBases(same, 'toSource', new Set()).has(REQ_S)).toBe(true);
  });

  it('delete versus unchanged deletes in the direction of the deleter; versus changed is a conflict', () => {
    const forkDeleted = input({ fkDel: true });
    expect(reqDiff(forkDeleted)).toMatchObject({ del: 'fork', deletedOn: 'fork' });
    expect(planDirection(diffFork(forkDeleted), 'toSource')[0]).toMatchObject({ status: 'deleted', remove: true });
    expect(planDirection(diffFork(forkDeleted), 'fromSource')).toEqual([]);
    const srcDeleted = input({ srcDel: true });
    expect(planDirection(diffFork(srcDeleted), 'fromSource')[0]).toMatchObject({ status: 'deleted', remove: true });
    const dc = input({ srcDel: true, fk: { name: 'edited' } });
    expect(reqDiff(dc)).toMatchObject({ del: 'conflict', deletedOn: 'source' });
    expect(planDirection(diffFork(dc), 'toSource')[0]).toMatchObject({ status: 'conflict', conflicts: [FORK_ROW_GROUP] });
    expect(planDirection(diffFork(dc), 'fromSource')[0]).toMatchObject({ status: 'conflict', conflicts: [FORK_ROW_GROUP] });
    const both = input({ srcDel: true, fkDel: true });
    expect(planDirection(diffFork(both), 'toSource')).toEqual([]);
    expect(gonePairs(diffFork(both))).toEqual([REQ_S]);
  });

  it('rows on one side only are adds in that side\'s direction (derived ids, parent mapped)', () => {
    const inp = input();
    const n = '00000000-0000-4000-8000-0000000000c1';
    inp.forkOnly = [row('request', n, reqCols({ name: 'new' }, ROOT_F))];
    inp.fork.set(n, inp.forkOnly[0]!);
    const toSource = planDirection(diffFork(inp), 'toSource');
    expect(toSource).toHaveLength(1);
    expect(toSource[0]).toMatchObject({ status: 'added', add: true });
    expect(toSource[0]!.diff.rowId).toBe(sourceKeyOf(FORK, n));
    expect(planDirection(diffFork(inp), 'fromSource')).toEqual([]);
    const b = buildMerge(inp, 'toSource', toSource, []);
    expect(b.added).toBe(1);
    expect(b.changes[0]).toMatchObject({ op: 'upsert', table: 'request', rowId: sourceKeyOf(FORK, n) });
    expect((b.changes[0] as { data: Record<string, unknown> }).data.collectionId).toBe(ROOT_S);
    expect(b.newPairs[0]).toMatchObject({ sourceRowId: sourceKeyOf(FORK, n), forkRowId: n });
  });

  it('the root\'s place is never compared', () => {
    const inp = input();
    inp.source.set(ROOT_S, row('collection', ROOT_S, colCols({ parentId: 'aaaaaaaa-0000-4000-8000-000000000001', sortOrder: 9 })));
    expect(diffFork(inp).find((d) => d.rowId === ROOT_S)!.groups).toEqual({});
  });

  it('a request moved on the fork is a place change on the source side id space', () => {
    const inp = input();
    const other = '00000000-0000-4000-8000-0000000000d1';
    inp.pairs.push({ table: 'collection', sourceRowId: other, forkRowId: forkIdOf(FORK, other), base: hashGroups('collection', colCols({ name: 'Sub', parentId: ROOT_S })) });
    inp.source.set(other, row('collection', other, colCols({ name: 'Sub', parentId: ROOT_S })));
    inp.fork.set(forkIdOf(FORK, other), row('collection', forkIdOf(FORK, other), colCols({ name: 'Sub', parentId: ROOT_F })));
    inp.fork.set(REQ_F, row('request', REQ_F, reqCols({}, forkIdOf(FORK, other))));
    expect(reqDiff(inp).groups).toEqual({ place: 'fork' });
    const plan = planDirection(diffFork(inp), 'toSource');
    const b = buildMerge(inp, 'toSource', plan, []);
    expect((b.changes[0] as { data: Record<string, unknown> }).data.collectionId).toBe(other);
  });
});

describe('buildMerge', () => {
  it('applies only the chosen groups on top of the target row and refreshes the base', () => {
    const inp = input({ src: { name: 'N' }, fk: { url: 'https://fork.test' } });
    const plans = planDirection(diffFork(inp), 'toSource');
    const b = buildMerge(inp, 'toSource', plans, []);
    expect(b.changed).toBe(1);
    const data = (b.changes[0] as { data: Record<string, unknown> }).data;
    expect(data).toMatchObject({ name: 'N', url: 'https://fork.test', collectionId: ROOT_S }); // source name kept, fork url taken
    expect(b.baseUpdates.get(REQ_S)).toEqual(hashesOf(inp, 'fork', inp.fork.get(REQ_F)!));
  });

  it('a conflict needs a resolution; the pick decides the side', () => {
    const inp = input({ src: { url: 'https://s.test' }, fk: { url: 'https://f.test' } });
    const plans = planDirection(diffFork(inp), 'toSource');
    expect(unresolved(plans, [])).toEqual([`${REQ_S}:address`]);
    expect(unresolved(plans, [{ rowId: REQ_S, group: 'address', pick: 'source' }])).toEqual([]);
    const takeFork = buildMerge(inp, 'toSource', plans, [{ rowId: REQ_S, group: 'address', pick: 'fork' }]);
    expect((takeFork.changes[0] as { data: Record<string, unknown> }).data.url).toBe('https://f.test');
    const keepSource = buildMerge(inp, 'toSource', plans, [{ rowId: REQ_S, group: 'address', pick: 'source' }]);
    expect(keepSource.changes).toEqual([]);
    // the rejected value is recorded as seen: the next preview shows no conflict
    expect(keepSource.baseUpdates.get(REQ_S)).toEqual(hashesOf(inp, 'fork', inp.fork.get(REQ_F)!));
  });

  it('delete versus change: picking the deleter deletes, picking the other side restores', () => {
    const inp = input({ srcDel: true, fk: { name: 'edited' } });
    const plans = planDirection(diffFork(inp), 'toSource');
    const keep = buildMerge(inp, 'toSource', plans, [{ rowId: REQ_S, group: FORK_ROW_GROUP, pick: 'fork' }]);
    expect(keep.changes[0]).toMatchObject({ op: 'upsert', rowId: REQ_S });
    expect((keep.changes[0] as { data: Record<string, unknown> }).data.name).toBe('edited');
    const drop = buildMerge(inp, 'toSource', plans, [{ rowId: REQ_S, group: FORK_ROW_GROUP, pick: 'source' }]);
    expect(drop.changes).toEqual([]);
    // fromSource: the source deleted, the fork changed: pick source deletes the fork row
    const down = buildMerge(inp, 'fromSource', planDirection(diffFork(inp), 'fromSource'), [{ rowId: REQ_S, group: FORK_ROW_GROUP, pick: 'source' }]);
    expect(down.changes[0]).toMatchObject({ op: 'delete', rowId: REQ_F });
    expect(down.removePairs).toEqual([REQ_S]);
  });

  it('adds go parents first; deletes become delete changes', () => {
    const inp = input();
    const f1 = '00000000-0000-4000-8000-0000000000e1';
    const f2 = '00000000-0000-4000-8000-0000000000e2';
    inp.forkOnly = [
      row('request', f2, reqCols({ name: 'child' }, f1)),
      row('collection', f1, colCols({ name: 'newfolder', parentId: ROOT_F })),
    ];
    for (const r of inp.forkOnly) inp.fork.set(r.id, r);
    const b = buildMerge(inp, 'toSource', planDirection(diffFork(inp), 'toSource'), []);
    expect(b.changes.map((c) => c.table)).toEqual(['collection', 'request']);
    expect((b.changes[1] as { data: Record<string, unknown> }).data.collectionId).toBe(sourceKeyOf(FORK, f1));
    const del = buildMerge(input({ fkDel: true }), 'toSource', planDirection(diffFork(input({ fkDel: true })), 'toSource'), []);
    expect(del.changes).toEqual([{ op: 'delete', table: 'request', rowId: REQ_S }]);
    expect(del.deleted).toBe(1);
  });

  it('preview rows: folders first, capped, ordered', () => {
    const inp = input({ src: { name: 'Z' }, fk: {} });
    inp.source.set(ROOT_S, row('collection', ROOT_S, colCols({ name: 'Renamed' })));
    const rows = previewRows(planDirection(diffFork(inp), 'fromSource'));
    expect(rows.map((r) => r.table)).toEqual(['collection', 'request']);
  });
});
