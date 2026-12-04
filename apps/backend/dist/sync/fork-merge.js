"use strict";
// F6-03: the pure part of fork merge (docs/decisions/F6.md). Given both sides'
// rows and the stored base hashes it classifies every pair per field group
// (3-way, no change_log), derives the preview for one direction and builds
// the push changes of a merge. No database, no I/O: unit tested in
// test/f6b-unit.test.ts. The service loads the rows and runs the writes.
Object.defineProperty(exports, "__esModule", { value: true });
exports.gonePairs = exports.conflictCount = exports.targetOf = exports.originOf = void 0;
exports.hashesOf = hashesOf;
exports.diffFork = diffFork;
exports.planDirection = planDirection;
exports.previewRows = previewRows;
exports.unresolved = unresolved;
exports.buildMerge = buildMerge;
exports.resolveScope = resolveScope;
exports.scopeIndex = scopeIndex;
exports.scoped = scoped;
exports.subfolderCounts = subfolderCounts;
exports.convergedBases = convergedBases;
const shared_1 = require("@volt/shared");
const change_log_1 = require("./change-log");
const fork_ids_1 = require("./fork-ids");
const placeCol = (table) => (table === 'collection' ? 'parentId' : 'collectionId');
/** Both id spaces, so a place group compares the same parent whichever side holds it. */
function mappers(inp) {
    const fToS = new Map();
    const sToF = new Map();
    for (const p of inp.pairs) {
        fToS.set(p.forkRowId, p.sourceRowId);
        sToF.set(p.sourceRowId, p.forkRowId);
    }
    return {
        forkToSource: (id) => fToS.get(id) ?? (0, fork_ids_1.sourceKeyOf)(inp.forkId, id),
        sourceToFork: (id) => sToF.get(id) ?? (0, fork_ids_1.forkIdOf)(inp.forkId, id),
    };
}
/** Columns with the parent mapped into the source id space (what group hashes use). */
function normalized(inp, side, row) {
    const col = placeCol(row.table);
    const parent = row.cols[col];
    if (side === 'source' || typeof parent !== 'string')
        return row.cols;
    return { ...row.cols, [col]: mappers(inp).forkToSource(parent) };
}
const groupsOf = (table, isRoot) => (0, shared_1.forkGroupNames)(table).filter((g) => !(isRoot && g === 'place'));
function hashesOf(inp, side, row) {
    return (0, shared_1.hashGroups)(row.table, normalized(inp, side, row));
}
/** 3-way classification of every pair and every unpaired live row. Direction independent. */
function diffFork(inp) {
    const out = [];
    const m = mappers(inp);
    for (const p of inp.pairs) {
        const s = inp.source.get(p.sourceRowId);
        const f = inp.fork.get(p.forkRowId);
        const sLive = !!s && !s.deleted;
        const fLive = !!f && !f.deleted;
        const d = {
            table: p.table,
            rowId: p.sourceRowId,
            forkRowId: p.forkRowId,
            name: String((sLive ? s : f)?.cols.name ?? (s ?? f)?.cols.name ?? ''),
            kind: 'pair',
            groups: {},
            del: null,
            deletedOn: null,
            gone: !sLive && !fLive,
        };
        out.push(d);
        if (d.gone)
            continue;
        const isRoot = p.sourceRowId === inp.rootSourceId;
        const names = groupsOf(p.table, isRoot);
        const sH = sLive ? hashesOf(inp, 'source', s) : null;
        const fH = fLive ? hashesOf(inp, 'fork', f) : null;
        if (sH && fH) {
            for (const g of names) {
                if (sH[g] === fH[g])
                    continue;
                const sCh = sH[g] !== p.base[g];
                const fCh = fH[g] !== p.base[g];
                d.groups[g] = sCh && fCh ? 'conflict' : sCh ? 'source' : fCh ? 'fork' : 'conflict';
            }
        }
        else if (sH) {
            // fork deleted
            d.deletedOn = 'fork';
            d.del = names.every((g) => sH[g] === p.base[g]) ? 'fork' : 'conflict';
        }
        else if (fH) {
            d.deletedOn = 'source';
            d.del = names.every((g) => fH[g] === p.base[g]) ? 'source' : 'conflict';
        }
    }
    for (const r of inp.sourceOnly) {
        out.push({
            table: r.table, rowId: r.id, forkRowId: m.sourceToFork(r.id), name: String(r.cols.name ?? ''),
            kind: 'sourceOnly', groups: {}, del: null, deletedOn: null, gone: false,
        });
    }
    for (const r of inp.forkOnly) {
        out.push({
            table: r.table, rowId: m.forkToSource(r.id), forkRowId: r.id, name: String(r.cols.name ?? ''),
            kind: 'forkOnly', groups: {}, del: null, deletedOn: null, gone: false,
        });
    }
    return out;
}
const originOf = (direction) => (direction === 'toSource' ? 'fork' : 'source');
exports.originOf = originOf;
const targetOf = (direction) => (direction === 'toSource' ? 'source' : 'fork');
exports.targetOf = targetOf;
function planDirection(diffs, direction) {
    const origin = (0, exports.originOf)(direction);
    const plans = [];
    for (const d of diffs) {
        if (d.gone)
            continue;
        const apply = [];
        const conflicts = [];
        let add = false;
        let remove = false;
        if (d.kind === 'sourceOnly')
            add = origin === 'source';
        else if (d.kind === 'forkOnly')
            add = origin === 'fork';
        else if (d.del === 'conflict')
            conflicts.push(shared_1.FORK_ROW_GROUP);
        else if (d.del)
            remove = d.del === origin;
        else {
            for (const [g, v] of Object.entries(d.groups)) {
                if (v === 'conflict')
                    conflicts.push(g);
                else if (v === origin)
                    apply.push(g);
            }
        }
        if (!add && !remove && apply.length === 0 && conflicts.length === 0)
            continue;
        const status = conflicts.length ? 'conflict' : add ? 'added' : remove ? 'deleted' : 'changed';
        plans.push({ diff: d, status, apply, conflicts, add, remove });
    }
    return plans;
}
const STATUS_ORDER = { conflict: 0, added: 1, changed: 2, deleted: 3 };
/** Rows for the preview: stable order, folders first, capped. */
function previewRows(plans) {
    return [...plans]
        .sort((a, b) => (a.diff.table === b.diff.table ? 0 : a.diff.table === 'collection' ? -1 : 1) ||
        STATUS_ORDER[a.status] - STATUS_ORDER[b.status] ||
        a.diff.name.localeCompare(b.diff.name) ||
        a.diff.rowId.localeCompare(b.diff.rowId))
        .slice(0, shared_1.MERGE_MAX_ROWS)
        .map((p) => ({
        rowId: p.diff.rowId,
        table: p.diff.table,
        name: p.diff.name,
        status: p.status,
        groups: p.apply,
        conflicts: p.conflicts,
    }));
}
const conflictCount = (plans) => plans.reduce((n, p) => n + p.conflicts.length, 0);
exports.conflictCount = conflictCount;
/** Conflicts without a resolution. */
function unresolved(plans, resolutions) {
    const have = new Set(resolutions.map((r) => `${r.rowId}:${r.group}`));
    const out = [];
    for (const p of plans)
        for (const g of p.conflicts)
            if (!have.has(`${p.diff.rowId}:${g}`))
                out.push(`${p.diff.rowId}:${g}`);
    return out;
}
const contentOf = (table, cols) => {
    const out = {};
    for (const k of change_log_1.CONTENT_FIELDS[table === 'collection' ? 'collection' : 'request'])
        out[k] = cols[k] ?? null;
    return out;
};
/**
 * Build the changes that carry the origin's side onto the target. Content is
 * rebuilt from the target's current row with the chosen groups overlaid (a
 * push keeps nothing for absent parent columns, so every content column is
 * sent). Collections go before requests, parents before children.
 */
