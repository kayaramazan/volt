// F2-04/05: desktop-only account channel (`auth:ext`): forgot/reset password,
// email verification, account info and the deep-link invite flow. Not in the
// shared IPC contract. Dependencies are injected so the flows are unit-tested
// without Electron. Results are plain objects ({ ok:false, code, message } on
// failure): the renderer never sees the reset token or the invite code.

import { z } from 'zod';
import type { DeepLinkRouter } from './deeplink';

export const AuthExtInput = z.discriminatedUnion('op', [
  z.object({ op: z.literal('state') }),
  z.object({ op: z.literal('accountInfo') }),
  z.object({ op: z.literal('forgotPassword'), email: z.string().email().max(320) }),
  z.object({ op: z.literal('resetPassword'), password: z.string().min(8).max(256) }),
  z.object({ op: z.literal('resendVerification') }),
  // Which sign-in methods the server offers (the Google button).
  z.object({ op: z.literal('providers') }),
  // Mail for mentions and replies.
  z.object({ op: z.literal('setEmailNotifications'), on: z.boolean() }),
  z.object({ op: z.literal('invitePreview') }),
  z.object({ op: z.literal('inviteAccept'), gen: z.number().int() }),
  z.object({ op: z.literal('inviteDismiss') }),
  z.object({ op: z.literal('resetDismiss') }),
  // F6-01: the renderer takes the held item link once it is signed in and ready.
  z.object({ op: z.literal('itemTake') }),
  z.object({ op: z.literal('itemDismiss') }),
  z.object({ op: z.literal('keepInviteOnLogout') }),
  z.object({ op: z.literal('keepResetOnLogout') }),
]);
export type AuthExtInput = z.infer<typeof AuthExtInput>;

export type AuthExtFail = { ok: false; code: string; message: string };
export type AuthExtResult<T = Record<string, never>> = ({ ok: true } & T) | AuthExtFail;

export interface AuthExtDeps {
  router: DeepLinkRouter;
  /** Unauthenticated call to the backend. */
  publicFetch(path: string, init: RequestInit): Promise<Response>;
  /** Session-authenticated call; throws when not signed in. */
  authedFetch(path: string, init?: RequestInit): Promise<Response>;
  currentUser(): { email: string } | null;
  /** Drops the local session and tells the renderer. */
  expireSession(): Promise<void>;
  /** Pull the team's workspaces in after a join. */
  refreshWorkspaces(): Promise<unknown>;
}

async function fail(res: Response): Promise<AuthExtFail> {
  const body = (await res.json().catch(() => null)) as { error?: { code?: string; message?: string } } | null;
  return {
    ok: false,
    code: body?.error?.code ?? `HTTP_${res.status}`,
    message: body?.error?.message ?? `Request failed (${res.status})`,
  };
}

const netFail = (e: unknown): AuthExtFail => ({
  ok: false,
  code: 'NETWORK',
  message: e instanceof Error ? e.message : String(e),
});

// A used, expired or unknown invite can never succeed: drop the slot. Verification
// and email-mismatch errors keep it so the user can fix the account and retry.
const TERMINAL_INVITE_CODES = new Set(['INVITE_NOT_FOUND', 'INVITE_EXPIRED', 'INVITE_ALREADY_ACCEPTED']);

