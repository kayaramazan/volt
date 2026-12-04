import { describe, expect, it } from 'vitest';

import { pickSection, resolveTeamsView, teamKey, viewKey } from '@/lib/pane-nav';

describe('resolveTeamsView', () => {
  it('keeps a selected team that still exists', () => {
    expect(resolveTeamsView(teamKey('b'), ['a', 'b'])).toEqual({ kind: 'team', id: 'b' });
  });
  it('falls back to the first team when the selection is gone or unset', () => {
    expect(resolveTeamsView(teamKey('x'), ['a', 'b'])).toEqual({ kind: 'team', id: 'a' });
    expect(resolveTeamsView(null, ['a'])).toEqual({ kind: 'team', id: 'a' });
  });
  it('shows the empty state with no teams', () => {
    expect(resolveTeamsView(null, [])).toEqual({ kind: 'empty' });
    expect(resolveTeamsView(teamKey('a'), [])).toEqual({ kind: 'empty' });
  });
  it('keeps join and create even with no teams', () => {
    expect(resolveTeamsView('join', [])).toEqual({ kind: 'join' });
    expect(resolveTeamsView('create', ['a'])).toEqual({ kind: 'create' });
  });
  it('round-trips through viewKey', () => {
    expect(viewKey(resolveTeamsView(teamKey('a'), ['a']))).toBe(teamKey('a'));
    expect(viewKey({ kind: 'empty' })).toBe('empty');
  });
});

describe('pickSection', () => {
  it('accepts known sections only', () => {
    expect(pickSection('theme', ['account', 'theme'], 'account')).toBe('theme');
    expect(pickSection('nope', ['account', 'theme'], 'account')).toBe('account');
  });
});
