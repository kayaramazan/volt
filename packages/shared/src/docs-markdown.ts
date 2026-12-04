// F6-00: the one markdown renderer for documentation (docs/decisions/F6.md).
// Used by the desktop docs modals and by the backend for published pages.
// XSS-safe by construction, with no sanitiser dependency:
//  - raw HTML (block and inline) is escaped, never passed through;
//  - link targets are limited to https:, http:, mailto: and #fragments;
//  - image targets to https: and http:; anything else renders as text;
//  - every attribute value is HTML-escaped, links get rel="noopener noreferrer nofollow".
//
// Exported as `@volt/shared/docs-markdown` (not from the package index) so
// `marked` loads only where docs are rendered.

import { Marked, type Tokens } from 'marked';

/** Input longer than this is cut (the renderer is not a place for megabytes). */
export const DOCS_MARKDOWN_MAX_CHARS = 200_000;

const ESCAPES: Record<string, string> = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' };

export function escapeHtml(s: string): string {
  return s.replace(/[&<>"']/g, (c) => ESCAPES[c]!);
}

/** Browsers drop tabs, newlines and other control characters inside a URL scheme. */
// eslint-disable-next-line no-control-regex
const STRIP = /[\u0000-\u0020\u007f-\u009f\u00ad\u200b-\u200f\u2028\u2029\ufeff]/g;

/**
 * The href to emit, or null when the URL is not allowed. `allowed` lists the
 * schemes; `#` fragments pass for links only.
 */
export function safeUrl(raw: string | null | undefined, kind: 'link' | 'image' = 'link'): string | null {
  if (!raw) return null;
  const href = raw.trim();
  const probe = href.replace(STRIP, '').toLowerCase();
  if (kind === 'link' && probe.startsWith('#')) return href;
  if (probe.startsWith('https:') || probe.startsWith('http:')) return href;
  if (kind === 'link' && probe.startsWith('mailto:')) return href;
  return null;
}

let instance: Marked | null = null;

function marked(): Marked {
  if (instance) return instance;
  const m = new Marked({ gfm: true, breaks: false, async: false });
  m.use({
    renderer: {
      // Raw HTML never reaches the output: show it as text.
      html(token: Tokens.HTML | Tokens.Tag): string {
        return escapeHtml(token.text);
      },
      link(this: { parser: { parseInline(t: Tokens.Generic[]): string } }, token: Tokens.Link): string {
        const inner = this.parser.parseInline(token.tokens as Tokens.Generic[]);
        const href = safeUrl(token.href, 'link');
        if (!href) return inner;
        const title = token.title ? ` title="${escapeHtml(token.title)}"` : '';
        return `<a href="${escapeHtml(href)}"${title} rel="noopener noreferrer nofollow">${inner}</a>`;
      },
      image(token: Tokens.Image): string {
        const href = safeUrl(token.href, 'image');
        const alt = escapeHtml(token.text ?? '');
        if (!href) return alt;
        const title = token.title ? ` title="${escapeHtml(token.title)}"` : '';
        return `<img src="${escapeHtml(href)}" alt="${alt}"${title} loading="lazy" referrerpolicy="no-referrer">`;
      },
    },
  });
  instance = m;
  return m;
}

/** Markdown to safe HTML. Synchronous; never throws on odd input. */
export function renderDocsMarkdown(md: string): string {
  const src = md.length > DOCS_MARKDOWN_MAX_CHARS ? md.slice(0, DOCS_MARKDOWN_MAX_CHARS) : md;
  try {
    return marked().parse(src, { async: false }) as string;
  } catch {
    return `<p>${escapeHtml(src)}</p>`;
  }
}
