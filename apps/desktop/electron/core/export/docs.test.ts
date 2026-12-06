import { describe, expect, it, vi } from 'vitest';

const collections = [
  {
    id: 'root', parentId: null, name: 'Payments <b>', description: 'Root **docs** <script>alert(1)</script>',
    variables: [{ key: 'host', value: 'api.test' }, { key: 'pw', value: 'hunter2', secret: true }],
    auth: { type: 'bearer', token: 'LIVE-TOKEN' }, headers: [], sortOrder: 0,
  },
  { id: 'sub', parentId: 'root', name: 'Sub', description: '', auth: { type: 'inherit' }, headers: [], sortOrder: 0 },
];
const requests = [
  {
    id: 'r1', collectionId: 'sub', name: 'Pay', method: 'POST', url: '{{host}}/pay/:id?x=1', sortOrder: 0,
    description: 'Pays', auth: { type: 'inherit' },
    headers: [
      { key: 'Authorization', value: 'Bearer LITERAL', enabled: true },
      { key: 'X-Tpl', value: '{{tok}}', enabled: true, description: 'tpl' },
      { key: 'Off', value: 'no', enabled: false },
    ],
    queryParams: [{ key: 'x', value: '1', enabled: true, description: 'the x' }],
    pathVariables: [{ key: 'id', value: '42', enabled: true }],
    bodyType: 'raw', body: { type: 'raw', language: 'json', content: '{"a":1}' },
    examples: [
      { id: 'e', name: 'OK', createdAt: 1, response: { ok: true, statusCode: 200, headers: { 'Set-Cookie': 'sid=abc' }, bodyText: '{"b":2}', contentType: 'application/json' } },
    ],
  },
];

vi.mock('../db/queries', () => ({
  listCollections: () => collections,
  listRequests: () => requests,
}));

const { exportDocs } = await import('./docs');
const { exportDocsHtml } = await import('./docs-html');

describe('docs export', () => {
  it('markdown covers params, path vars, auth, examples and never leaks secrets', () => {
    const { content } = exportDocs('w', 'root');
    expect(content).toContain('Path variables');
    expect(content).toContain('| x | 1 | the x |');
    expect(content).toContain('Authorization:** Bearer token');
    expect(content).toContain('inherited from Payments');
    expect(content).toContain('"b": 2');
    expect(content).not.toContain('hunter2');
    expect(content).not.toContain('LIVE-TOKEN');
    expect(content).not.toContain('LITERAL');
    expect(content).not.toContain('sid=abc');
    expect(content).toContain('{{tok}}');
    expect(content).not.toContain('| Off |');
  });

  it('html is self-contained, escaped, script-free and secret-free', () => {
    const { content, filename } = exportDocsHtml('w', 'root');
    expect(filename).toBe('Payments_b_.html');
    expect(content.startsWith('<!DOCTYPE html>')).toBe(true);
    expect(content).toContain('prefers-color-scheme:dark');
    expect(content).not.toMatch(/<script/i);
    expect(content).toContain('Payments &lt;b&gt;');
    expect(content).not.toContain('<b>');
    expect(content).toContain('<span class="var">{{host}}</span>');
    expect(content).toContain('&quot;b&quot;: 2');
    expect(content).not.toContain('hunter2');
    expect(content).not.toContain('LIVE-TOKEN');
    expect(content).not.toContain('LITERAL');
    expect(content).not.toContain('sid=abc');
    expect(content).not.toContain('http://');
  });
});
