import { z } from 'zod';

// ─────────────────────────────────────────────────────────
// Auth & registration
// ─────────────────────────────────────────────────────────

export const RegisterInput = z.object({
  email: z.string().email('Please enter a valid email'),
  name: z.string().min(1).max(120),
  password: z.string().min(8, 'Password must be at least 8 characters'),
});
export type RegisterInput = z.infer<typeof RegisterInput>;

export const LoginInput = z.object({
  email: z.string().email(),
  password: z.string().min(1),
  // Used to create / identify a Device record on the backend.
  device: z.object({
    label: z.string().min(1).max(120),
    platform: z.enum(['macos', 'windows', 'linux']),
    appVersion: z.string().min(1).max(40),
  }).optional(),
  // F8-09: 'web' sets an HttpOnly cookie and leaves the token out of the body.
  client: z.enum(['desktop', 'web']).optional(),
});
export type LoginInput = z.infer<typeof LoginInput>;

// F8-09: desktop -> web sign-in. `to` is a path in the web account area.
export const WebHandoffInput = z.object({
  to: z.string().regex(/^\/account\/[A-Za-z0-9/_-]*$/).max(200).optional(),
});
export type WebHandoffInput = z.infer<typeof WebHandoffInput>;

export const WebHandoffExchangeInput = z.object({ token: z.string().min(20).max(200) });
export type WebHandoffExchangeInput = z.infer<typeof WebHandoffExchangeInput>;

export const ChangePasswordInput = z.object({
  currentPassword: z.string().min(1),
  newPassword: z.string().min(8),
});
export type ChangePasswordInput = z.infer<typeof ChangePasswordInput>;

export const LoginOutput = z.object({
  sessionId: z.string(),
  user: z.object({
    id: z.string().uuid(),
    email: z.string().email(),
    name: z.string(),
  }),
  device: z.object({
    id: z.string().uuid(),
    label: z.string(),
  }).optional(),
});
export type LoginOutput = z.infer<typeof LoginOutput>;

export const TeamSummary = z.object({
  id: z.string().uuid(),
  name: z.string(),
  role: z.enum(['OWNER', 'EDITOR', 'VIEWER']),
});

export const DeviceSummary = z.object({
  id: z.string().uuid(),
  label: z.string(),
  // 'web' = a browser session of the web account area (F8-09).
  platform: z.enum(['macos', 'windows', 'linux', 'web']),
  appVersion: z.string(),
  lastSeenAt: z.string().datetime(),
  current: z.boolean(),
});

export const MeOutput = z.object({
  id: z.string().uuid(),
  email: z.string().email(),
  name: z.string(),
  teams: z.array(TeamSummary),
  devices: z.array(DeviceSummary),
  // F2-05. Optional so older servers still parse; new servers always send both.
  emailVerified: z.boolean().optional(),
  // True only when the server sends real email (SMTP). False: no verification
  // gate, no banner, invites are shared by link.
  mailConfigured: z.boolean().optional(),
});
export type MeOutput = z.infer<typeof MeOutput>;

// ─────────────────────────────────────────────────────────
// Password reset and email verification (F2-05)
// ─────────────────────────────────────────────────────────

/** Raw reset / verification token: 32 random bytes, base64url (43 chars). */
export const AUTH_TOKEN_PATTERN = /^[A-Za-z0-9_-]{43}$/;
export const AuthToken = z.string().regex(AUTH_TOKEN_PATTERN);

export const ForgotPasswordInput = z.object({
  email: z.string().email().max(320),
});
export type ForgotPasswordInput = z.infer<typeof ForgotPasswordInput>;

/** Always returned, whether or not the account exists. */
export const ForgotPasswordOutput = z.object({ mailConfigured: z.boolean() });
export type ForgotPasswordOutput = z.infer<typeof ForgotPasswordOutput>;

export const ResetPasswordInput = z.object({
  token: AuthToken,
  password: z.string().min(8, 'Password must be at least 8 characters').max(256),
});
export type ResetPasswordInput = z.infer<typeof ResetPasswordInput>;

/** The account's email, so the client can prefill sign-in and drop its own
 *  session when it belongs to the same user. */
export const ResetPasswordOutput = z.object({ email: z.string() });
export type ResetPasswordOutput = z.infer<typeof ResetPasswordOutput>;

export const VerifyEmailInput = z.object({ token: AuthToken });
export type VerifyEmailInput = z.infer<typeof VerifyEmailInput>;