function buildMerge(inp, direction, plans, resolutions) {
    const origin = (0, exports.originOf)(direction);
    const m = mappers(inp);
    const toTarget = origin === 'source' ? m.sourceToFork : m.forkToSource;
    const originRows = origin === 'source' ? inp.source : inp.fork;
    const targetRows = origin === 'source' ? inp.fork : inp.source;
    const pick = new Map(resolutions.map((r) => [`${r.rowId}:${r.group}`, r.pick]));
    const originPick = origin;
    // Ids that exist (or will exist) on the target: a moved row may point only at those.
    const known = new Set();
    for (const [id, r] of targetRows)
        if (!r.deleted)
            known.add(id);
    const extra = new Map((origin === 'source' ? inp.sourceOnly : inp.forkOnly).map((r) => [r.id, r]));
    const rowOfOrigin = (id) => originRows.get(id) ?? extra.get(id);
    const originRowOf = (p) => rowOfOrigin(origin === 'source' ? p.diff.rowId : p.diff.forkRowId);
    for (const p of plans) {
        if (p.add)
            known.add(origin === 'source' ? p.diff.forkRowId : p.diff.rowId);
    }
    const out = {
        changes: [], newPairs: [], removePairs: [], baseUpdates: new Map(), added: 0, changed: 0, deleted: 0,
    };
    const skippedPlace = new Set();
    const pairBase = new Map(inp.pairs.map((p) => [p.sourceRowId, p.base]));
    const withDepth = [];
    const depthOf = (id, seen = new Set()) => {
        if (!id || seen.has(id))
            return 0;
        seen.add(id);
        const r = rowOfOrigin(id);
        const parent = r?.cols[placeCol(r.table)];
        return 1 + (r && parent ? depthOf(parent, seen) : 0);
    };
    const originFull = (p, o) => {
        const cols = { ...contentOf(p.diff.table, o.cols) };
        const col = placeCol(p.diff.table);
        const parent = o.cols[col];
        cols[col] = typeof parent === 'string' ? toTarget(parent) : null;
        return cols;
    };
    for (const p of plans) {
        const d = p.diff;
        const targetId = origin === 'source' ? d.forkRowId : d.rowId;
        const o = originRowOf(p);
        const t = targetRows.get(targetId);
        const upsert = (cols, depthOfRow) => withDepth.push({ depth: depthOfRow, table: d.table, change: { op: 'upsert', table: d.table, rowId: targetId, data: cols } });
        if (p.add && o) {
            upsert(originFull(p, o), depthOf(o.id));
            out.added++;
            out.newPairs.push({
                table: d.table, sourceRowId: d.rowId, forkRowId: d.forkRowId,
                base: hashesOf(inp, origin, o),
            });
            continue;
        }
        if (p.remove) {
            withDepth.push({ depth: 0, table: d.table, change: { op: 'delete', table: d.table, rowId: targetId } });
            out.deleted++;
            out.removePairs.push(d.rowId);
            continue;
        }
        if (!o)
            continue;
        // Delete versus change: the pick says whose state wins.
        if (p.conflicts.includes(shared_1.FORK_ROW_GROUP)) {
            const winner = pick.get(`${d.rowId}:${shared_1.FORK_ROW_GROUP}`);
            if (winner !== originPick) {
                // The target keeps its state: settle it so it is not asked again.
                if (d.deletedOn === origin)
                    out.removePairs.push(d.rowId); // target's changed row becomes target-only
                else
                    out.baseUpdates.set(d.rowId, hashesOf(inp, origin, o)); // target's delete stands: a plain one-sided delete
            }
            else {
                if (d.deletedOn === origin) {
                    // origin deleted, target changed: delete the target.
                    withDepth.push({ depth: 0, table: d.table, change: { op: 'delete', table: d.table, rowId: targetId } });
                    out.deleted++;
                    out.removePairs.push(d.rowId);
                }
                else {
                    // target deleted, origin changed: bring the origin's row back.
                    upsert(originFull(p, o), depthOf(o.id));
                    out.changed++;
                    out.baseUpdates.set(d.rowId, hashesOf(inp, origin, o));
                }
            }
            continue;
        }
        // Groups: unambiguous origin changes plus conflicts picked for the origin.
        const take = [...p.apply, ...p.conflicts.filter((g) => pick.get(`${d.rowId}:${g}`) === originPick)];
        const cols = t ? { ...contentOf(d.table, t.cols) } : null;
        if (cols && take.length) {
            let touched = false;
            for (const g of take) {
                const names = shared_1.FORK_GROUPS[d.table][g] ?? [];
                if (g === 'place') {
                    const col = placeCol(d.table);
                    const parent = o.cols[col];
                    const mapped = typeof parent === 'string' ? toTarget(parent) : null;
                    if (mapped !== null && !known.has(mapped)) {
                        skippedPlace.add(d.rowId); // parent not on the target: keep its place, and keep the base for it
                        continue;
                    }
                    cols[col] = mapped;
                    cols.sortOrder = o.cols.sortOrder ?? null;
                    touched = true;
                    continue;
                }
                for (const c of names)
                    cols[c] = o.cols[c] ?? null;
                touched = true;
            }
            if (touched) {
                upsert(cols, depthOf(o.id));
                out.changed++;
            }
        }
        if (d.kind === 'pair' && !d.del) {
            const h = hashesOf(inp, origin, o);
            if (skippedPlace.has(d.rowId) && pairBase.get(d.rowId)?.place !== undefined)
                h.place = pairBase.get(d.rowId).place;
            out.baseUpdates.set(d.rowId, h);
        }
    }
    out.changes = withDepth
        .sort((a, b) => (a.table === b.table ? 0 : a.table === 'collection' ? -1 : 1) || a.depth - b.depth)
        .map((x) => x.change);
    return out;
}
const SCOPE_MAX_DEPTH = 64;
/** Parent of every row in the source id space, as each side holds it. */
function parentMaps(inp, diffs) {
    const m = mappers(inp);
    const src = new Map();
    const fork = new Map();
    for (const d of diffs) {
        const col = placeCol(d.table);
        const s = inp.source.get(d.rowId);
        if (s && !s.deleted)
            src.set(d.rowId, s.cols[col] ?? null);
        const f = inp.fork.get(d.forkRowId);
        if (f && !f.deleted) {
            const p = f.cols[col];
            fork.set(d.rowId, p ? m.forkToSource(p) : null);
        }
    }
    return [src, fork];
}
/** The folder diff a scope id names (source id, fork id or pair key), or null. */
function resolveScope(inp, diffs, id) {
    const d = diffs.find((x) => x.table === 'collection' && !x.gone && (x.rowId === id || x.forkRowId === id));
    return d ? d.rowId : null;
}
/**
 * Rows at or under the scope folder (either side's view of the tree), and,
 * for each, the top-level child of `top` it sits under (for the too-large hint).
 */
