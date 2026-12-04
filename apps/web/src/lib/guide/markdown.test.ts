import { describe, expect, it } from 'vitest';
import { groupSections, parseFrontMatter, renderGuide, resolveImage, slugify, sortPages, toMeta } from './markdown';

const none = () => false;

describe('front matter', () => {
  it('parses fields, quotes and body', () => {
    const { data, body } = parseFrontMatter('---\ntitle: "Hello: world"\norder: 5\nplan: Business\n---\n# Body\n');
    expect(data).toEqual({ title: 'Hello: world', order: '5', plan: 'Business' });
    expect(body).toBe('# Body\n');
  });
  it('returns the whole text without front matter and defaults meta', () => {
    expect(parseFrontMatter('# x').body).toBe('# x');
    expect(toMeta({}, 'abc')).toEqual({ title: 'abc', description: '', order: 1000, section: 'Guide' });
    expect(toMeta({ order: 'x', plan: 'Pro' }, 'a')).toMatchObject({ order: 1000, plan: 'Pro' });
  });
});

describe('ordering', () => {
  const p = (slug: string, order: number, section: string) => ({ slug, meta: toMeta({ order: String(order), section }, slug) });
  it('sorts by order then slug and groups by first appearance', () => {
    const pages = [p('b', 20, 'Two'), p('z', 10, 'One'), p('a', 20, 'One'), p('c', 20, 'Two')];
    expect(sortPages(pages).map((x) => x.slug)).toEqual(['z', 'a', 'b', 'c']);
    expect(groupSections(pages).map((s) => [s.name, s.pages.map((x) => x.slug)])).toEqual([
      ['One', ['z', 'a']],
      ['Two', ['b', 'c']],
    ]);
  });
});

describe('safe rendering', () => {
  it('escapes raw html and scripts', () => {
    const { html } = renderGuide('<script>alert(1)</script>\n\n<img src=x onerror=alert(1)>\n\n[x](javascript:alert(1))', none);
    expect(html).not.toMatch(/<script|<img/i);
    expect(html).not.toContain('href="javascript');
  });
  it('keeps internal links, drops placeholder leftovers', () => {
    const { html } = renderGuide('[a](/guide/faq/) [b](//evil.com)', none);
    expect(html).toContain('<a href="/guide/faq/">a</a>');
    expect(html).not.toContain('guide.invalid');
  });
  it('adds heading ids, unique, and a toc for h2/h3', () => {
    const { html, toc } = renderGuide('## Setup\n\n### Setup\n\n#### Deep', none);
    expect(html).toContain('<h2 id="setup">');
    expect(html).toContain('<h3 id="setup-2">');
    expect(toc).toEqual([
      { id: 'setup', text: 'Setup', level: 2 },
      { id: 'setup-2', text: 'Setup', level: 3 },
    ]);
    expect(slugify('Ünïcode & more!')).toBe('unicode-more');
  });
  it('marks callouts and plan badges, not inside code', () => {
    const { html } = renderGuide('> **Tip** be quick\n\nNeeds {plan: Business}.\n\n`{plan: Pro}`', none);
    expect(html).toContain('callout callout-tip');
    expect(html).toContain('<span class="plan-badge">Business</span>');
    expect(html).toContain('<code>{plan: Pro}</code>');
  });
  it('leaves fenced code untouched', () => {
    const { html } = renderGuide('```\n![a](b.png)\n```', none);
    expect(html).toContain('![a](b.png)');
  });
});

describe('images', () => {
  const have = (...f: string[]) => (n: string) => f.includes(n);
  it('resolves light/dark variants', () => {
    expect(resolveImage('shot.png', have('shot-light.png', 'shot-dark.png'))).toEqual({ src: '/guide/shot-light.png', dark: '/guide/shot-dark.png' });
  });
  it('falls back to the plain file, and rejects missing or unsafe names', () => {
    expect(resolveImage('shot.png', have('shot.png', 'shot-light.png'))).toEqual({ src: '/guide/shot.png' });
    expect(resolveImage('shot.png', none)).toBeNull();
    expect(resolveImage('../secret.png', () => true)).toBeNull();
  });
  it('renders <picture> and falls back to alt text', () => {
    const both = renderGuide('![Alt](shot.png)', have('shot-light.png', 'shot-dark.png')).html;
    expect(both).toContain('<picture><source media="(prefers-color-scheme: dark)" srcset="/guide/shot-dark.png">');
    expect(both).toContain('src="/guide/shot-light.png" alt="Alt"');
    expect(renderGuide('![Alt](nope.png)', none).html).toContain('<p>Alt</p>');
    expect(renderGuide('![r](https://x.com/a.png)', none).html).toContain('src="https://x.com/a.png"');
  });
});
