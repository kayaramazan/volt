import { describe, it, expect } from 'vitest';
import { roleAtLeast } from '../src/workspace/workspace.service';
import { emailsMatch } from '../src/team/team.service';

describe('roleAtLeast', () => {
  it('orders VIEWER < EDITOR < OWNER', () => {
    expect(roleAtLeast('VIEWER', 'VIEWER')).toBe(true);
    expect(roleAtLeast('VIEWER', 'EDITOR')).toBe(false);
    expect(roleAtLeast('EDITOR', 'EDITOR')).toBe(true);
    expect(roleAtLeast('EDITOR', 'OWNER')).toBe(false);
    expect(roleAtLeast('OWNER', 'EDITOR')).toBe(true);
    expect(roleAtLeast('OWNER', 'OWNER')).toBe(true);
  });
});

describe('emailsMatch', () => {
  it('is case-insensitive and ignores surrounding whitespace', () => {
    expect(emailsMatch('Alice@Volt.Test', 'alice@volt.test')).toBe(true);
    expect(emailsMatch(' alice@volt.test ', 'ALICE@VOLT.TEST')).toBe(true);
  });
  it('rejects different addresses', () => {
    expect(emailsMatch('alice@volt.test', 'bob@volt.test')).toBe(false);
    expect(emailsMatch('alice@volt.test', 'alice@volt.test.evil')).toBe(false);
  });
});
