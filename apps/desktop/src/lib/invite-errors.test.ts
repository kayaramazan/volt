import { describe, it, expect } from 'vitest';
import { inviteErrorMessage } from './invite-errors';

const err = (code: string, msg = 'server text for a@b.c') => new Error(`VOLT_ERR:${code}|${msg}`);

describe('inviteErrorMessage', () => {
  it('maps by code and never echoes the server message or email', () => {
    expect(inviteErrorMessage(err('INVITE_EMAIL_MISMATCH'))).toMatch(/different account/);
    expect(inviteErrorMessage(err('INVITE_EXPIRED'))).toMatch(/expired/);
    expect(inviteErrorMessage(err('INVITE_ALREADY_ACCEPTED'))).toMatch(/already been used/);
    expect(inviteErrorMessage(err('INVITE_NOT_FOUND'))).toMatch(/not found/);
    for (const c of ['INVITE_EMAIL_MISMATCH', 'INVITE_EXPIRED', 'INVITE_NOT_FOUND']) {
      expect(inviteErrorMessage(err(c))).not.toContain('a@b.c');
    }
  });
  it('keeps the team-limit message and falls back to a generic one', () => {
    expect(inviteErrorMessage(err('PLAN_LIMIT_EXCEEDED', 'Plan limit reached'))).toBe('Plan limit reached');
    expect(inviteErrorMessage(new Error('fetch failed'))).toMatch(/Check your connection/);
    expect(inviteErrorMessage(err('SOMETHING_ELSE'))).toMatch(/Check your connection/);
  });
});
