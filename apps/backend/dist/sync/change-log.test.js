"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
const vitest_1 = require("vitest");
const change_log_1 = require("./change-log");
const req = (over = {}) => ({
    name: 'Get users',
    method: 'GET',
    url: 'https://a.test/users',
    headers: [{ key: 'Accept', value: 'json', enabled: true }],
    body: {},
    ...over,
});
(0, vitest_1.describe)('entryFor', () => {
    (0, vitest_1.it)('fresh create: before null, every written field listed', () => {
        const e = (0, change_log_1.entryFor)('request', null, req());
        (0, vitest_1.expect)(e).toMatchObject({ op: 'create', before: null, omitted: [] });
        (0, vitest_1.expect)(e.fields).toEqual(['name', 'method', 'url', 'headers', 'body']);
    });
    (0, vitest_1.it)('stores only changed fields with their previous value', () => {
        const e = (0, change_log_1.entryFor)('request', { ...req(), revision: 3n, updatedBy: 'x', deletedAt: null }, req({ url: 'https://b.test' }));
        (0, vitest_1.expect)(e).toMatchObject({ op: 'update', fields: ['url'], before: { url: 'https://a.test/users' } });
    });
    (0, vitest_1.it)('identical write (key order differs inside JSON) makes no entry', () => {
        const existing = { ...req(), headers: [{ enabled: true, value: 'json', key: 'Accept' }], deletedAt: null };
        (0, vitest_1.expect)((0, change_log_1.entryFor)('request', existing, req())).toBeNull();
    });
    (0, vitest_1.it)('bookkeeping columns never count', () => {
        const existing = { ...req(), revision: 1n, updatedAt: new Date(0), updatedBy: 'a', deletedAt: null };
        (0, vitest_1.expect)((0, change_log_1.entryFor)('request', existing, { ...req(), revision: 2n, updatedBy: 'b' })).toBeNull();
    });
    (0, vitest_1.it)('undelete is a create that keeps a before ({} when nothing else changed)', () => {
        const e = (0, change_log_1.entryFor)('request', { ...req(), deletedAt: new Date() }, req());
        (0, vitest_1.expect)(e).toMatchObject({ op: 'create', fields: [], before: {} });
    });
    (0, vitest_1.it)('restore pushes get op = restore', () => {
        (0, vitest_1.expect)((0, change_log_1.entryFor)('request', { ...req(), deletedAt: null }, req({ name: 'x' }), { restore: true }).op).toBe('restore');
    });
    (0, vitest_1.it)('flip to secret blanks the old plaintext in before and reports the key', () => {
        const prev = [{ key: 'TOKEN', value: 'plain-1' }, { key: 'HOST', value: 'h' }];
        const next = [{ key: 'TOKEN', value: '', secret: true }, { key: 'HOST', value: 'h' }];
        const e = (0, change_log_1.entryFor)('environment', { name: 'E', variables: prev, deletedAt: null }, { name: 'E', variables: next });
        (0, vitest_1.expect)(e.flipped).toEqual(['TOKEN']);
        (0, vitest_1.expect)(JSON.stringify(e.before)).not.toContain('plain-1');
        (0, vitest_1.expect)(e.before.variables[1].value).toBe('h');
    });
    (0, vitest_1.it)('a field over the 256 KB cap is listed in omitted, not stored', () => {
        const big = 'x'.repeat(change_log_1.CHANGE_BEFORE_MAX_BYTES);
        const e = (0, change_log_1.entryFor)('request', { ...req({ body: { raw: big } }), deletedAt: null }, req({ name: 'n', body: { raw: 'small' } }));
        (0, vitest_1.expect)(e.fields).toEqual(['name', 'body']);
        (0, vitest_1.expect)(e.omitted).toEqual(['body']);
        (0, vitest_1.expect)(Object.keys(e.before)).toEqual(['name']);
    });
});
(0, vitest_1.describe)('deleteEntryFor', () => {
    (0, vitest_1.it)('live row: delete entry; already deleted: nothing', () => {
        (0, vitest_1.expect)((0, change_log_1.deleteEntryFor)('collection', { deletedAt: null })).toMatchObject({ op: 'delete', fields: [], before: null });
        (0, vitest_1.expect)((0, change_log_1.deleteEntryFor)('collection', { deletedAt: new Date() })).toBeNull();
    });
});
(0, vitest_1.describe)('boundBefore', () => {
    (0, vitest_1.it)('keeps fields in order until the cap', () => {
        const r = (0, change_log_1.boundBefore)({ a: 'x'.repeat(60), b: 'y'.repeat(60), c: 1 }, ['a', 'b', 'c'], [], 100);
        (0, vitest_1.expect)(Object.keys(r.before)).toEqual(['a', 'c']);
        (0, vitest_1.expect)(r.omitted).toEqual(['b']);
    });
});
(0, vitest_1.describe)('coalesce', () => {
    (0, vitest_1.it)('fields union; the older before wins per field', () => {
        const merged = (0, change_log_1.coalesce)({ fields: ['url'], before: { url: 'v1' }, omitted: [] }, { fields: ['url', 'name'], before: { url: 'v2', name: 'n1' }, omitted: [], flipped: [] });
        (0, vitest_1.expect)(merged).toEqual({ fields: ['url', 'name'], before: { url: 'v1', name: 'n1' }, omitted: [] });
    });
    (0, vitest_1.it)('an older omission wins over a newer value; a newer omission is kept for new fields', () => {
        const merged = (0, change_log_1.coalesce)({ fields: ['body'], before: {}, omitted: ['body'] }, { fields: ['body', 'examples'], before: { body: 'b' }, omitted: ['examples'], flipped: [] });
        (0, vitest_1.expect)(merged.before).toEqual({});
        (0, vitest_1.expect)(merged.omitted.sort()).toEqual(['body', 'examples']);
    });
    (0, vitest_1.it)('a flip in the newer change blanks the older plaintext kept in before', () => {
        const merged = (0, change_log_1.coalesce)({ fields: ['variables'], before: { variables: [{ key: 'K', value: 'old-plain' }] }, omitted: [] }, { fields: ['variables'], before: { variables: [{ key: 'K', value: 'newer' }] }, omitted: [], flipped: ['K'] });
        (0, vitest_1.expect)(JSON.stringify(merged)).not.toContain('old-plain');
    });
});
(0, vitest_1.describe)('mergeWithinPush', () => {
    const p = (over) => ({
        table: 'request',
        rowId: 'r1',
        revision: 1n,
        op: 'update',
        fields: [],
        before: {},
        omitted: [],
        flipped: [],
        ...over,
    });
    (0, vitest_1.it)('consecutive updates of one row become one entry at the later revision', () => {
        const out = (0, change_log_1.mergeWithinPush)([
            p({ fields: ['url'], before: { url: 'a' }, revision: 5n }),
            p({ rowId: 'r2', fields: ['name'], before: { name: 'x' }, revision: 6n }),
            p({ fields: ['url', 'name'], before: { url: 'b', name: 'n' }, revision: 7n }),
        ]);
        (0, vitest_1.expect)(out).toHaveLength(2);
        (0, vitest_1.expect)(out[0]).toMatchObject({ rowId: 'r1', revision: 7n, fields: ['url', 'name'], before: { url: 'a', name: 'n' } });
    });
    (0, vitest_1.it)('a delete after an update stays a separate entry', () => {
        (0, vitest_1.expect)((0, change_log_1.mergeWithinPush)([p({ fields: ['url'] }), p({ op: 'delete', before: null, revision: 2n })])).toHaveLength(2);
    });
});
(0, vitest_1.describe)('helpers', () => {
    (0, vitest_1.it)('secretFlips: every key secret now and not secret before (blank, absent or plain), never one already secret', () => {
        (0, vitest_1.expect)((0, change_log_1.secretFlips)([{ key: 'A', value: 'v' }, { key: 'B', value: '' }, { key: 'C', value: 'x', secret: true }], [{ key: 'A', value: '', secret: true }, { key: 'B', value: '', secret: true }, { key: 'C', value: '', secret: true }, { key: 'D', value: '', secret: true }]).sort()).toEqual(['A', 'B', 'D']);
        (0, vitest_1.expect)((0, change_log_1.secretFlips)(undefined, [])).toEqual([]);
        (0, vitest_1.expect)((0, change_log_1.secretFlips)([{ key: 'C', value: '', secret: true }], [{ key: 'C', value: '', secret: true }])).toEqual([]);
    });
    (0, vitest_1.it)('secretFlips (S9): a plain key with a value removed while a new secret key appears is purged too; a plain removal alone is not', () => {
        (0, vitest_1.expect)((0, change_log_1.secretFlips)([{ key: 'OLD', value: 'tok' }, { key: 'keep', value: 'k' }], [{ key: 'NEW', value: '', secret: true }, { key: 'keep', value: 'k' }]).sort()).toEqual(['NEW', 'OLD']);
        (0, vitest_1.expect)((0, change_log_1.secretFlips)([{ key: 'OLD', value: 'tok' }], [])).toEqual([]);
    });
    (0, vitest_1.it)('keepSecrets: a key secret now stays secret and blank in the restored list; others untouched', () => {
        (0, vitest_1.expect)((0, change_log_1.keepSecrets)([{ key: 'k', value: '', secret: false }, { key: 'p', value: 'v' }], [{ key: 'k', value: '', secret: true }, { key: 'p', value: 'w' }])).toEqual([{ key: 'k', value: '', secret: true }, { key: 'p', value: 'v' }]);
        (0, vitest_1.expect)((0, change_log_1.keepSecrets)(undefined, [])).toBeUndefined();
    });
    (0, vitest_1.it)('blankVariables does not touch the input', () => {
        const vars = [{ key: 'A', value: 'v' }];
        (0, vitest_1.expect)((0, change_log_1.blankVariables)(vars, ['A'])).toEqual([{ key: 'A', value: '' }]);
        (0, vitest_1.expect)(vars[0].value).toBe('v');
    });
    (0, vitest_1.it)('retentionCutoff subtracts whole days', () => {
        const now = new Date('2026-12-31T00:00:00Z');
        (0, vitest_1.expect)((0, change_log_1.retentionCutoff)(30, now).toISOString()).toBe('2026-12-01T00:00:00.000Z');
    });
    (0, vitest_1.it)('content fields exclude bookkeeping and history', () => {
        (0, vitest_1.expect)(Object.keys(change_log_1.CONTENT_FIELDS).sort()).toEqual(['chain_board', 'collection', 'environment', 'globals', 'request']);
        for (const f of Object.values(change_log_1.CONTENT_FIELDS).flat())
            (0, vitest_1.expect)(['revision', 'deletedAt', 'updatedBy']).not.toContain(f);
    });
});
//# sourceMappingURL=change-log.test.js.map