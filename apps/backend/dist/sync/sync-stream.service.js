"use strict";
var __decorate = (this && this.__decorate) || function (decorators, target, key, desc) {
    var c = arguments.length, r = c < 3 ? target : desc === null ? desc = Object.getOwnPropertyDescriptor(target, key) : desc, d;
    if (typeof Reflect === "object" && typeof Reflect.decorate === "function") r = Reflect.decorate(decorators, target, key, desc);
    else for (var i = decorators.length - 1; i >= 0; i--) if (d = decorators[i]) r = (c < 3 ? d(r) : c > 3 ? d(target, key, r) : d(target, key)) || r;
    return c > 3 && r && Object.defineProperty(target, key, r), r;
};
var SyncStreamService_1;
Object.defineProperty(exports, "__esModule", { value: true });
exports.SyncStreamService = void 0;
const common_1 = require("@nestjs/common");
const node_crypto_1 = require("node:crypto");
const rxjs_1 = require("rxjs");
const shared_1 = require("@volt/shared");
let SyncStreamService = SyncStreamService_1 = class SyncStreamService {
    logger = new common_1.Logger(SyncStreamService_1.name);
    // One Subject per workspaceId, ref-counted: created by the first open
    // connection and deleted when the last one closes (F5; it used to leak).
    workspaceStreams = new Map();
    // F5-03 presence, in memory and connection scoped: workspace -> connection
    // -> who and which row. Created on subscribe (collab workspaces only),
    // deleted in the stream teardown. No timer.
    presence = new Map();
    // F5-02: each open connection's private channel, by user, so `notify`
    // reaches only the recipient.
    userConns = new Map();
    // Fires once on module destroy so open streams end (the heartbeat never completes).
    shutdown$ = new rxjs_1.Subject();
    // Global heartbeat: every 30s, fan out to all active streams.
    heartbeat$ = (0, rxjs_1.interval)(30_000).pipe((0, rxjs_1.map)(() => ({ type: 'heartbeat', ts: new Date().toISOString() })));
    /**
     * Returns an Observable for the given workspace's events, mixed with
     * heartbeats. The caller subscribes via SSE. With a `userId` the stream is
     * a tracked connection: it first emits `hello { connectionId }` and, when
     * the workspace has collaboration, a `presence:snapshot`, and it is removed
     * (with a `presence gone` broadcast) when the subscriber leaves.
     */
    subscribe(workspaceId, userId, opts = {}) {
        return new rxjs_1.Observable((subscriber) => {
            let entry = this.workspaceStreams.get(workspaceId);
            if (!entry) {
                entry = { subject: new rxjs_1.Subject(), refs: 0 };
                this.workspaceStreams.set(workspaceId, entry);
            }
            entry.refs++;
            const { subject } = entry;
            const own = new rxjs_1.Subject();
            const conn = { own, kick: new rxjs_1.Subject(), workspaceId };
            const connectionId = (0, node_crypto_1.randomUUID)();
            let registered = false;
            if (userId) {
                let set = this.userConns.get(userId);
                if (!set)
                    this.userConns.set(userId, (set = new Set()));
                set.add(conn);
                subscriber.next({ type: 'hello', connectionId });
                if (opts.collab) {
                    let conns = this.presence.get(workspaceId);
                    if (!conns)
                        this.presence.set(workspaceId, (conns = new Map()));
                    if (conns.size < shared_1.PRESENCE_MAX_ENTRIES) {
                        conns.set(connectionId, { userId, rowId: null });
                        registered = true;
                    }
                    subscriber.next({ type: 'presence:snapshot', entries: this.snapshot(workspaceId) });
                }
            }
            const inner = (0, rxjs_1.merge)(subject, own, this.heartbeat$).pipe((0, rxjs_1.takeUntil)((0, rxjs_1.merge)(this.shutdown$, conn.kick))).subscribe(subscriber);
            return () => {
                inner.unsubscribe();
                own.complete();
                if (userId) {
                    const set = this.userConns.get(userId);
                    set?.delete(conn);
                    if (set && set.size === 0)
                        this.userConns.delete(userId);
                }
                if (registered) {
                    const conns = this.presence.get(workspaceId);
                    conns?.delete(connectionId);
                    if (conns && conns.size === 0)
                        this.presence.delete(workspaceId);
                }
                entry.refs--;
                if (entry.refs <= 0) {
                    if (this.workspaceStreams.get(workspaceId) === entry)
                        this.workspaceStreams.delete(workspaceId);
                }
                else if (registered) {
                    subject.next({ type: 'presence', workspaceId, connectionId, userId: userId, rowId: null, gone: true });
                }
            };
        });
    }
    snapshot(workspaceId) {
        const conns = this.presence.get(workspaceId);
        if (!conns)
            return [];
        return [...conns].map(([connectionId, c]) => ({ connectionId, userId: c.userId, rowId: c.rowId }));
    }
    /**
     * F5-03: a connection announces its open row. False when the connection is
     * unknown on this instance or belongs to another user (the caller answers
     * 404 PRESENCE_UNKNOWN).
     */
    setPresence(workspaceId, connectionId, userId, rowId) {
        const c = this.presence.get(workspaceId)?.get(connectionId);
        if (!c || c.userId !== userId)
            return false;
        c.rowId = rowId;
        this.workspaceStreams.get(workspaceId)?.subject.next({ type: 'presence', workspaceId, connectionId, userId, rowId });
        return true;
    }
    hasConnection(workspaceId, connectionId, userId) {
        return this.presence.get(workspaceId)?.get(connectionId)?.userId === userId;
    }
    /** F5-01: a comment on this row changed. Ids only, never text. */
    broadcastComments(workspaceId, table, rowId) {
        this.workspaceStreams.get(workspaceId)?.subject.next({ type: 'comments', workspaceId, table, rowId });
    }
    /**
     * A user lost access to these workspaces (removed from or left the team):
     * end their streams for them. The teardown drops their presence entries
     * and broadcasts `presence gone`.
     */
    evictUser(userId, workspaceIds) {
        const ids = new Set(workspaceIds);
        let n = 0;
        for (const c of [...(this.userConns.get(userId) ?? [])]) {
            if (!ids.has(c.workspaceId))
                continue;
            c.kick.next();
            n++;
        }
        return n;
    }
    /** F5-02: payload-free `notify` to every open connection of these users. */
    notifyUsers(userIds) {
        for (const id of userIds) {
            const conns = this.userConns.get(id);
            if (!conns)
                continue;
            for (const c of conns)
                c.own.next({ type: 'notify' });
        }
    }
    /** Open-stream bookkeeping, for tests and diagnostics. */
    get stats() {
        let conns = 0;
        for (const s of this.userConns.values())
            conns += s.size;
        let presence = 0;
        for (const m of this.presence.values())
            presence += m.size;
        return { workspaces: this.workspaceStreams.size, userConnections: conns, presence, presenceWorkspaces: this.presence.size };
    }
    /**
     * Called by SyncService after a successful push. Notifies all subscribers
     * of the affected workspace that there are new changes to pull.
     */
    broadcastChange(workspaceId, newRevision) {
        const stream = this.workspaceStreams.get(workspaceId)?.subject;
        if (!stream)
            return; // no subscribers
        stream.next({
            type: 'change',
            workspaceId,
            newRevision: newRevision.toString(),
        });
    }
    /**
     * F8-04: the plan state of the account billing these workspaces changed.
     * Payload-free; only workspaces with open streams are touched. Clients
     * answer with one workspace-list refresh (older desktops ignore it).
     */
    broadcastAccount(workspaceIds) {
        let sent = 0;
        for (const id of workspaceIds) {
            const stream = this.workspaceStreams.get(id)?.subject;
            if (!stream)
                continue;
            stream.next({ type: 'account' });
            sent++;
        }
        return sent;
    }
    onModuleDestroy() {
        this.shutdown$.next();
        for (const { subject } of this.workspaceStreams.values()) {
            subject.complete();
        }
        this.workspaceStreams.clear();
        this.presence.clear();
        this.userConns.clear();
    }
};
exports.SyncStreamService = SyncStreamService;
exports.SyncStreamService = SyncStreamService = SyncStreamService_1 = __decorate([
    (0, common_1.Injectable)()
], SyncStreamService);
//# sourceMappingURL=sync-stream.service.js.map