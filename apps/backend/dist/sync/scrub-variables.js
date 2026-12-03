"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.scrubVariables = scrubVariables;
/**
 * F1-04: secret variable values never reach Postgres.
 *
 * Applied to `variables` of every collection/environment upsert, so old
 * clients that still push plaintext are covered too. For each element:
 *  - `secret: true` → `value` becomes "" (the real value is local-only)
 *  - `localValue` is dropped (it is a per-user, never-synced field)
 * Non-array input is returned unchanged; non-object elements are kept as-is.
 * O(variables), no allocation when there is nothing to scrub.
 */
function scrubVariables(variables) {
    if (!Array.isArray(variables))
        return variables;
    let changed = false;
    const out = variables.map((v) => {
        if (!v || typeof v !== 'object' || Array.isArray(v))
            return v;
        const rec = v;
        // Any truthy flag counts: a misbehaving client must not get plaintext in
        // by sending secret: 'true' or 1.
        const isSecret = Boolean(rec.secret) && rec.secret !== 'false';
        const hasLocal = 'localValue' in rec;
        if (!hasLocal && (!isSecret || rec.value === ''))
            return v;
        changed = true;
        const { localValue: _drop, ...rest } = rec;
        return isSecret ? { ...rest, value: '' } : rest;
    });
    return changed ? out : variables;
}
//# sourceMappingURL=scrub-variables.js.map