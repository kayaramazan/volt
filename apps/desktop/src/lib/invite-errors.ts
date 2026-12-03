// Maps a team-invite failure to the copy in docs/decisions/F1-ui.md. Mapping is
// by server error code only (main encodes it as "VOLT_ERR:<code>|<message>"
// because IPC errors carry nothing but text). Never echoes the invited email.

const MESSAGES: Record<string, string> = {
  INVITE_EMAIL_MISMATCH:
    'This invite was issued for a different account. Sign in with the email address that received the invite, or ask the sender for a new invite.',
  INVITE_EXPIRED: 'This invite has expired. Ask a team admin to send a new one.',
  INVITE_ALREADY_ACCEPTED:
    'This invite has already been used. If you are not a member yet, ask a team admin for a new invite.',
  EMAIL_NOT_VERIFIED: 'Verify your email address to join this team.',
  INVITE_NOT_FOUND: 'Invite code not found. Check the code and try again.',
};

const GENERIC = "Couldn't join the team. Check your connection and try again.";

export function inviteErrorMessage(err: unknown): string {
  // F8-07: drop the optional "\nVOLT_DETAILS:<json>" line main appends.
  const raw = (err instanceof Error ? err.message : String(err)).replace(/\nVOLT_DETAILS:.*$/, '');
  const m = /VOLT_ERR:([A-Z_]+)(?:\|([\s\S]*))?/.exec(raw);
  if (!m) return GENERIC;
  const code = m[1]!;
  if (MESSAGES[code]) return MESSAGES[code]!;
  // Team full (existing limit): keep the existing server message.
  if (code === 'PLAN_LIMIT_EXCEEDED' && m[2]) return m[2];
  return GENERIC;
}
