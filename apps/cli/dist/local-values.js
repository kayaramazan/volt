"use strict";
// F1-04: each user's own variable values live in the desktop app's local-only
// `variable_local_values` table (same volt.db). The effective value of a
// variable is `local ?? shared`; for secrets the shared value is always "".
// One indexed query per scope per send. No keychain.
Object.defineProperty(exports, "__esModule", { value: true });
exports.applyLocalValues = applyLocalValues;
exports.readWorkspaceGlobals = readWorkspaceGlobals;
/**
 * Overlay this device's values onto the rows' variables. A database written
 * by a desktop build without the table (older app) is read as-is.
 */
function applyLocalValues(db, scope, rows) {
    if (rows.length === 0)
        return rows;
    let local;
    try {
        local = db
            .prepare(`SELECT scope_id AS scopeId, key, value FROM variable_local_values
         WHERE scope = ? AND scope_id IN (SELECT value FROM json_each(?))`)
            .all(scope, JSON.stringify(rows.map((r) => r.id)));
    }
    catch (e) {
        if (/no such table/i.test(e.message))
            return rows;
        throw e;
    }
    if (local.length === 0)
        return rows;
    const byRow = new Map();
    for (const l of local) {
        let m = byRow.get(l.scopeId);
        if (!m)
            byRow.set(l.scopeId, (m = new Map()));
        m.set(l.key, l.value);
    }
    return rows.map((r) => {
        const m = byRow.get(r.id);
        if (!m)
            return r;
        return { ...r, variables: r.variables.map((v) => (m.has(v.key) ? { ...v, value: m.get(v.key) } : v)) };
    });
}
/**
 * F3-01: effective globals of a workspace, as the desktop computes them: the
 * shared list (`workspace_globals`, enabled rows) overlaid by every local
 * value of scope 'global'. Returns null when the database predates F3-01
 * (no `workspace_globals` table), so the caller can read the legacy
 * app-wide `app_state` globals instead.
 */
function readWorkspaceGlobals(db, workspaceId) {
    let row;
    try {
        row = db
            .prepare(`SELECT variables FROM workspace_globals WHERE id = ? AND deleted_at IS NULL`)
            .all(workspaceId)[0];
    }
    catch (e) {
        if (/no such table/i.test(e.message))
            return null;
        throw e;
    }
    const out = {};
    let shared = [];
    try {
        shared = JSON.parse(row?.variables ?? '[]');
    }
    catch {
        shared = [];
    }
    // Same rule as the app (effectiveGlobals): a disabled shared key does not
    // resolve, even with a local value; device-only keys always apply.
    const disabled = new Set();
    for (const v of Array.isArray(shared) ? shared : []) {
        if (!v || !v.key)
            continue;
        if (v.enabled === false) {
            if (!(v.key in out))
                disabled.add(v.key);
            continue;
        }
        disabled.delete(v.key);
        out[v.key] = v.value ?? '';
    }
    const local = db
        .prepare(`SELECT key, value FROM variable_local_values WHERE scope = 'global' AND scope_id = ?`)
        .all(workspaceId);
    for (const l of local)
        if (!disabled.has(l.key))
            out[l.key] = l.value;
    return out;
}
