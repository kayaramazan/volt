/** Input longer than this is cut (the renderer is not a place for megabytes). */
export declare const DOCS_MARKDOWN_MAX_CHARS = 200000;
export declare function escapeHtml(s: string): string;
/**
 * The href to emit, or null when the URL is not allowed. `allowed` lists the
 * schemes; `#` fragments pass for links only.
 */
export declare function safeUrl(raw: string | null | undefined, kind?: 'link' | 'image'): string | null;
/** Markdown to safe HTML. Synchronous; never throws on odd input. */
export declare function renderDocsMarkdown(md: string): string;
