import { describe, expect, it } from 'vitest';

import { rebaseDraft } from './drafts';

// F4-review DS3: a draft opened before a merge and saved after it must not
// revert the groups the merge took from a teammate.
const baseline = {
  name: 'Get user',
  method: 'GET',
  url: 'https://api.test/a',
  headers: [{ key: 'Accept', value: 'json' }],
  queryParams: [],
  pathVariables: [],
  bodyType: 'none',
  body: { type: 'none' },
  auth: { type: 'none' },
  preRequestScript: '',
  postResponseScript: '',
};

describe('rebaseDraft', () => {
  it('takes the merged row for groups the user did not touch and keeps the user’s edits', () => {
    const draft = { ...baseline, name: 'Mine (unsaved)' };
    const merged = { ...baseline, headers: [{ key: 'X-Team', value: '1' }], url: 'https://api.test/theirs' };
    const r = rebaseDraft(draft, baseline, merged);
    expect(r.overlap).toBe(false);
    expect(r.draft.name).toBe('Mine (unsaved)');
    expect(r.draft.headers).toEqual([{ key: 'X-Team', value: '1' }]);
    expect(r.draft.url).toBe('https://api.test/theirs');
  });

  it('url, params and path variables move as one group', () => {
    const draft = { ...baseline, queryParams: [{ key: 'q', value: '1' }] };
    const merged = { ...baseline, url: 'https://api.test/theirs' };
    const r = rebaseDraft(draft, baseline, merged);
    expect(r.overlap).toBe(true); // both sides changed the address group
    expect(r.draft.url).toBe('https://api.test/a');
    expect(r.draft.queryParams).toEqual([{ key: 'q', value: '1' }]);
  });

  it('flags an overlap only when both sides changed the same group to different values', () => {
    expect(rebaseDraft({ ...baseline, name: 'X' }, baseline, { ...baseline, name: 'X' }).overlap).toBe(false);
    const r = rebaseDraft({ ...baseline, name: 'Mine' }, baseline, { ...baseline, name: 'Theirs' });
    expect(r.overlap).toBe(true);
    expect(r.draft.name).toBe('Mine');
  });

  it('bodyType and body follow the row together when untouched', () => {
    const merged = { ...baseline, bodyType: 'json', body: { type: 'json', raw: '{}' } };
    const r = rebaseDraft({ ...baseline, method: 'POST' }, baseline, merged);
    expect(r.draft).toMatchObject({ method: 'POST', bodyType: 'json', body: { type: 'json', raw: '{}' } });
  });
});
