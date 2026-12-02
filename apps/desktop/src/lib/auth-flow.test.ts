import { describe, it, expect } from 'vitest';
import {
  forgotError,
  inviteConfirmView,
  inviteResultView,
  inviteSendError,
  invitePreviewKey,
  isValidEmail,
  resetError,
  resetFormError,
  showVerifyBanner,
} from './auth-flow';

describe('invite result strip', () => {
  it('sent: success line plus code', () => {
    expect(inviteResultView('a@x.io', { mail: 'sent', code: 'C', link: 'https://h/l#invite/C' })).toEqual({
      kind: 'sent',
      text: 'Invitation sent to a@x.io.',
      code: 'C',
      link: 'https://h/l#invite/C',
    });
  });
  it('disabled and failed show the manual-share strip with the https link, never volt://', () => {
    const d = inviteResultView('a@x.io', { mail: 'disabled', link: 'https://h/l#invite/C' });
    expect(d).toMatchObject({ kind: 'manual', text: "Email isn't set up on this server. Share the invite link yourself." });
    expect(d.link).toBe('https://h/l#invite/C');
    expect(inviteResultView('a@x.io', { mail: 'failed' }).text).toBe("Couldn't send the email. Share the invite link yourself.");
  });
  it('maps send errors', () => {
    expect(inviteSendError('EMAIL_NOT_VERIFIED', 'x')).toBe('Verify your email address to send invites.');
    expect(inviteSendError(undefined, 'boom')).toBe('boom');
  });
  it('validates emails', () => {
    expect(isValidEmail('a@x.io')).toBe(true);
    expect(isValidEmail('nope')).toBe(false);
  });
});

describe('invite confirm', () => {
  it('shows one confirm "Join <team> as <Role>?"', () => {
    expect(inviteConfirmView({ ok: true, teamName: 'Acme', inviterName: 'Sam', role: 'VIEWER' })).toMatchObject({
      kind: 'confirm',
      title: 'Join Acme as Viewer?',
    });
  });
  it('mismatch never echoes an address and offers sign out; unverified offers resend', () => {
    const m = inviteConfirmView({ ok: false, code: 'INVITE_EMAIL_MISMATCH', message: 'invited bob@x.io' });
    expect(m.kind).toBe('mismatch');
    expect(JSON.stringify(m)).not.toContain('bob@x.io');
    expect(inviteConfirmView({ ok: false, code: 'EMAIL_NOT_VERIFIED' }).kind).toBe('unverified');
    expect(inviteConfirmView({ ok: false, code: 'INVITE_EXPIRED' }).kind).toBe('error');
  });
});

describe('password reset and verify banner', () => {
  it('form validation', () => {
    expect(resetFormError('short', 'short')).toMatch(/8 characters/);
    expect(resetFormError('longenough', 'different1')).toBe("Passwords don't match.");
    expect(resetFormError('longenough', 'longenough')).toBeNull();
  });
  it('error copy', () => {
    expect(resetError({ code: 'TOKEN_INVALID' })).toBe('This reset link is invalid or has expired.');
    expect(forgotError({ code: 'RATE_LIMITED' })).toBe('Please wait a moment before trying again.');
  });
  it('banner only when signed in, mail configured, unverified and not dismissed', () => {
    const info = { emailVerified: false, mailConfigured: true };
    expect(showVerifyBanner(info, true, false)).toBe(true);
    expect(showVerifyBanner(info, false, false)).toBe(false);
    expect(showVerifyBanner(info, true, true)).toBe(false);
    expect(showVerifyBanner({ emailVerified: false, mailConfigured: false }, true, false)).toBe(false);
    expect(showVerifyBanner({ emailVerified: true, mailConfigured: true }, true, false)).toBe(false);
    expect(showVerifyBanner(undefined, true, false)).toBe(false);
  });
});

describe('invite preview refetch', () => {
  it('a new invite link changes the query key so an open confirm refetches', () => {
    expect(invitePreviewKey(1)).not.toEqual(invitePreviewKey(2));
    expect(invitePreviewKey(2)).toEqual(invitePreviewKey(2));
  });
});
