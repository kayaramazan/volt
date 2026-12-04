import { z } from 'zod';
/** Most members a folder's `editors` list may name. */
export declare const FOLDER_EDITORS_MAX = 100;
/** Hard cap on requests in one published page. */
export declare const DOCS_MAX_REQUESTS = 2000;
/** Cap on the stored HTML of one published page (bytes). */
export declare const DOCS_MAX_HTML_BYTES: number;
/** Cap on one body or example shown on a public page (bytes). */
export declare const DOCS_MAX_BODY_BYTES: number;
/** Published pages listed per workspace. */
export declare const DOCS_LIST_MAX = 50;
/**
 * `share` of a workspace in `GET /api/workspaces`: what the account's plan
 * allows. Absent from an older backend: the desktop hides the features (this
 * is also the rollback path).
 */
export declare const WorkspaceShare: z.ZodObject<{
    /** Publish documentation pages (Pro and up). */
    publish: z.ZodBoolean;
    /** Folder permissions (Business). */
    folderAcl: z.ZodBoolean;
    /** Fork and merge (Business; F6b). */
    forks: z.ZodBoolean;
}, "strip", z.ZodTypeAny, {
    publish: boolean;
    folderAcl: boolean;
    forks: boolean;
}, {
    publish: boolean;
    folderAcl: boolean;
    forks: boolean;
}>;
export type WorkspaceShare = z.infer<typeof WorkspaceShare>;
/** `PUT /sync/folder-access`. `editors: null` removes the rule; `[]` = owners only. */
export declare const FolderAccessInput: z.ZodObject<{
    workspaceId: z.ZodString;
    collectionId: z.ZodString;
    editors: z.ZodNullable<z.ZodArray<z.ZodString, "many">>;
}, "strip", z.ZodTypeAny, {
    workspaceId: string;
    collectionId: string;
    editors: string[] | null;
}, {
    workspaceId: string;
    collectionId: string;
    editors: string[] | null;
}>;
export type FolderAccessInput = z.infer<typeof FolderAccessInput>;
export declare const FolderAccessOutput: z.ZodObject<{
    collectionId: z.ZodString;
    /** Stored list (ids filtered to current team members, de-duplicated) or null. */
    editors: z.ZodNullable<z.ZodArray<z.ZodString, "many">>;
    /** New workspace revision (unchanged when the rule did not change). */
    newRevision: z.ZodString;
}, "strip", z.ZodTypeAny, {
    collectionId: string;
    editors: string[] | null;
    newRevision: string;
}, {
    collectionId: string;
    editors: string[] | null;
    newRevision: string;
}>;
export type FolderAccessOutput = z.infer<typeof FolderAccessOutput>;
export declare const DocsOptions: z.ZodObject<{
    /** Include request bodies and saved examples (off by default). */
    bodies: z.ZodDefault<z.ZodBoolean>;
}, "strip", z.ZodTypeAny, {
    bodies: boolean;
}, {
    bodies?: boolean | undefined;
}>;
export type DocsOptions = z.infer<typeof DocsOptions>;
export declare const DocsPublishInput: z.ZodObject<{
    workspaceId: z.ZodString;
    collectionId: z.ZodString;
    options: z.ZodDefault<z.ZodObject<{
        /** Include request bodies and saved examples (off by default). */
        bodies: z.ZodDefault<z.ZodBoolean>;
    }, "strip", z.ZodTypeAny, {
        bodies: boolean;
    }, {
        bodies?: boolean | undefined;
    }>>;
}, "strip", z.ZodTypeAny, {
    options: {
        bodies: boolean;
    };
    workspaceId: string;
    collectionId: string;
}, {
    workspaceId: string;
    collectionId: string;
    options?: {
        bodies?: boolean | undefined;
    } | undefined;
}>;
export type DocsPublishInput = z.infer<typeof DocsPublishInput>;
export declare const DocsUnpublishQuery: z.ZodObject<{
    workspaceId: z.ZodString;
    collectionId: z.ZodString;
}, "strip", z.ZodTypeAny, {
    workspaceId: string;
    collectionId: string;
}, {
    workspaceId: string;
    collectionId: string;
}>;
export type DocsUnpublishQuery = z.infer<typeof DocsUnpublishQuery>;
export declare const DocsListQuery: z.ZodObject<{
    workspaceId: z.ZodString;
}, "strip", z.ZodTypeAny, {
    workspaceId: string;
}, {
    workspaceId: string;
}>;
export type DocsListQuery = z.infer<typeof DocsListQuery>;
/** `POST /docs/preview`: what a publish would contain. */
export declare const DocsPreview: z.ZodObject<{
    title: z.ZodString;
    folders: z.ZodNumber;
    requests: z.ZodNumber;
    /** Values replaced by `•••` (secret-looking keys, URL credentials). */
    redactions: z.ZodNumber;
    /** Bodies and examples included. */
    bodies: z.ZodBoolean;
    /** Size of the HTML that would be stored. */
    htmlBytes: z.ZodNumber;
    /** Plain text of everything that would be public; for the desktop secret
     *  scan. Never stored or logged. */
    text: z.ZodString;
}, "strip", z.ZodTypeAny, {
    text: string;
    bodies: boolean;
    title: string;
    folders: number;
    requests: number;
    redactions: number;
    htmlBytes: number;
}, {
    text: string;
    bodies: boolean;
    title: string;
    folders: number;
    requests: number;
    redactions: number;
    htmlBytes: number;
}>;
export type DocsPreview = z.infer<typeof DocsPreview>;
export declare const PublishedDocView: z.ZodObject<{
    collectionId: z.ZodString;
    slug: z.ZodString;
    /** Path of the public page, `/d/<slug>`; the client prefixes the API origin. */
    path: z.ZodString;
    title: z.ZodString;
    bodies: z.ZodBoolean;
    sourceRevision: z.ZodString;
    publishedAt: z.ZodString;
    updatedAt: z.ZodString;
    /** F6b-00: present when the page is offline: 'plan' = the account's plan no longer includes published pages. */
    offlineReason: z.ZodOptional<z.ZodLiteral<"plan">>;
}, "strip", z.ZodTypeAny, {
    path: string;
    collectionId: string;
    bodies: boolean;
    title: string;
    slug: string;
    sourceRevision: string;
    publishedAt: string;
    updatedAt: string;
    offlineReason?: "plan" | undefined;
}, {
    path: string;
    collectionId: string;
    bodies: boolean;
    title: string;
    slug: string;
    sourceRevision: string;
    publishedAt: string;
    updatedAt: string;
    offlineReason?: "plan" | undefined;
}>;
export type PublishedDocView = z.infer<typeof PublishedDocView>;
export declare const PublishedDocList: z.ZodObject<{
    items: z.ZodArray<z.ZodObject<{
        collectionId: z.ZodString;
        slug: z.ZodString;
        /** Path of the public page, `/d/<slug>`; the client prefixes the API origin. */
        path: z.ZodString;
        title: z.ZodString;
        bodies: z.ZodBoolean;
        sourceRevision: z.ZodString;
        publishedAt: z.ZodString;
        updatedAt: z.ZodString;
        /** F6b-00: present when the page is offline: 'plan' = the account's plan no longer includes published pages. */
        offlineReason: z.ZodOptional<z.ZodLiteral<"plan">>;
    }, "strip", z.ZodTypeAny, {
        path: string;
        collectionId: string;
        bodies: boolean;
        title: string;
        slug: string;
        sourceRevision: string;
        publishedAt: string;
        updatedAt: string;
        offlineReason?: "plan" | undefined;
    }, {
        path: string;
        collectionId: string;
        bodies: boolean;
        title: string;
        slug: string;
        sourceRevision: string;
        publishedAt: string;
        updatedAt: string;
        offlineReason?: "plan" | undefined;
    }>, "many">;
}, "strip", z.ZodTypeAny, {
    items: {
        path: string;
        collectionId: string;
        bodies: boolean;
        title: string;
        slug: string;
        sourceRevision: string;
        publishedAt: string;
        updatedAt: string;
        offlineReason?: "plan" | undefined;
    }[];
}, {
    items: {
        path: string;
        collectionId: string;
        bodies: boolean;
        title: string;
        slug: string;
        sourceRevision: string;
        publishedAt: string;
        updatedAt: string;
        offlineReason?: "plan" | undefined;
    }[];
}>;
export type PublishedDocList = z.infer<typeof PublishedDocList>;
