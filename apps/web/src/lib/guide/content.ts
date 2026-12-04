// Reads content/guide/*.md at build time (static export; never imported by client code).
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { groupSections, parseFrontMatter, renderGuide, sortPages, toMeta, type GuideMeta, type TocItem } from './markdown';

const DIR = path.join(process.cwd(), 'content', 'guide');
const PUBLIC = path.join(process.cwd(), 'public', 'guide');

export type GuidePage = { slug: string; meta: GuideMeta; html: string; toc: TocItem[] };

let cache: GuidePage[] | null = null;

export function allGuidePages(): GuidePage[] {
  if (cache) return cache;
  const files = readdirSync(DIR).filter((f) => f.endsWith('.md') && f.toLowerCase() !== 'readme.md');
  const pages = files.map((f) => {
    const slug = f.slice(0, -3);
    const { data, body } = parseFrontMatter(readFileSync(path.join(DIR, f), 'utf8'));
    const { html, toc } = renderGuide(body, (name) => existsSync(path.join(PUBLIC, name)));
    return { slug, meta: toMeta(data, slug), html, toc };
  });
  return (cache = sortPages(pages));
}

export const guideSections = () => groupSections(allGuidePages());

export function guideNeighbours(slug: string): { prev?: GuidePage; next?: GuidePage } {
  const list = allGuidePages();
  const i = list.findIndex((p) => p.slug === slug);
  return { prev: list[i - 1], next: list[i + 1] };
}
