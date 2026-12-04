// F6a unit tests (no DB): safe markdown, redaction, page rendering, the pure
// folder-ACL walk, the TTL cache, plan gating and the /l item page.
import { describe, it, expect } from 'vitest';
import { PLANS, SYNC_VERSION, FOLDER_ACL_MIN_SERVER, DOCS_MAX_BODY_BYTES } from '@volt/shared';
import { renderDocsMarkdown, safeUrl, escapeHtml } from '@volt/shared/docs-markdown';
import { Redactions, redactUrl, redactValue } from '../src/docs/redact';
import { boundText, renderDocsPage, subtreeIds, type DocsRequestRow } from '../src/docs/docs-render';
import { FolderAcl, ACL_MAX_DEPTH, type AclNode } from '../src/sync/folder-acl';
import { TtlCache } from '../src/common/ttl-cache';
import { EntitlementService } from '../src/entitlements/entitlement.service';
import { newSlug, SLUG_RE } from '../src/docs/docs.service';
import { DOCS_PAGE_CSP } from '../src/docs/docs.controller';

describe('renderDocsMarkdown (XSS-safe)', () => {
  const render = renderDocsMarkdown;
  const noActive = (html: string) => {
    expect(html).not.toMatch(/<script/i);
    expect(html).not.toMatch(/<iframe|<object|<embed|<form|<style|<svg|<math|<link|<meta/i);
    // no real tag carries an on* attribute (attribute values are stripped first: escaped text may mention one)
    expect(html.replace(/="[^"]*"/g, '=""')).not.toMatch(/<[a-z][^>]*\son[a-z]+\s*=/i);
    expect(html).not.toMatch(/href="\s*(javascript|data|vbscript):/i);
  };

  it('renders ordinary markdown', () => {
    const h = render('# Title\n\n**bold** and `code`\n\n- a\n- b\n\n```js\nconst x = 1 < 2;\n```');
    expect(h).toContain('<h1>Title</h1>');
    expect(h).toContain('<strong>bold</strong>');
    expect(h).toContain('<li>a</li>');
    expect(h).toContain('1 &lt; 2');
  });

  it.each([
    '<script>alert(1)</script>',
    '<img src=x onerror=alert(1)>',
    '<iframe src="https://evil.example"></iframe>',
    '<a href="javascript:alert(1)">x</a>',
    '<form action="https://evil.example"><input name=p></form>',
    '<style>body{display:none}</style>',
    '<svg onload=alert(1)>',
    '<details open ontoggle=alert(1)>',
    '<div style="position:fixed;inset:0">overlay</div>',
  ])('escapes raw HTML: %s', (payload) => {
    const h = render(payload);
    noActive(h);
    expect(h).toContain('&lt;');
  });

  it('escapes raw HTML inside paragraphs, lists, tables and blockquotes', () => {
    const h = render('text <b onclick="x()">b</b>\n\n- <img src=x onerror=1>\n\n> <script>1</script>\n\n| a |\n|---|\n| <iframe></iframe> |');
    noActive(h);
  });

  it.each([
    '[x](javascript:alert(1))',
    '[x](JaVaScRiPt:alert(1))',
    '[x](java\tscript:alert(1))',
    '[x](  javascript:alert(1))',
    '[x](data:text/html;base64,PHNjcmlwdD4=)',
    '[x](vbscript:msgbox)',
    '[x](file:///etc/passwd)',
    '[x](//evil.example/a)',
    '[x](/relative/path)',
    '[x][ref]\n\n[ref]: javascript:alert(1)',
    '<javascript:alert(1)>',
    '[x](&#106;avascript:alert(1))',
    '[x](​javascript:alert(1))',
  ])('drops a link with a disallowed target: %s', (md) => {
    const h = render(md);
    noActive(h);
    expect(h).not.toMatch(/<a /);
  });

  it('keeps https, http, mailto and fragment links, with rel and escaped attributes', () => {
    const h = render('[a](https://example.com/p?x=1&y="2") [b](http://example.com) [c](mailto:a@b.c) [d](#section)');
    expect(h).toContain('href="https://example.com/p?x=1&amp;y=&quot;2&quot;"');
    expect(h).toContain('href="http://example.com"');
    expect(h).toContain('href="mailto:a@b.c"');
    expect(h).toContain('href="#section"');
    expect(h.match(/rel="noopener noreferrer nofollow"/g)).toHaveLength(4);
  });

  it('cannot break out of an attribute through the title or href', () => {
    const h = render('[x](https://a.example "t\\" onmouseover=\\"alert(1)")');
    noActive(h);
    expect(h).not.toMatch(/"\s+onmouseover/);
  });

  it('allows https and http images only, with lazy loading and no referrer', () => {
    expect(render('![a](https://example.com/i.png)')).toContain('<img src="https://example.com/i.png" alt="a"');
    expect(render('![a](https://example.com/i.png)')).toContain('referrerpolicy="no-referrer"');
    for (const bad of ['data:image/svg+xml;base64,AAAA', 'javascript:alert(1)', '#x', 'mailto:a@b.c', '/local.png']) {
      const h = render(`![alt text](${bad})`);
      expect(h).not.toMatch(/<img/);
      expect(h).toContain('alt text');
    }
    const h = render('![x" onerror="alert(1)](https://example.com/i.png)');
    noActive(h);
  });

  it('escapes autolinked and code content', () => {
    noActive(render('`<script>alert(1)</script>`\n\n    <img src=x onerror=1>\n\nhttps://example.com/<script>'));
  });

  it('never throws and bounds the input', () => {
    expect(() => render('\u0000'.repeat(10))).not.toThrow();
    expect(render('a'.repeat(500_000)).length).toBeLessThan(300_000);
    expect(render('')).toBe('');
  });

  it('safeUrl and escapeHtml helpers', () => {
    expect(safeUrl('https://x.test')).toBe('https://x.test');
    expect(safeUrl('#a')).toBe('#a');
    expect(safeUrl('#a', 'image')).toBeNull();
    expect(safeUrl('mailto:a@b.c', 'image')).toBeNull();
    expect(safeUrl('')).toBeNull();
    expect(escapeHtml(`<a href="x">'&`)).toBe('&lt;a href=&quot;x&quot;&gt;&#39;&amp;');
  });
});

describe('redaction rules', () => {
  it('hides values of secret-looking keys and keeps placeholders', () => {
    const r = new Redactions();
    for (const k of ['Authorization', 'X-Api-Key', 'access_token', 'client_secret', 'password', 'Cookie', 'session_id', 'signature']) {
      expect(redactValue(k, 'real-value', r)).toBe('•••');
    }
    expect(redactValue('Accept', 'application/json', r)).toBe('application/json');
    expect(redactValue('Authorization', '{{token}}', r)).toBe('{{token}}');
    expect(redactValue('Authorization', '', r)).toBe('');
    expect(r.count).toBe(8);
  });

  it('redacts URL credentials and secret query or fragment values', () => {
    const r = new Redactions();
    expect(redactUrl('https://user:pw@host.test/a?api_key=abc&page=2#access_token=zzz', r)).toBe(
      'https://•••@host.test/a?api_key=•••&page=2#access_token=•••',
    );
    expect(redactUrl('{{baseUrl}}/users/:id?token={{t}}&x=1', r)).toBe('{{baseUrl}}/users/:id?token={{t}}&x=1');
    expect(redactUrl('https://{{u}}:{{p}}@host.test', r)).toBe('https://{{u}}:{{p}}@host.test');
    expect(redactUrl('https://host.test/a?%74oken=abc', r)).toBe('https://host.test/a?%74oken=•••');
    expect(r.count).toBe(4);
  });
});

describe('published page rendering', () => {
  const req = (over: Partial<DocsRequestRow>): DocsRequestRow => ({
    id: 'r', collectionId: 'root', name: 'Get user', method: 'GET', url: 'https://api.test/u?token=abc',
    headers: [], queryParams: [], pathVariables: [], bodyType: 'none', body: {}, auth: { type: 'none' },
    description: '', examples: [], sortOrder: 0, ...over,
  });
  const folders = [
    { id: 'root', parentId: null, name: 'My <API>', description: 'Root **docs**', sortOrder: 0 },
    { id: 'sub', parentId: 'root', name: 'Users', description: '', sortOrder: 0 },
  ];
  const page = (requests: DocsRequestRow[], bodies = false) =>
    renderDocsPage({ rootId: 'root', folders, requests, options: { bodies }, publishedAt: new Date('2026-12-04T10:00:00Z') });

  it('is an inert, noindex page with a skip link and no script or inline style', () => {
    const p = page([req({}), req({ id: 'r2', collectionId: 'sub', name: 'List', method: 'POST' })]);
    expect(p.html).toContain('<meta name="robots" content="noindex, nofollow">');
    expect(p.html).toContain('<title>My &lt;API&gt;</title>');
    expect(p.html).toContain('href="/d/app.css"');
    expect(p.html).not.toMatch(/<script|style=|\son[a-z]+=/i);
    expect(p.html).toContain('Last updated 2026-12-04 (UTC)');
    expect(p.requests).toBe(2);
    expect(p.folders).toBe(2);
    expect(p.html).toContain('<strong>docs</strong>');
  });

  it('escapes names, URLs and descriptions from the workspace', () => {
    const p = page([
      req({
        name: '<img src=x onerror=alert(1)>',
        method: 'GE"T',
        url: '"><script>alert(1)</script>',
        description: '<script>alert(2)</script> [x](javascript:alert(3))',
        queryParams: [{ key: '<b>', value: '<i>', enabled: true, description: '<u>' }],
      }),
    ]);
    expect(p.html).not.toMatch(/<script|<img src=x|<b>|<i>|<u>/);
    expect(p.html).toContain('m-OTHER');
  });

  it('redacts secret-looking values and never shows variables, scripts or auth values', () => {
    const p = page([
      req({
        headers: [
          { key: 'Authorization', value: 'Bearer abc123', enabled: true },
          { key: 'Accept', value: 'application/json', enabled: true },
          { key: 'X-Off', value: 'hidden', enabled: false },
        ],
        auth: { type: 'bearer', token: 'tok-SECRET' },
        preRequestScript: 'volt.globals.set("x","SCRIPT-SECRET")',
      } as never),
    ]);
    expect(p.html).toContain('•••');
    expect(p.html).toContain('application/json');
    expect(p.html).not.toContain('abc123');
    expect(p.html).not.toContain('tok-SECRET');
    expect(p.html).not.toContain('SCRIPT-SECRET');
    expect(p.html).not.toContain('hidden');
    expect(p.html).toContain('Authentication: bearer');
    expect(p.redactions).toBeGreaterThanOrEqual(2); // header value + url token
    expect(p.text).not.toContain('abc123');
  });

  it('shows bodies and examples only when opted in, escaped and bounded', () => {
    const rows = [
      req({
        body: { type: 'raw', language: 'json', content: '{"a":"<script>x</script>"}' },
        examples: [{ id: 'e', name: 'ok', response: { statusCode: 200, contentType: 'application/json', bodyText: '{"ok":true}', headers: [{ key: 'Set-Cookie', value: 'sid=zzz' }] } }],
      }),
      req({ id: 'r2', name: 'Form', body: { type: 'urlencoded', fields: [{ key: 'password', value: 'pw1', enabled: true }, { key: 'q', value: 'x', enabled: true }] } }),
    ];
    const off = page(rows, false);
    expect(off.html).not.toContain('"a"');
    expect(off.html).not.toContain('ok&quot;');
    expect(off.html).not.toContain('Example');
    const on = page(rows, true);
    expect(on.html).toContain('&lt;script&gt;x&lt;/script&gt;');
    expect(on.html).not.toMatch(/<script/);
    expect(on.html).toContain('Example: ok · 200');
    expect(on.html).not.toContain('sid=zzz');
    expect(on.html).not.toContain('pw1');
    const big = 'x'.repeat(DOCS_MAX_BODY_BYTES * 2);
    expect(boundText(big).length).toBeLessThan(DOCS_MAX_BODY_BYTES + 40);
    expect(boundText(big)).toContain('truncated');
  });

  it('guards against folder cycles and bounds the subtree walk', () => {
    const cyc = [
      { id: 'a', parentId: 'b', name: 'A', description: '', sortOrder: 0 },
      { id: 'b', parentId: 'a', name: 'B', description: '', sortOrder: 0 },
    ];
    expect(subtreeIds(cyc, 'a').sort()).toEqual(['a', 'b']);
    const out = renderDocsPage({ rootId: 'a', folders: cyc, requests: [], options: { bodies: false }, publishedAt: new Date() });
    expect(out.folders).toBe(2);
  });

  it('slugs are 22 chars of base64url and unique', () => {
    const set = new Set(Array.from({ length: 200 }, newSlug));
    expect(set.size).toBe(200);
    for (const s of set) expect(s).toMatch(SLUG_RE);
  });

  it('CSP sandboxes the page with an opaque origin and allows no script', () => {
    expect(DOCS_PAGE_CSP).toContain("default-src 'none'");
    expect(DOCS_PAGE_CSP).toContain("style-src 'self'");
    expect(DOCS_PAGE_CSP).toContain("frame-ancestors 'none'");
    expect(DOCS_PAGE_CSP).toContain('sandbox allow-popups allow-popups-to-escape-sandbox');
    expect(DOCS_PAGE_CSP).not.toContain('allow-same-origin');
    expect(DOCS_PAGE_CSP).not.toContain('script-src');
  });
});

describe('FolderAcl (pure walk)', () => {
  const U = 'user-1';
  const acl = (nodes: Record<string, AclNode>, user = U) => new FolderAcl(new Map(Object.entries(nodes)), user);

  it('root and unlocked folders always pass', () => {
    const a = acl({ f: { parentId: null, editors: null } });
    expect(a.canEdit(null)).toBe(true);
    expect(a.canEdit('f')).toBe(true);
    expect(a.canEdit('unknown')).toBe(true);
  });

  it('needs the user in every ancestor-or-self rule', () => {
    const nodes = {
      top: { parentId: null, editors: [U, 'x'] },
      mid: { parentId: 'top', editors: null },
      leaf: { parentId: 'mid', editors: [U] },
      narrow: { parentId: 'mid', editors: ['x'] },
      none: { parentId: 'top', editors: [] },
    };
    const a = acl(nodes);
    expect(a.canEdit('leaf')).toBe(true);
    expect(a.canEdit('mid')).toBe(true);
    expect(a.canEdit('narrow')).toBe(false);
    expect(a.canEdit('none')).toBe(false); // [] = owners only
    expect(acl(nodes, 'other').canEdit('mid')).toBe(false); // not on `top`
  });

  it('fails closed on a cycle and on an over-deep chain', () => {
    expect(acl({ a: { parentId: 'b', editors: null }, b: { parentId: 'a', editors: null } }).canEdit('a')).toBe(false);
    const deep: Record<string, AclNode> = {};
    for (let i = 0; i < ACL_MAX_DEPTH + 5; i++) deep[`n${i}`] = { parentId: i === 0 ? null : `n${i - 1}`, editors: null };
    expect(acl(deep).canEdit(`n${ACL_MAX_DEPTH + 4}`)).toBe(false);
    expect(acl(deep).canEdit('n3')).toBe(true);
  });

  it('a folder delete also needs every locked descendant', () => {
    const nodes = {
      f: { parentId: null, editors: [U] },
      sub: { parentId: 'f', editors: null },
      locked: { parentId: 'sub', editors: ['x'] },
      ok: { parentId: 'sub', editors: [U] },
    };
    expect(acl(nodes).canDeleteFolder('f')).toBe(false);
    expect(acl(nodes).canDeleteFolder('ok')).toBe(true);
    delete (nodes as Record<string, AclNode>).locked;
    expect(acl(nodes).canDeleteFolder('f')).toBe(true);
    // a cycle below the folder does not loop
    const cyc = { f: { parentId: null, editors: null }, a: { parentId: 'f', editors: null }, b: { parentId: 'a', editors: null } };
    cyc.a.parentId = 'b';
    expect(() => acl(cyc as never).canDeleteFolder('f')).not.toThrow();
  });

  it('note() keeps the in-memory tree current for new and moved folders', () => {
    const a = acl({ locked: { parentId: null, editors: ['x'] } });
    expect(a.canEdit('fresh')).toBe(true);
    a.note('fresh', 'locked');
    expect(a.canEdit('fresh')).toBe(false);
    a.note('fresh', null);
    expect(a.canEdit('fresh')).toBe(true);
  });
});

describe('TtlCache', () => {
  it('expires on read, evicts the oldest at the bound, and needs no timer', () => {
    let t = 0;
    const c = new TtlCache<number>(2, 100, () => t);
    c.set('a', 1);
    c.set('b', 2);
    c.set('c', 3);
    expect(c.get('a')).toBeUndefined();
    expect(c.size).toBe(2);
    expect(c.get('b')).toBe(2);
    t = 101;
    expect(c.get('b')).toBeUndefined();
    expect(c.size).toBe(1);
  });
});

describe('plans and share flags', () => {
  const ent = new EntitlementService();
  const acct = (plan: keyof typeof PLANS) =>
    ({ kind: 'user', id: 'u', seatQuantity: null, eff: { plan, state: 'active', limits: plan, graceUntil: null, trialEndsAt: null, endsAt: null, readOnlyOverflow: false } }) as never;

  it('caps: Free 0, Pro 5, Business 50, legacy 0; folder permissions Business only', () => {
    expect([PLANS.FREE, PLANS.PRO, PLANS.BUSINESS, PLANS.TEAM_LEGACY_FREE, PLANS.TEAM_LEGACY_PRO].map((p) => p.publishedDocs)).toEqual([0, 5, 50, 0, 0]);
    expect(Object.entries(PLANS).filter(([, p]) => p.folderPermissions).map(([k]) => k)).toEqual(['BUSINESS']);
  });

  it('share flags come from the resolved account', () => {
    expect(ent.shareFlags(acct('FREE'), false)).toEqual({ publish: false, folderAcl: false, forks: false });
    expect(ent.shareFlags(acct('PRO'), false)).toEqual({ publish: true, folderAcl: false, forks: false });
    expect(ent.shareFlags(acct('BUSINESS'), true)).toEqual({ publish: true, folderAcl: true, forks: true });
    expect(ent.shareFlags(acct('BUSINESS'), false).folderAcl).toBe(false); // personal workspace
  });

  it('SYNC_VERSION is 4', () => {
    expect(SYNC_VERSION).toBe(4);
    expect(FOLDER_ACL_MIN_SERVER).toBe(4);
  });
});
