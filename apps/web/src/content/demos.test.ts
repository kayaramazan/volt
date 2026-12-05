import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { chainDemo, mcpCalls, mcpDemo } from './demos';

const toolsSource = readFileSync(
  fileURLToPath(new URL('../../../desktop/electron/core/mcp/tools.ts', import.meta.url)),
  'utf8',
);

describe('MCP demo matches the desktop MCP server', () => {
  it('every tool the demo calls exists', () => {
    for (const call of mcpCalls) {
      expect(toolsSource, call.tool).toContain(`name: '${call.tool}'`);
    }
  });

  it('create_chain still accepts open', () => {
    expect(toolsSource).toMatch(/name: 'create_chain'[\s\S]*?unless open=true/);
  });

  it('one create_request per request in the collection', () => {
    expect(mcpCalls.filter((c) => c.tool === 'create_request')).toHaveLength(mcpDemo.requests.length);
  });
});

describe('chain demo', () => {
  it('passes each extracted variable to a later step', () => {
    const steps = chainDemo.steps;
    steps.forEach((s, i) => {
      if (s.extract) expect(i, s.name).toBeLessThan(steps.length - 1);
    });
  });

  it('is built from the requests the MCP demo creates', () => {
    expect(chainDemo.name).toBe(mcpDemo.chain.name);
    expect(chainDemo.steps).toHaveLength(mcpDemo.chain.steps);
    for (const s of chainDemo.steps) {
      expect(mcpDemo.requests, s.name).toContainEqual({ method: s.method, name: s.name, url: s.url });
    }
  });

  it('the first step’s variable shows up in the second step’s URL', () => {
    const [first, second] = chainDemo.steps;
    expect(second?.url).toContain(`{{${first?.extract?.variable}}}`);
  });
});
