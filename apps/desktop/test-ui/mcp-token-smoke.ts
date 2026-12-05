// MCP token smoke test against the real app (dev build, throwaway profile):
// no token → 401, wrong token → 401, right token → initialize + tools/call,
// "New token" (mcp:rotateToken) → the old token stops working. Then opens the
// MCP panel and screenshots the Connect tab.
//
//   pnpm exec vite build && pnpm exec tsx test-ui/mcp-token-smoke.ts [screenshot.png]
import { launch } from './launcher';

type RpcBody = { result?: { serverInfo?: unknown; isError?: boolean }; error?: { message?: string } };
type McpStatus = { url: string; token: string };
type VoltWindow = { volt: Record<string, (input: object) => Promise<unknown>> };

const rpc = async (url: string, token: string | null, method: string, params: unknown = {}) => {
  const r = await fetch(url, {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      accept: 'application/json',
      ...(token != null ? { authorization: `Bearer ${token}` } : {}),
    },
    body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }),
  });
  return { status: r.status, body: (await r.json()) as RpcBody };
};

(async () => {
  const app = await launch();
  let failed = false;
  const check = (name: string, ok: boolean, detail = '') => {
    console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? `  (${detail})` : ''}`);
    if (!ok) failed = true;
  };
  try {
    const ipc = (ch: string) =>
      app.page.evaluate((c) => (window as unknown as VoltWindow).volt[c]!({}), ch) as Promise<McpStatus>;
    const status = await ipc('mcp:status');
    check('status has url and token', /^http:\/\/127\.0\.0\.1:\d+\/mcp$/.test(status.url) && /^volt_/.test(status.token), status.url);
    const { url, token } = status;

    const none = await rpc(url, null, 'tools/list');
    check('no token → 401', none.status === 401, none.body?.error?.message);
    const wrong = await rpc(url, 'volt_wrong', 'tools/list');
    check('wrong token → 401', wrong.status === 401);

    const init = await rpc(url, token, 'initialize', { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'smoke', version: '1' } });
    check('right token → initialize', init.status === 200 && init.body?.result?.serverInfo != null);
    const call = await rpc(url, token, 'tools/call', { name: 'list_workspaces', arguments: {} });
    check('right token → tools/call', call.status === 200 && !call.body?.result?.isError);

    const again = await ipc('mcp:status');
    check('token is stable', again.token === token);

    const rotated = await ipc('mcp:rotateToken');
    check('rotate gives a new token', rotated.token !== token && /^volt_/.test(rotated.token));
    check('old token → 401 after rotate', (await rpc(url, token, 'tools/list')).status === 401);
    check('new token works', (await rpc(url, rotated.token, 'tools/list')).status === 200);

    const shot = process.argv[2];
    if (shot) {
      // Fresh profile: get past the welcome screen, then command palette → "MCP server…".
      await app.page.emulateMedia({ colorScheme: 'dark' });
      const fresh = app.page.getByText('Get started');
      if (await fresh.count()) await fresh.first().click();
      await app.page.waitForTimeout(800);
      await app.page.keyboard.press('Escape');
      await app.page.keyboard.press('Meta+k');
      await app.page.keyboard.type('MCP server');
      await app.page.keyboard.press('Enter');
      await app.page.getByText('Let AI agents browse').waitFor({ timeout: 5000 }).catch(async (e) => {
        await app.page.screenshot({ path: shot.replace(/\.png$/, '-failed.png') });
        throw e;
      });
      await app.page.waitForTimeout(400);
      await app.page.screenshot({ path: shot });
      console.log('screenshot', shot);
    }
  } finally {
    await app.close();
  }
  process.exit(failed ? 1 : 0);
})();
