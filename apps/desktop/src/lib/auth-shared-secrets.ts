// Credentials typed straight into an auth form are part of the request or
// folder row, so in a team workspace they sync to the server and to every
// member. Only secret *variables* stay on this device (F1-04). These helpers
// decide when the auth editor warns about that; they change nothing in sync.

type AuthLike = { type?: string; [k: string]: unknown };

interface WorkspaceLike {
  id: string;
}

/** True when the value is typed in rather than taken from a `{{variable}}`. */
function isLiteral(value: unknown): boolean {
  return typeof value === 'string' && value.trim() !== '' && !/\{\{[^}]+\}\}/.test(value);
}

/** Labels of the credential fields that hold a typed-in value, in form order. */
export function literalAuthSecrets(auth: AuthLike | null | undefined): string[] {
  if (!auth) return [];
  const found: string[] = [];
  const check = (label: string, value: unknown) => {
    if (isLiteral(value)) found.push(label);
  };
  switch (auth.type) {
    case 'bearer':
      check('Token', auth.token);
      break;
    case 'basic':
      check('Password', auth.password);
      break;
    case 'apiKey':
      check('Value', auth.value);
      break;
    case 'oauth2':
      check('Client secret', auth.clientSecret);
      if (auth.grant === 'password') check('Password', auth.password);
      break;
  }
  return found;
}

/** Header names that carry credentials (case-insensitive). */
const CREDENTIAL_HEADER = /^(authorization|proxy-authorization|cookie|x-api-key|api-key|apikey)$|token|secret|password/i;

/**
 * Chain request overrides (F3-02): names of enabled headers whose value is a
 * typed-in credential. Boards sync in team workspaces, so the auth editor's
 * warning applies to them too.
 */
export function literalHeaderSecrets(
  rows: Array<{ key?: string; value?: unknown; enabled?: boolean }> | null | undefined,
): string[] {
  if (!rows) return [];
  return rows
    .filter((r) => r.enabled !== false && !!r.key && CREDENTIAL_HEADER.test(r.key.trim()) && isLiteral(r.value))
    .map((r) => r.key!.trim());
}

/** Team workspaces are the ones whose rows are shared with other members. */
export function isTeamWorkspace(
  list: { team?: WorkspaceLike[] } | undefined,
  workspaceId: string | null | undefined,
): boolean {
  return !!workspaceId && !!list?.team?.some((w) => w.id === workspaceId);
}

export function sharedSecretWarning(labels: string[]): string | null {
  if (labels.length === 0) return null;
  const subject = labels.length === 1 ? `${labels[0]} is` : `${labels.join(' and ')} are`;
  return `${subject} typed in here, so the value syncs to everyone in this team workspace. To keep it on this device, put it in a secret variable and reference it like {{accessToken}}.`;
}
