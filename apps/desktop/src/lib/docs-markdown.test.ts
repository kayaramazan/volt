import { renderDocsMarkdown } from '@volt/shared/docs-markdown';
import { describe, expect, it } from 'vitest';

// F6-00: the docs modals render through the shared renderer. This guards the
// wiring (the import resolves) and the two properties the preview relies on.
describe('docs preview renderer (shared)', () => {
  it('escapes raw HTML instead of passing it through', () => {
    const html = renderDocsMarkdown('<img src=x onerror=alert(1)> <script>alert(1)</script>\n\n<form action="http://evil"><input></form>');
    expect(html).not.toMatch(/<(img|script|form|input)\b/i);
    expect(html).toContain('&lt;script&gt;');
  });
  it('drops javascript: links and adds rel to https links', () => {
    expect(renderDocsMarkdown('[x](javascript:alert(1))')).not.toContain('javascript:');
    expect(renderDocsMarkdown('[ok](https://example.com)')).toContain('rel="noopener noreferrer nofollow"');
  });
});