function scopeIndex(inp, diffs, scope) {
    const views = parentMaps(inp, diffs);
    const childOf = (key) => {
        for (const v of views) {
            let cur = key;
            for (let i = 0; cur && i < SCOPE_MAX_DEPTH; i++) {
                const parent = v.get(cur);
                if (parent === scope)
                    return cur;
                cur = parent;
            }
        }
        return null;
    };
    return {
        inScope: (key) => key === scope || childOf(key) !== null,
        childOf,
    };
}
/** Diffs restricted to a scope folder's subtree (the folder itself included). */
function scoped(inp, diffs, scope) {
    if (!scope)
        return diffs;
    const idx = scopeIndex(inp, diffs, scope);
    return diffs.filter((d) => idx.inScope(d.rowId));
}
/** Changed rows per top-level subfolder of `top` (the scope or the fork root), largest first. */
function subfolderCounts(inp, diffs, plans, top) {
    const idx = scopeIndex(inp, diffs, top);
    const names = new Map(diffs.map((d) => [d.rowId, d.name]));
    const tables = new Map(diffs.map((d) => [d.rowId, d.table]));
    const counts = new Map();
    for (const p of plans) {
        const child = p.diff.rowId === top ? null : idx.childOf(p.diff.rowId);
        // A request directly in `top` is its own "child": count it under `top`.
        const key = child && tables.get(child) === 'collection' ? child : top;
        counts.set(key, (counts.get(key) ?? 0) + 1);
    }
    return [...counts]
        .map(([rowId, count]) => ({ rowId, name: rowId === top ? (names.get(top) ?? '') : (names.get(rowId) ?? ''), count }))
        .sort((a, b) => b.count - a.count || a.name.localeCompare(b.name))
        .slice(0, 50);
}
/** Pairs whose row is deleted on both sides (the pair can go). */
const gonePairs = (diffs) => diffs.filter((d) => d.gone).map((d) => d.rowId);
exports.gonePairs = gonePairs;
/** Base hashes of every live pair at its origin values: used for pairs that converged (no plan row). */
function convergedBases(inp, direction, skip, only) {
    const origin = (0, exports.originOf)(direction);
    const out = new Map();
    for (const p of inp.pairs) {
        if (skip.has(p.sourceRowId) || (only && !only.has(p.sourceRowId)))
            continue;
        const s = inp.source.get(p.sourceRowId);
        const f = inp.fork.get(p.forkRowId);
        if (!s || !f || s.deleted || f.deleted)
            continue;
        const h = hashesOf(inp, origin, origin === 'source' ? s : f);
        const same = Object.keys(h).every((g) => p.base[g] === h[g]);
        if (!same)
            out.set(p.sourceRowId, h);
    }
    return out;
}
//# sourceMappingURL=fork-merge.js.map