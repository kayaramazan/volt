// Connection snippets for the local MCP server, with the Bearer token the
// server requires (electron/core/mcp/token.ts). Used by the MCP panel and the
// MCP section in Settings.

export interface McpSnippets {
  claudeCode: string;
  /** mcp.json for clients that speak Streamable HTTP (Cursor, VS Code, …). */
  httpJson: string;
  /** mcp.json for stdio-only clients (Claude Desktop) through mcp-remote. */
  stdioJson: string;
}

const SERVER_NAME = 'chita';

export function mcpSnippets(url: string, token: string): McpSnippets {
  const auth = `Bearer ${token}`;
  return {
    claudeCode: `claude mcp add --transport http ${SERVER_NAME} ${url} --header "Authorization: ${auth}"`,
    httpJson: JSON.stringify(
      { mcpServers: { [SERVER_NAME]: { type: 'http', url, headers: { Authorization: auth } } } },
      null,
      2,
    ),
    // mcp-remote's README passes the header through an env var with no space
    // after the colon, so clients that split args on spaces don't break it.
    stdioJson: JSON.stringify(
      {
        mcpServers: {
          [SERVER_NAME]: {
            command: 'npx',
            args: ['-y', 'mcp-remote', url, '--header', 'Authorization:${VOLT_MCP_AUTH}'],
            env: { VOLT_MCP_AUTH: auth },
          },
        },
      },
      null,
      2,
    ),
  };
}

/** `volt_abcd…wxyz`: enough to recognise the token without showing it. */
export function maskToken(token: string): string {
  return token.length <= 14 ? '••••' : `${token.slice(0, 9)}…${token.slice(-4)}`;
}
