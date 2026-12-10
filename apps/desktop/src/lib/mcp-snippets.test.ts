import { describe, expect, it } from 'vitest';

import { maskToken, mcpSnippets } from './mcp-snippets';

const URL = 'http://127.0.0.1:7465/mcp';
const TOKEN = 'volt_abcdefghijklmnopqrstuvwxyz0123456789ABCDEFG';

describe('mcpSnippets', () => {
  const s = mcpSnippets(URL, TOKEN);

  it('Claude Code command sends the bearer header', () => {
    expect(s.claudeCode).toBe(`claude mcp add --transport http chita ${URL} --header "Authorization: Bearer ${TOKEN}"`);
  });

  it('HTTP mcp.json carries the header', () => {
    expect(JSON.parse(s.httpJson)).toEqual({
      mcpServers: { chita: { type: 'http', url: URL, headers: { Authorization: `Bearer ${TOKEN}` } } },
    });
  });

  it('mcp-remote gets the header through an env var', () => {
    const cfg = JSON.parse(s.stdioJson).mcpServers.chita;
    expect(cfg.args).toEqual(['-y', 'mcp-remote', URL, '--header', 'Authorization:${VOLT_MCP_AUTH}']);
    expect(cfg.env).toEqual({ VOLT_MCP_AUTH: `Bearer ${TOKEN}` });
  });
});

describe('maskToken', () => {
  it('keeps the prefix and the last four characters', () => {
    expect(maskToken(TOKEN)).toBe('volt_abcd…DEFG');
    expect(maskToken(TOKEN)).not.toContain('mnop');
  });
  it('hides short values completely', () => {
    expect(maskToken('short')).toBe('••••');
  });
});