export async function runAuthExt(input: AuthExtInput, deps: AuthExtDeps): Promise<unknown> {
  const { router } = deps;
  try {
    switch (input.op) {
      case 'state':
        return { invite: router.hasInvite(), reset: router.hasReset(), item: router.hasItem() };
      case 'accountInfo': {
        const res = await deps.authedFetch('/api/auth/me');
        if (!res.ok) return { emailVerified: null, mailConfigured: false, emailNotifications: null };
        const me = (await res.json()) as { emailVerified?: boolean; mailConfigured?: boolean; emailNotifications?: boolean };
        return {
          emailVerified: me.emailVerified ?? null,
          mailConfigured: me.mailConfigured === true,
          // null: a server that does not have the switch yet.
          emailNotifications: me.emailNotifications ?? null,
        };
      }
      case 'providers': {
        const res = await deps.publicFetch('/api/auth/providers', { method: 'GET' });
        if (!res.ok) return { google: false };
        const body = (await res.json().catch(() => ({}))) as { google?: boolean };
        return { google: body.google === true };
      }
      case 'setEmailNotifications': {
        const res = await deps.authedFetch('/api/users/me', {
          method: 'PATCH',
          body: JSON.stringify({ emailNotifications: input.on }),
        });
        return res.ok ? { ok: true } : fail(res);
      }
      case 'forgotPassword': {
        const res = await deps.publicFetch('/api/auth/forgot-password', {
          method: 'POST',
          body: JSON.stringify({ email: input.email }),
        });
        if (!res.ok) return fail(res);
        const body = (await res.json().catch(() => ({}))) as { mailConfigured?: boolean };
        return { ok: true, mailConfigured: body.mailConfigured !== false };
      }
      case 'resetPassword': {
        const token = router.peekResetToken();
        if (!token) return { ok: false, code: 'TOKEN_INVALID', message: 'No reset link is pending.' };
        const res = await deps.publicFetch('/api/auth/reset-password', {
          method: 'POST',
          body: JSON.stringify({ token, password: input.password }),
        });
        if (!res.ok) {
          const f = await fail(res);
          if (f.code === 'TOKEN_INVALID') router.clearReset();
          return f;
        }
        router.clearReset();
        const body = (await res.json().catch(() => ({}))) as { email?: string };
        // The server revoked every session of that account; drop ours if it was one.
        const me = deps.currentUser();
        if (me && body.email && me.email.toLowerCase() === body.email.toLowerCase()) await deps.expireSession();
        return { ok: true, email: body.email ?? null };
      }
      case 'resendVerification': {
        const res = await deps.authedFetch('/api/auth/resend-verification', { method: 'POST' });
        return res.ok ? { ok: true } : fail(res);
      }
      case 'invitePreview': {
        const code = router.peekInvite();
        if (!code) return { ok: false, code: 'NO_INVITE', message: 'No invite is pending.' };
        const res = await deps.authedFetch(`/api/teams/invite/${encodeURIComponent(code)}`);
        if (!res.ok) {
          const f = await fail(res);
          if (TERMINAL_INVITE_CODES.has(f.code)) router.clearInvite();
          return f;
        }
        const p = (await res.json()) as { teamName: string; inviterName: string; role: string; expiresAt: string };
        return {
          ok: true,
          teamName: p.teamName,
          inviterName: p.inviterName,
          role: p.role,
          expiresAt: p.expiresAt,
          gen: router.inviteGeneration(),
        };
      }
      case 'inviteAccept': {
        const code = router.peekInvite();
        if (!code) return { ok: false, code: 'NO_INVITE', message: 'No invite is pending.' };
        // A newer invite link replaced the one the user confirmed: refuse, the UI re-previews.
        if (input.gen !== router.inviteGeneration()) {
          return { ok: false, code: 'INVITE_CHANGED', message: 'A different invite was opened. Review it first.' };
        }
        const res = await deps.authedFetch(`/api/teams/invite/${encodeURIComponent(code)}/accept`, { method: 'POST' });
        if (!res.ok) {
          const f = await fail(res);
          if (TERMINAL_INVITE_CODES.has(f.code)) router.clearInvite();
          return f;
        }
        router.clearInvite();
        const joined = (await res.json().catch(() => null)) as { team?: { name?: string }; name?: string } | null;
        await deps.refreshWorkspaces().catch(() => undefined);
        return { ok: true, teamName: joined?.team?.name ?? joined?.name ?? null };
      }
      case 'inviteDismiss':
        router.clearInvite();
        return { ok: true };
      case 'keepResetOnLogout':
        router.keepResetOnNextLogout();
        return { ok: true };
      case 'keepInviteOnLogout':
        router.keepInviteOnNextLogout();
        return { ok: true };
      case 'resetDismiss':
        router.clearReset();
        return { ok: true };
      case 'itemTake':
        return { ok: true, item: router.takeItem() };
      case 'itemDismiss':
        router.clearItem();
        return { ok: true };
    }
  } catch (e) {
    return netFail(e);
  }
}
