import { z } from 'zod';

// F6 sharing (docs/decisions/F6.md): folder permissions (F6-02) and public
// documentation pages (F6-04). The share link (F6-01) has no server state.

const uuid = z.string().uuid();

/** Most members a folder's `editors` list may name. */
export const FOLDER_EDITORS_MAX = 100;
/** Hard cap on requests in one published page. */
export const DOCS_MAX_REQUESTS = 2_000;
/** Cap on the stored HTML of one published page (bytes). */
export const DOCS_MAX_HTML_BYTES = 2 * 1024 * 1024;
/** Cap on one body or example shown on a public page (bytes). */
export const DOCS_MAX_BODY_BYTES = 64 * 1024;
/** Published pages listed per workspace. */
export const DOCS_LIST_MAX = 50;

/**
 * `share` of a workspace in `GET /api/workspaces`: what the account's plan
 * allows. Absent from an older backend: the desktop hides the features (this
 * is also the rollback path).
 */
export const WorkspaceShare = z.object({
  /** Publish documentation pages (Pro and up). */
  publish: z.boolean(),
  /** Folder permissions (Business). */
  folderAcl: z.boolean(),
  /** Fork and merge (Business; F6b). */
  forks: z.boolean(),
});
export type WorkspaceShare = z.infer<typeof WorkspaceShare>;

// ─────────────────────────────────────────────────────────
// F6-02 folder access
// ─────────────────────────────────────────────────────────

/** `PUT /sync/folder-access`. `editors: null` removes the rule; `[]` = owners only. */
export const FolderAccessInput = z.object({
  workspaceId: uuid,
  collectionId: uuid,
  editors: z.array(uuid).max(FOLDER_EDITORS_MAX).nullable(),
});
export type FolderAccessInput = z.infer<typeof FolderAccessInput>;

export const FolderAccessOutput = z.object({
  collectionId: uuid,
  /** Stored list (ids filtered to current team members, de-duplicated) or null. */
  editors: z.array(uuid).nullable(),
  /** New workspace revision (unchanged when the rule did not change). */
  newRevision: z.string(),
});
export type FolderAccessOutput = z.infer<typeof FolderAccessOutput>;

// ─────────────────────────────────────────────────────────
// F6-04 published documentation
// ─────────────────────────────────────────────────────────

export const DocsOptions = z.object({
  /** Include request bodies and saved examples (off by default). */
  bodies: z.boolean().default(false),
});
export type DocsOptions = z.infer<typeof DocsOptions>;

export const DocsPublishInput = z.object({
  workspaceId: uuid,
  collectionId: uuid,
  options: DocsOptions.default({}),
});
export type DocsPublishInput = z.infer<typeof DocsPublishInput>;

export const DocsUnpublishQuery = z.object({
  workspaceId: uuid,
  collectionId: uuid,
});
export type DocsUnpublishQuery = z.infer<typeof DocsUnpublishQuery>;

export const DocsListQuery = z.object({ workspaceId: uuid });
export type DocsListQuery = z.infer<typeof DocsListQuery>;

/** `POST /docs/preview`: what a publish would contain. */
export const DocsPreview = z.object({
  title: z.string(),
  folders: z.number().int(),
  requests: z.number().int(),
  /** Values replaced by `•••` (secret-looking keys, URL credentials). */
  redactions: z.number().int(),
  /** Bodies and examples included. */
  bodies: z.boolean(),
  /** Size of the HTML that would be stored. */
  htmlBytes: z.number().int(),
  /** Plain text of everything that would be public; for the desktop secret
   *  scan. Never stored or logged. */
  text: z.string(),
});
export type DocsPreview = z.infer<typeof DocsPreview>;

export const PublishedDocView = z.object({
  collectionId: uuid,
  slug: z.string(),
  /** Path of the public page, `/d/<slug>`; the client prefixes the API origin. */
  path: z.string(),
  title: z.string(),
  bodies: z.boolean(),
  sourceRevision: z.string(),
  publishedAt: z.string(),
  updatedAt: z.string(),
  /** F6b-00: present when the page is offline: 'plan' = the account's plan no longer includes published pages. */
  offlineReason: z.literal('plan').optional(),
});
export type PublishedDocView = z.infer<typeof PublishedDocView>;

export const PublishedDocList = z.object({ items: z.array(PublishedDocView) });
export type PublishedDocList = z.infer<typeof PublishedDocList>;
