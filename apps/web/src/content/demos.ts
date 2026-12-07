// Scripts for the two animated demos on the home page (MCP and chains).
//
// Both demos use the same sample API so they read as one story: an agent
// builds the "Payments" collection and the "Invoice to refund" chain over MCP,
// then the chain runs. Tool names must exist in the desktop app's MCP server
// (apps/desktop/electron/core/mcp/tools.ts) and node labels follow the real
// chain board (apps/desktop/src/components/chain/RequestNode.tsx);
// demos.test.ts checks the tool names so the site cannot drift from the app.

export type Method = 'GET' | 'POST' | 'PUT' | 'DELETE';

export const methodColor: Record<Method, string> = {
  GET: 'text-success',
  POST: 'text-accent',
  PUT: 'text-info',
  DELETE: 'text-error',
};

export const methodLabel: Record<Method, string> = { GET: 'GET', POST: 'POST', PUT: 'PUT', DELETE: 'DEL' };

// ── MCP demo ────────────────────────────────────────────────────────────

export const mcpDemo = {
  workspace: 'Payments API',
  prompt: 'Add a Payments collection with our invoice endpoints, check that List invoices responds, then build a refund chain.',
  plan: 'I’ll create the collection in Chita and add the requests.',
  collection: 'Payments',
  requests: [
    { method: 'GET', name: 'List invoices', url: '{{baseUrl}}/invoices' },
    { method: 'POST', name: 'Create invoice', url: '{{baseUrl}}/invoices' },
    { method: 'GET', name: 'Get invoice', url: '{{baseUrl}}/invoices/{{invoiceId}}' },
    { method: 'POST', name: 'Refund invoice', url: '{{baseUrl}}/refunds' },
  ] as ReadonlyArray<{ method: Method; name: string; url: string }>,
  response: { status: 200, text: '200 OK', ms: 38, size: '1.2 KB' },
  chain: { name: 'Invoice to refund', steps: 3 },
  done: 'Done. 4 requests in Payments, List invoices returned 200 in 38 ms, and the Invoice to refund chain is open.',
} as const;

/** Every MCP tool call the demo shows, in order. */
export const mcpCalls: ReadonlyArray<{ tool: string; args: string; result: string }> = [
  { tool: 'create_collection', args: 'name: "Payments"', result: 'created' },
  ...mcpDemo.requests.map((r) => ({ tool: 'create_request', args: `${r.method} "${r.name}"`, result: 'saved' })),
  { tool: 'send_request', args: '"List invoices"', result: `${mcpDemo.response.text} · ${mcpDemo.response.ms} ms` },
  { tool: 'create_chain', args: `"${mcpDemo.chain.name}", ${mcpDemo.chain.steps} steps, open: true`, result: 'opened' },
];

// ── Chain demo ──────────────────────────────────────────────────────────

export type ChainStep = {
  method: Method;
  name: string;
  url: string;
  status: number;
  ms: number;
  /** Value passed on to the next steps as {{variable}}. */
  extract?: { path: string; variable: string };
};

export const chainDemo = {
  workspace: 'Payments API',
  environment: 'Production',
  name: 'Invoice to refund',
  steps: [
    {
      method: 'POST',
      name: 'Create invoice',
      url: '{{baseUrl}}/invoices',
      status: 201,
      ms: 87,
      extract: { path: 'id', variable: 'invoiceId' },
    },
    {
      method: 'GET',
      name: 'Get invoice',
      url: '{{baseUrl}}/invoices/{{invoiceId}}',
      status: 200,
      ms: 41,
      extract: { path: 'amount_due', variable: 'amount' },
    },
    { method: 'POST', name: 'Refund invoice', url: '{{baseUrl}}/refunds', status: 201, ms: 59 },
  ] as ReadonlyArray<ChainStep>,
};

export const chainTotalMs = chainDemo.steps.reduce((sum, s) => sum + s.ms, 0);
