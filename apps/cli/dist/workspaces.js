"use strict";
// Workspace lookups. Kept apart from db.ts (better-sqlite3) so they can be
// tested on node:sqlite against the desktop app's real DDL.
//
// `workspaces` has no deleted_at column: the app hard-deletes workspaces
// (child rows go with ON DELETE CASCADE), so every row is live.
Object.defineProperty(exports, "__esModule", { value: true });
exports.queryWorkspaces = queryWorkspaces;
exports.queryWorkspaceByName = queryWorkspaceByName;
const COLUMNS = `id, name, active_environment_id AS activeEnvironmentId`;
function queryWorkspaces(db) {
    return db.prepare(`SELECT ${COLUMNS} FROM workspaces ORDER BY name`).all();
}
function queryWorkspaceByName(db, name) {
    const rows = db
        .prepare(`SELECT ${COLUMNS} FROM workspaces WHERE LOWER(name) = LOWER(?) LIMIT 1`)
        .all(name);
    return rows[0] ?? null;
}
