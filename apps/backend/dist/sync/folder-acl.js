"use strict";
// F6-02: folder write permissions (docs/decisions/F6.md). A folder may carry
// an `editors` allowlist; everyone with workspace access still reads it. The
// workspace OWNER always passes. Everyone else must be listed on EVERY
// ancestor-or-self folder that has a rule (fail-closed: a cycle or a chain
// deeper than MAX_DEPTH denies). `editors` is never written by a push; only
// `PUT /sync/folder-access` sets it.
//
// The pure walk is unit tested in test/f6-acl-unit.test.ts; `FolderAcl.load`
// is covered by the DB tests.
Object.defineProperty(exports, "__esModule", { value: true });
exports.FolderAcl = exports.ACL_MAX_DEPTH = void 0;
/** Longest ancestor chain walked before the check denies (cycle guard). */
exports.ACL_MAX_DEPTH = 64;
/** Folders of one workspace as the check needs them. */
class FolderAcl {
    nodes;
    userId;
    /** Children by parent id, built lazily for descendant walks. */
    kids = null;
    constructor(nodes, userId) {
        this.nodes = nodes;
        this.userId = userId;
    }
    /**
     * Cheap probe, then one load: null when the workspace has no rule at all
     * (the common case: one indexed `EXISTS`, nothing else read).
     */
    static async load(tx, workspaceId, userId) {
        const probe = await tx.$queryRaw `
      SELECT 1 AS one FROM collections WHERE workspace_id = ${workspaceId}::uuid AND editors IS NOT NULL LIMIT 1`;
        if (probe.length === 0)
            return null;
        const rows = await tx.$queryRaw `
      SELECT id::text AS id, parent_id::text AS parent_id, editors::text[] AS editors
      FROM collections WHERE workspace_id = ${workspaceId}::uuid`;
        const nodes = new Map();
        for (const r of rows)
            nodes.set(r.id, { parentId: r.parent_id, editors: r.editors });
        return new FolderAcl(nodes, userId);
    }
    /** May the user write to (or inside) `folderId`? null = root: always. */
    canEdit(folderId) {
        if (!folderId)
            return true;
        let id = folderId;
        const seen = new Set();
        for (let depth = 0; id; depth++) {
            if (depth >= exports.ACL_MAX_DEPTH || seen.has(id))
                return false; // fail closed
            seen.add(id);
            const n = this.nodes.get(id);
            if (!n)
                return true; // not a folder of this workspace: no rule can apply
            if (n.editors !== null && !n.editors.includes(this.userId))
                return false;
            id = n.parentId;
        }
        return true;
    }
    /**
     * Deleting a folder also needs every locked descendant's own list (a
     * descendant's chain above the folder is covered by `canEdit(folder)`).
     */
    canDeleteFolder(folderId) {
        if (!this.canEdit(folderId))
            return false;
        if (!this.kids) {
            this.kids = new Map();
            for (const [id, n] of this.nodes) {
                if (!n.parentId)
                    continue;
                const list = this.kids.get(n.parentId);
                if (list)
                    list.push(id);
                else
                    this.kids.set(n.parentId, [id]);
            }
        }
        const seen = new Set([folderId]);
        const stack = [...(this.kids.get(folderId) ?? [])];
        while (stack.length) {
            const id = stack.pop();
            if (seen.has(id))
                continue; // cycle: already visited
            seen.add(id);
            const n = this.nodes.get(id);
            if (n.editors !== null && !n.editors.includes(this.userId))
                return false;
            for (const c of this.kids.get(id) ?? [])
                stack.push(c);
        }
        return true;
    }
    /** A push created or moved a folder: keep the in-memory tree current (rules stay as stored). */
    note(folderId, parentId) {
        const n = this.nodes.get(folderId);
        if (n)
            n.parentId = parentId;
        else
            this.nodes.set(folderId, { parentId, editors: null });
        this.kids = null;
    }
}
exports.FolderAcl = FolderAcl;
//# sourceMappingURL=folder-acl.js.map