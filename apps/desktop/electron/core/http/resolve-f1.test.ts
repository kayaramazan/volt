// Functional tester: F1-04 precedence in main resolve.ts.
import { describe, expect, it, vi } from 'vitest';

// The renderer vite plugin rewrites node builtins; stub crypto like the auth test stubs os.
vi.mock('node:crypto', () => ({ randomUUID: () => 'uuid', default: { randomUUID: () => 'uuid' } }));
vi.mock('../../../node_modules/.vite-electron-renderer/crypto.mjs', () => ({ randomUUID: () => 'uuid', default: { randomUUID: () => 'uuid' } }));

import { resolveRequest } from './resolve';

const req = (url: string, extra: Record<string, unknown> = {}) =>
  ({
    id: 'r', workspaceId: 'w', collectionId: 'c1', name: 'r', method: 'GET', url,
    headers: [], queryParams: [], pathVariables: [], body: { type: 'none' }, auth: { type: 'none' },
    ...extra,
  }) as never;
const run = (url: string, environment: unknown, chain: unknown[], globals: Record<string, unknown> = {}) =>
  resolveRequest({
    request: req(url),
    environment: environment as never,
    collectionChain: chain as never,
    globals,
    resolveSecret: async () => null,
  });

describe('F1-04 main resolve precedence', () => {
  it('local > shared, within env and within collection', async () => {
    const env = { variables: [{ key: 'a', value: 'shared-e', localValue: 'local-e' }, { key: 's', value: '', secret: true, localValue: 'tok' }] };
    const col = [{ variables: [{ key: 'b', value: 'shared-c', localValue: 'local-c' }] }];
    const { resolved } = await run('http://x/{{a}}/{{b}}/{{s}}', env, col);
    expect(resolved.url).toBe('http://x/local-e/local-c/tok');
  });
  it('env still beats collection for the same key (local collection value does not beat shared env value)', async () => {
    const env = { variables: [{ key: 'k', value: 'env-shared' }] };
    const col = [{ variables: [{ key: 'k', value: 'col-shared', localValue: 'col-local' }] }];
    expect((await run('http://x/{{k}}', env, col)).resolved.url).toBe('http://x/env-shared');
  });
  it('disabled variables are skipped even when they hold a local value; falls through to the next scope', async () => {
    const env = { variables: [{ key: 'k', value: 'e', localValue: 'e-local', enabled: false }] };
    const col = [{ variables: [{ key: 'k', value: 'c' }] }];
    expect((await run('http://x/{{k}}', env, col)).resolved.url).toBe('http://x/c');
  });
  it('an unset secret (shared "", no local) resolves to empty and does not fall through to globals silently being wrong', async () => {
    const env = { variables: [{ key: 'tok', value: '', secret: true, localValue: null }] };
    const r = await run('http://x/{{tok}}', env, [], { tok: 'GLOBAL' });
    expect(r.resolved.url).toBe('http://x/');
  });
  it('deeper collection beats shallower, local beats shared at each level', async () => {
    const chain = [
      { variables: [{ key: 'k', value: 'deep' }] },
      { variables: [{ key: 'k', value: 'root', localValue: 'root-local' }] },
    ];
    expect((await run('http://x/{{k}}', null, chain)).resolved.url).toBe('http://x/deep');
  });
});

// F3-01: globals (workspace shared list overlaid by device values) stay the lowest scope.
describe('F3-01 globals precedence in main resolve', () => {
  it('globals < collection < environment for the same key; globals fill the gaps', async () => {
    const env = { variables: [{ key: 'k', value: 'env' }] };
    const col = [{ variables: [{ key: 'k', value: 'col' }, { key: 'c', value: 'col-c' }] }];
    const globals = { k: 'glob', c: 'glob-c', only: 'glob-only' };
    const { resolved } = await run('http://x/{{k}}/{{c}}/{{only}}', env, col, globals);
    expect(resolved.url).toBe('http://x/env/col-c/glob-only');
    expect((await run('http://x/{{k}}', null, col, globals)).resolved.url).toBe('http://x/col');
    expect((await run('http://x/{{k}}', null, [], globals)).resolved.url).toBe('http://x/glob');
  });
  it('an effectiveGlobals result with a device-only key resolves; a key missing everywhere is empty', async () => {
    expect((await run('http://x/{{scratch}}/{{missing}}', null, [], { scratch: 'device' })).resolved.url).toBe('http://x/device/');
  });
});
