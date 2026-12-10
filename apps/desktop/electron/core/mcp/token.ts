// Bearer token for the local MCP server.
//
// Without it any program on this computer could drive Chita over MCP. Chita
// generates a random token on first start, keeps it in app_state (local
// SQLite, never synced) and puts it in every connection snippet in the MCP
// panel. "New token" in the panel replaces it; agents using the old one get
// 401 until they are added again with the new snippet.

import { randomBytes, timingSafeEqual } from 'node:crypto';

import { getState, setState } from '../db/queries';

const STATE_TOKEN_KEY = 'mcp.token';

function generate(): string {
  return `volt_${randomBytes(32).toString('base64url')}`;
}

/** The current token, created on first use. */
export function getMcpToken(): string {
  const stored = getState(STATE_TOKEN_KEY);
  if (stored) return stored;
  const token = generate();
  setState(STATE_TOKEN_KEY, token);
  return token;
}

/** Replace the token. Agents must be added again with the new snippet. */
export function rotateMcpToken(): string {
  const token = generate();
  setState(STATE_TOKEN_KEY, token);
  return token;
}

/** True when an Authorization header carries `Bearer <expected>`. Constant-time compare. */
export function isAuthorized(header: string | string[] | undefined, expected: string): boolean {
  if (typeof header !== 'string' || !expected) return false;
  const match = /^Bearer\s+(\S+)\s*$/i.exec(header);
  if (!match) return false;
  const given = Buffer.from(match[1]!, 'utf8');
  const want = Buffer.from(expected, 'utf8');
  return given.length === want.length && timingSafeEqual(given, want);
}
