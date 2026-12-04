"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.PublishedDocList = exports.PublishedDocView = exports.DocsPreview = exports.DocsListQuery = exports.DocsUnpublishQuery = exports.DocsPublishInput = exports.DocsOptions = exports.FolderAccessOutput = exports.FolderAccessInput = exports.WorkspaceShare = exports.DOCS_LIST_MAX = exports.DOCS_MAX_BODY_BYTES = exports.DOCS_MAX_HTML_BYTES = exports.DOCS_MAX_REQUESTS = exports.FOLDER_EDITORS_MAX = void 0;
const zod_1 = require("zod");
// F6 sharing (docs/decisions/F6.md): folder permissions (F6-02) and public
// documentation pages (F6-04). The share link (F6-01) has no server state.
const uuid = zod_1.z.string().uuid();
/** Most members a folder's `editors` list may name. */
exports.FOLDER_EDITORS_MAX = 100;
/** Hard cap on requests in one published page. */
exports.DOCS_MAX_REQUESTS = 2_000;
/** Cap on the stored HTML of one published page (bytes). */
exports.DOCS_MAX_HTML_BYTES = 2 * 1024 * 1024;
/** Cap on one body or example shown on a public page (bytes). */
exports.DOCS_MAX_BODY_BYTES = 64 * 1024;
/** Published pages listed per workspace. */
exports.DOCS_LIST_MAX = 50;
/**
 * `share` of a workspace in `GET /api/workspaces`: what the account's plan
 * allows. Absent from an older backend: the desktop hides the features (this
 * is also the rollback path).
 */
exports.WorkspaceShare = zod_1.z.object({
    /** Publish documentation pages (Pro and up). */
    publish: zod_1.z.boolean(),
    /** Folder permissions (Business). */
    folderAcl: zod_1.z.boolean(),
    /** Fork and merge (Business; F6b). */
    forks: zod_1.z.boolean(),
});
// ─────────────────────────────────────────────────────────
// F6-02 folder access
// ─────────────────────────────────────────────────────────
/** `PUT /sync/folder-access`. `editors: null` removes the rule; `[]` = owners only. */
exports.FolderAccessInput = zod_1.z.object({
    workspaceId: uuid,
    collectionId: uuid,
    editors: zod_1.z.array(uuid).max(exports.FOLDER_EDITORS_MAX).nullable(),
});
exports.FolderAccessOutput = zod_1.z.object({
    collectionId: uuid,
    /** Stored list (ids filtered to current team members, de-duplicated) or null. */
    editors: zod_1.z.array(uuid).nullable(),
    /** New workspace revision (unchanged when the rule did not change). */
    newRevision: zod_1.z.string(),
});
// ─────────────────────────────────────────────────────────
// F6-04 published documentation
// ─────────────────────────────────────────────────────────
exports.DocsOptions = zod_1.z.object({
    /** Include request bodies and saved examples (off by default). */
    bodies: zod_1.z.boolean().default(false),
});
exports.DocsPublishInput = zod_1.z.object({
    workspaceId: uuid,
    collectionId: uuid,
    options: exports.DocsOptions.default({}),
});
exports.DocsUnpublishQuery = zod_1.z.object({
    workspaceId: uuid,
    collectionId: uuid,
});
exports.DocsListQuery = zod_1.z.object({ workspaceId: uuid });
/** `POST /docs/preview`: what a publish would contain. */
exports.DocsPreview = zod_1.z.object({
    title: zod_1.z.string(),
    folders: zod_1.z.number().int(),
    requests: zod_1.z.number().int(),
    /** Values replaced by `•••` (secret-looking keys, URL credentials). */
    redactions: zod_1.z.number().int(),
    /** Bodies and examples included. */
    bodies: zod_1.z.boolean(),
    /** Size of the HTML that would be stored. */
    htmlBytes: zod_1.z.number().int(),
    /** Plain text of everything that would be public; for the desktop secret
     *  scan. Never stored or logged. */
    text: zod_1.z.string(),
});
exports.PublishedDocView = zod_1.z.object({
    collectionId: uuid,
    slug: zod_1.z.string(),
    /** Path of the public page, `/d/<slug>`; the client prefixes the API origin. */
    path: zod_1.z.string(),
    title: zod_1.z.string(),
    bodies: zod_1.z.boolean(),
    sourceRevision: zod_1.z.string(),
    publishedAt: zod_1.z.string(),
    updatedAt: zod_1.z.string(),
    /** F6b-00: present when the page is offline: 'plan' = the account's plan no longer includes published pages. */
    offlineReason: zod_1.z.literal('plan').optional(),
});
exports.PublishedDocList = zod_1.z.object({ items: zod_1.z.array(exports.PublishedDocView) });
//# sourceMappingURL=share.js.map