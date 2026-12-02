// F2-04/05 renderer helpers: copy for each outcome and the small pure rules the
// screens share. UI copy is final per docs/decisions/F2-ui.md.

import type { AuthExtResponse, InviteMailLike } from './auth-flow-types';

export const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
export const isValidEmail = (v: string) => EMAIL_RE.test(v.trim());

export type InviteResultView =
  | { kind: 'sent'; text: string; link?: string; code?: string }
  | { kind: 'manual'; text: string; link?: string; code?: string };

/** What the owner sees after sending (or resending) an invite. */
export function inviteResultView(email: string, r: InviteMailLike): InviteResultView {
  const base = { link: r.link, code: r.code };
  if (r.mail === 'sent') return { kind: 'sent', text: `Invitation sent to ${email}.`, ...base };
  if (r.mail === 'failed')
    return { kind: 'manual', text: "Couldn't send the email. Share the invite link yourself.", ...base };
  return { kind: 'manual', text: "Email isn't set up on this server. Share the invite link yourself.", ...base };
}

export function inviteSendError(code: string | undefined, fallback: string): string {
  if (code === 'EMAIL_NOT_VERIFIED') return 'Verify your email address to send invites.';
  if (code === 'RATE_LIMITED') return 'Please wait a moment before trying again.';
  return fallback;
}

export function forgotError(r: AuthExtResponse): string {
  if (r.code === 'RATE_LIMITED') return 'Please wait a moment before trying again.';
  return "Couldn't send the reset link. Check your connection and try again.";
}

export function resetError(r: AuthExtResponse): string {
  if (r.code === 'TOKEN_INVALID') return 'This reset link is invalid or has expired.';
  if (r.code === 'RATE_LIMITED') return 'Please wait a moment before trying again.';
  return "Couldn't set the password. Try again.";
}

/** Passwords must match and be 8+ characters (server accepts 8-256). */
export function resetFormError(password: string, confirm: string): string | null {
  if (password.length < 8) return 'Password must be at least 8 characters.';
  if (password !== confirm) return "Passwords don't match.";
  return null;
}

/** Verification banner shows only when the server can send mail and the account is unverified. */
export function showVerifyBanner(
  info: { emailVerified: boolean | null; mailConfigured: boolean } | undefined,
  loggedIn: boolean,
  dismissed: boolean,
): boolean {
  return loggedIn && !dismissed && !!info && info.mailConfigured && info.emailVerified === false;
}

export type InviteConfirmView =
  | { kind: 'confirm'; title: string; body: string }
  | { kind: 'mismatch'; message: string }
  | { kind: 'unverified'; message: string }
  | { kind: 'error'; message: string };

const ROLE_LABEL: Record<string, string> = { EDITOR: 'Editor', VIEWER: 'Viewer', OWNER: 'Owner' };

/** Maps the preview call result to the confirm dialog state. Never echoes the invited address. */
export function inviteConfirmView(r: AuthExtResponse): InviteConfirmView {
  if (r.ok) {
    const role = ROLE_LABEL[String(r.role)] ?? 'Member';
    return {
      kind: 'confirm',
      title: `Join ${String(r.teamName)} as ${role}?`,
      body: `${String(r.inviterName)} invited you to join ${String(r.teamName)}.`,
    };
  }
  switch (r.code) {
    case 'INVITE_EMAIL_MISMATCH':
      return {
        kind: 'mismatch',
        message:
          'This invite was issued for a different account. Sign in with the email address that received the invite, or ask the sender for a new invite.',
      };
    case 'EMAIL_NOT_VERIFIED':
      return { kind: 'unverified', message: 'Verify your email address to join this team.' };
    case 'INVITE_EXPIRED':
      return { kind: 'error', message: 'This invite has expired. Ask a team admin to send a new one.' };
    case 'INVITE_ALREADY_ACCEPTED':
      return { kind: 'error', message: 'This invite has already been used. Ask a team admin for a new invite.' };
    case 'INVITE_NOT_FOUND':
      return { kind: 'error', message: "This invite link isn't valid." };
    case 'PLAN_LIMIT_EXCEEDED':
      return { kind: 'error', message: String(r.message ?? "Couldn't join the team.") };
    default:
      return { kind: 'error', message: "Couldn't join the team. Check your connection and try again." };
  }
}

/** Query key for the invite preview; a new invite link changes the seq and so refetches. */
export const invitePreviewKey = (seq: number) => ['invite-preview', seq] as const;
