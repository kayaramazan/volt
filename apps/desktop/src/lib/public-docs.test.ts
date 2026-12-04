import { describe, expect, it } from 'vitest';

import { DOCS_COPY, formatBytes, publishErrorText, showPublicSection } from './public-docs';

describe('showPublicSection', () => {
  const base = { signedIn: true, hasShareFlags: true, isTeamWorkspace: false, role: 'OWNER', localOnly: false };
  it('personal workspace: the owner sees it', () => {
    expect(showPublicSection(base)).toBe(true);
  });
  it('team workspace: OWNER only (editors and viewers do not)', () => {
    expect(showPublicSection({ ...base, isTeamWorkspace: true, role: 'OWNER' })).toBe(true);
    expect(showPublicSection({ ...base, isTeamWorkspace: true, role: 'EDITOR' })).toBe(false);
    expect(showPublicSection({ ...base, isTeamWorkspace: true, role: 'VIEWER' })).toBe(false);
  });
  it('hidden signed out, on an old backend (no share flags) and for a never-synced workspace', () => {
    expect(showPublicSection({ ...base, signedIn: false })).toBe(false);
    expect(showPublicSection({ ...base, hasShareFlags: false })).toBe(false);
    expect(showPublicSection({ ...base, localOnly: true })).toBe(false);
  });
});

describe('copy helpers', () => {
  it('formats sizes and the preview summary', () => {
    expect(formatBytes(500)).toBe('500 B');
    expect(formatBytes(2048)).toBe('2 KB');
    expect(formatBytes(3 * 1024 * 1024)).toBe('3.0 MB');
    expect(DOCS_COPY.summary({ folders: 1, requests: 1, redactions: 0, htmlBytes: 10 })).toBe('1 request in 1 folder (10 B)');
    expect(DOCS_COPY.summary({ folders: 3, requests: 12, redactions: 2, htmlBytes: 4096 })).toBe('12 requests in 3 folders, 2 values hidden (4 KB)');
  });
  it('lists secret keys as {{placeholders}}', () => {
    expect(DOCS_COPY.secretBody(['token'])).toContain('{{token}}');
    expect(DOCS_COPY.secretBody(['a', 'b'])).toContain('{{a}}, {{b}}');
  });
  it('maps publish errors', () => {
    expect(publishErrorText('OFFLINE')).toBe(DOCS_COPY.offline);
    expect(publishErrorText('PLAN_READ_ONLY')).toBe(DOCS_COPY.planReadOnly);
    expect(publishErrorText('TOO_LARGE')).toMatch(/subfolder/);
    expect(publishErrorText('ERROR')).toMatch(/Couldn't publish/);
  });
});
