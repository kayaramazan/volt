"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.CollabGate = void 0;
const db_1 = require("@volt/db");
const app_error_1 = require("../common/app.error");
/**
 * F5 gating shared by comments, notifications and presence. Only team
 * workspaces take part: a personal workspace or a non-member answers 404.
 * Reads work on any plan; writes need the feature (402) on a writable
 * account (403 PLAN_READ_ONLY).
 */
class CollabGate {
    workspaces;
    entitlements;
    constructor(workspaces, entitlements) {
        this.workspaces = workspaces;
        this.entitlements = entitlements;
    }
    async read(userId, workspaceId, min = 'VIEWER') {
        const { workspace, role } = await this.workspaces.assertRole(userId, workspaceId, min);
        if (!workspace.ownerTeamId)
            throw new app_error_1.AppError('WORKSPACE_NOT_FOUND', 404);
        const { account, ws } = await this.entitlements.forWorkspace(db_1.prisma, workspaceId);
        return {
            workspace: { id: workspace.id, name: workspace.name, ownerTeamId: workspace.ownerTeamId },
            role,
            account,
            ws,
            collab: this.entitlements.hasFeature(account, 'collaboration'),
        };
    }
    async write(userId, workspaceId, min = 'VIEWER') {
        const access = await this.read(userId, workspaceId, min);
        await this.entitlements.assertWritable(db_1.prisma, access.account, access.ws);
        if (!access.collab)
            throw this.entitlements.limitError(access.account, 'collaboration', 0, 0);
        return access;
    }
}
exports.CollabGate = CollabGate;
//# sourceMappingURL=collab-gate.js.map