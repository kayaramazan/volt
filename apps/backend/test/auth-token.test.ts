import { describe, it, expect } from 'vitest';
import { createHash } from 'node:crypto';
import { AUTH_TOKEN_PATTERN, ResetPasswordInput, InviteTeamMemberInput } from '@volt/shared';
import { generateAuthToken, hashAuthToken } from '../src/auth/auth-token';

describe('auth tokens', () => {
  it('are 43-char base64url and unique', () => {
    const a = generateAuthToken();
    const b = generateAuthToken();
    expect(a).toMatch(AUTH_TOKEN_PATTERN);
    expect(a).not.toBe(b);
  });
  it('hash is sha256 hex of the raw token', () => {
    const t = generateAuthToken();
    expect(hashAuthToken(t)).toBe(createHash('sha256').update(t).digest('hex'));
    expect(hashAuthToken(t)).not.toContain(t);
  });
  it('reset input rejects malformed tokens and short passwords', () => {
    expect(ResetPasswordInput.safeParse({ token: 'x', password: 'longenough' }).success).toBe(false);
    expect(ResetPasswordInput.safeParse({ token: generateAuthToken(), password: 'short' }).success).toBe(false);
    expect(ResetPasswordInput.safeParse({ token: generateAuthToken(), password: 'longenough' }).success).toBe(true);
  });
  it('invite input defaults role to EDITOR and rejects OWNER', () => {
    const base = { teamId: '00000000-0000-4000-8000-000000000000', email: 'a@b.co' };
    expect(InviteTeamMemberInput.parse(base).role).toBe('EDITOR');
    expect(InviteTeamMemberInput.parse({ ...base, role: 'VIEWER' }).role).toBe('VIEWER');
    expect(InviteTeamMemberInput.safeParse({ ...base, role: 'OWNER' }).success).toBe(false);
  });
});
