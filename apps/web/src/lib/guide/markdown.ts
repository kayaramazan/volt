// Guide Markdown pipeline (pure, no fs). Rendering goes through the shared XSS-safe
// renderer; this file only prepares input and post-processes its trusted output.
import { escapeHtml, renderDocsMarkdown } from '@volt/shared/docs-markdown';
import { withBase } from '@/lib/base-path';

export type GuideMeta = { title: string; description: string; order: number; section: string; plan?: string };

export function parseFrontMatter(raw: string): { data: Record<string, string>; body: string } {
  const m = /^---\r?\n([\s\S]*?)\r?\n---\r?\n?([\s\S]*)$/.exec(raw);
  if (!m) return { data: {}, body: raw };
  const data: Record<string, string> = {};
  for (const line of m[1]!.split(/\r?\n/)) {
    const kv = /^([A-Za-z][\w-]*):\s*(.*)$/.exec(line);
    if (!kv) continue;
    let v = kv[2]!.trim();
    if (/^(".*"|'.*')$/.test(v) && v.length >= 2) v = v.slice(1, -1);
    data[kv[1]!] = v;
  }
  return { data, body: m[2]! };
}

export function toMeta(data: Record<string, string>, slug: string): GuideMeta {
  const order = Number(data.order);
  return {
    title: data.title || slug,
    description: data.description ?? '',
    order: Number.isFinite(order) ? order : 1000,
    section: data.section || 'Guide',
    ...(data.plan ? { plan: data.plan } : {}),
  };
}

export type GuideSection<T extends { meta: GuideMeta; slug: string }> = { name: string; pages: T[] };

/** Pages by (order, slug); sections by their lowest page order. */
export function sortPages<T extends { meta: GuideMeta; slug: string }>(pages: T[]): T[] {
  return [...pages].sort((a, b) => a.meta.order - b.meta.order || a.slug.localeCompare(b.slug));
}

export function groupSections<T extends { meta: GuideMeta; slug: string }>(pages: T[]): GuideSection<T>[] {
  const out: GuideSection<T>[] = [];
  for (const p of sortPages(pages)) {
    let s = out.find((x) => x.name === p.meta.section);
    if (!s) out.push((s = { name: p.meta.section, pages: [] }));
    s.pages.push(p);
  }
  return out;
}

const IMG_RE = /^[\w][\w.-]*\.(png|jpe?g|webp|gif|svg)$/i;

/** `name.png` -> light/dark pair when both `name-light.png` and `name-dark.png` exist. */
export function resolveImage(file: string, exists: (f: string) => boolean): { src: string; dark?: string } | null {
  const name = file.replace(/^\/?(guide\/)?/, '');
  if (!IMG_RE.test(name)) return null;
  const dot = name.lastIndexOf('.');
  const light = `${name.slice(0, dot)}-light${name.slice(dot)}`;
  const dark = `${name.slice(0, dot)}-dark${name.slice(dot)}`;
  if (exists(light) && exists(dark)) return { src: withBase(`/guide/${light}`), dark: withBase(`/guide/${dark}`) };
  return exists(name) ? { src: withBase(`/guide/${name}`) } : null;
}

// The shared renderer only emits http(s) URLs. Relative targets are swapped for this
// placeholder origin before rendering and resolved afterwards.
const MARK = 'https://guide.invalid/';

export function slugify(text: string): string {
  return (
    text
      .toLowerCase()
      .normalize('NFKD')
      .replace(/[̀-ͯ]/g, '')
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-+|-+$/g, '') || 'section'
  );
}

export type TocItem = { id: string; text: string; level: 2 | 3 };

function decodeEntities(s: string): string {
  return s.replace(/&(amp|lt|gt|quot|#39);/g, (_, e: string) => ({ amp: '&', lt: '<', gt: '>', quot: '"', '#39': "'" })[e]!);
}

export function renderGuide(body: string, exists: (file: string) => boolean): { html: string; toc: TocItem[] } {
  // 1. Prepare: relative image/link targets (outside fenced code) -> placeholder origin.
  const prepared = body
    .split(/(^```[\s\S]*?^```|^~~~[\s\S]*?^~~~)/m)
    .map((part, i) =>
      i % 2 === 1
        ? part
        : part
            .replace(/(!\[[^\]]*\]\()([^)\s]+)/g, (m, pre: string, t: string) =>
              /^[a-z][a-z0-9+.-]*:/i.test(t) ? m : `${pre}${MARK}img/${encodeURIComponent(t)}`,
            )
            .replace(/(?<!!)(\[[^\]]*\]\()(\/(?!\/)[^)\s]*)/g, (_, pre: string, t: string) => `${pre}${MARK}link${t}`),
    )
    .join('');
  let html = renderDocsMarkdown(prepared);

  // 2. Resolve placeholders.
  html = html.replace(/<img src="https:\/\/guide\.invalid\/img\/([^"]*)" alt="([^"]*)"([^>]*)>/g, (_, enc: string, alt: string, rest: string) => {
    let file = '';
    try {
      file = decodeURIComponent(decodeEntities(enc));
    } catch {
      /* falls through to the alt text */
    }
    const img = resolveImage(file, exists);
    if (!img) return alt;
    const tag = `<img src="${escapeHtml(img.src)}" alt="${alt}"${rest.replace(/ referrerpolicy="[^"]*"/, '')} decoding="async">`;
    return img.dark ? `<picture><source media="(prefers-color-scheme: dark)" srcset="${escapeHtml(img.dark)}">${tag}</picture>` : tag;
  });
  html = html.replace(/<a href="https:\/\/guide\.invalid\/link(\/[^"]*)"([^>]*?) rel="[^"]*">/g, (_, path: string, rest: string) => `<a href="${withBase(path)}"${rest}>`);
  // Unresolved leftovers must never survive as links.
  html = html.replace(/https:\/\/guide\.invalid\/\S*/g, '');

  // 3. Headings (h2/h3 get ids and are collected for the ToC), callouts, plan badges.
  const toc: TocItem[] = [];
  const used = new Set<string>();
  html = html.replace(/<h([1-6])>([\s\S]*?)<\/h\1>/g, (_, lvl: string, inner: string) => {
    const text = decodeEntities(inner.replace(/<[^>]+>/g, '')).trim();
    let id = slugify(text);
    for (let n = 2; used.has(id); n++) id = `${slugify(text)}-${n}`;
    used.add(id);
    if (lvl === '2' || lvl === '3') toc.push({ id, text, level: Number(lvl) as 2 | 3 });
    return `<h${lvl} id="${id}">${inner}<a class="anchor" href="#${id}" aria-label="Link to this section">#</a></h${lvl}>`;
  });
  const KINDS: Record<string, string> = { note: 'note', tip: 'tip', warning: 'warning', important: 'warning' };
  html = html.replace(/<blockquote>\s*<p><strong>(Note|Tip|Warning|Important)<\/strong>/gi, (_, k: string) => {
    const kind = KINDS[k.toLowerCase()]!;
    return `<blockquote class="callout callout-${kind}" role="note"><p><strong>${k}</strong>`;
  });
  html = html
    .split(/(<pre>[\s\S]*?<\/pre>|<code>[\s\S]*?<\/code>)/)
    .map((part, i) => (i % 2 === 1 ? part : part.replace(/\{plan:\s*([A-Za-z][\w ]{0,24}?)\s*\}/g, '<span class="plan-badge">$1</span>')))
    .join('');
  return { html, toc };
}
