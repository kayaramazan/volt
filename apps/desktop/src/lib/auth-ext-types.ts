// Renderer-side shape of the desktop-only `authExt` channel (F2-04/05).
// Mirrors electron/core/auth-ext.ts.

export type AuthExtCall =
  | { op: 'state' }
  | { op: 'accountInfo' }
  | { op: 'forgotPassword'; email: string }
  | { op: 'resetPassword'; password: string }
  | { op: 'resendVerification' }
  | { op: 'providers' }
  | { op: 'setEmailNotifications'; on: boolean }
  | { op: 'invitePreview' }
  | { op: 'inviteAccept'; gen: number }
  | { op: 'inviteDismiss' }
  | { op: 'resetDismiss' }
  | { op: 'itemTake' }
  | { op: 'itemDismiss' }
  | { op: 'keepInviteOnLogout' }
  | { op: 'keepResetOnLogout' };

export interface AuthExtResponse {
  ok?: boolean;
  code?: string;
  message?: string;
  [k: string]: unknown;
}
