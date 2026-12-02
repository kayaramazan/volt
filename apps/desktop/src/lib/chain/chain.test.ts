import { beforeEach, describe, expect, it, vi } from 'vitest';

import { executionOrder, tidyLayout, wouldCreateCycle } from './graph';
import { emptyBoard, type ChainBoard, type ChainNode, type NodeRun } from './types';

const send = vi.fn();
const setGlobal = vi.fn();
const release = vi.fn(async (..._a: unknown[]) => ({ ok: true }));
vi.mock('@/lib/volt-api', () => ({
  voltApi: {
    'request:send': (...a: unknown[]) => send(...a),
    'request:cancel': vi.fn(async () => ({ cancelled: true })),
    'globals:set': (...a: unknown[]) => setGlobal(...a),
    'response:release': (...a: unknown[]) => release(...a),
  },
}));
vi.mock('@/lib/send-saved', () => ({
  prepareSavedSend: vi.fn(async (requestId: string) =>
    requestId === 'missing'
      ? { ok: false, saved: null, error: 'Request not found' }
      : {
          ok: true,
          saved: { id: requestId },
          input: {
            inFlightId: `f-${requestId}`,
            requestId,
            request: { method: 'GET', url: `https://x/${requestId}` },
            preRequestScript: '',
            postResponseScript: '',
          },
        },
  ),
}));

const { runChain, createRunHandle } = await import('./runner');

const node = (id: string, x = 0, y = 0, extra: Partial<ChainNode> = {}): ChainNode => ({
  id,
  requestId: id,
  x,
  y,
  extracts: [],
  ...extra,
});
const edge = (source: string, target: string) => ({ id: `${source}-${target}`, source, target });

const ok = (body: unknown, statusCode = 200) => ({
  ok: true,
  statusCode,
  statusText: 'OK',
  headers: [],
  responseId: 'resp-1',
  body: { kind: 'text', text: JSON.stringify(body), large: false },
  bodyTempFile: null,
  bodyContentType: 'application/json',
  bodySizeBytes: 10,
  timing: { totalMs: 5, dnsMs: null, tcpMs: null, tlsMs: null, ttfbMs: null, downloadMs: null },
});

async function run(board: ChainBoard) {
  const final = new Map<string, NodeRun>();
  const summary = await runChain(board, new Map(), createRunHandle(), (id, r) => final.set(id, r));
  return { final, summary };
}

describe('graph', () => {
  it('orders topologically, breaking ties left-to-right', () => {
    const nodes = [node('c', 500), node('a', 0), node('b', 250, 0), node('d', 250, 200)];
    const edges = [edge('a', 'b'), edge('a', 'd'), edge('b', 'c')];
    expect(executionOrder(nodes, edges).map((n) => n.id)).toEqual(['a', 'b', 'd', 'c']);
  });

  it('rejects self, duplicate and cycle-closing edges', () => {
    const edges = [edge('a', 'b'), edge('b', 'c')];
    expect(wouldCreateCycle(edges, 'a', 'a')).toBe(true);
    expect(wouldCreateCycle(edges, 'a', 'b')).toBe(true);
    expect(wouldCreateCycle(edges, 'c', 'a')).toBe(true);
    expect(wouldCreateCycle(edges, 'a', 'c')).toBe(false);
  });

  it('tidy layout puts each node one column after its deepest parent', () => {
    const laid = tidyLayout([node('a'), node('b'), node('c')], [edge('a', 'b'), edge('b', 'c'), edge('a', 'c')]);
    const x = Object.fromEntries(laid.map((n) => [n.id, n.x]));
    expect(x.a! < x.b! && x.b! < x.c!).toBe(true);
  });
});

describe('runChain', () => {
  beforeEach(() => {
    send.mockReset();
    setGlobal.mockReset();
  });

  it('runs in order and writes extracted values to globals', async () => {
    send.mockResolvedValueOnce(ok({ data: { token: 'abc' } })).mockResolvedValueOnce(ok({}));
    const board = {
      ...emptyBoard(),
      nodes: [node('login', 0, 0, { extracts: [{ id: 'e', path: 'data.token', variable: 'tok' }] }), node('me', 300)],
      edges: [edge('login', 'me')],
    };
    const { final, summary } = await run(board);
    expect(summary).toMatchObject({ passed: 2, failed: 0, skipped: 0 });
    expect(setGlobal).toHaveBeenCalledWith({ key: 'tok', value: 'abc' });
    expect(final.get('login')!.stages.extract).toBe('ok');
    expect(final.get('me')!.order).toBe(2);
  });

  it('skips only dependants of a failed node when stop-on-failure is off', async () => {
    send.mockImplementation(async ({ requestId }: { requestId: string }) =>
      requestId === 'a' ? ok({}, 500) : ok({}),
    );
    const board = {
      ...emptyBoard(),
      stopOnFailure: false,
      nodes: [node('a', 0, 0), node('b', 300, 0), node('c', 0, 200)],
      edges: [edge('a', 'b')],
    };
    const { final } = await run(board);
    expect(final.get('a')).toMatchObject({ status: 'failed', failedStage: 'request', message: 'HTTP 500 OK' });
    expect(final.get('b')!.status).toBe('skipped');
    expect(final.get('b')!.message).toContain('upstream');
    expect(final.get('c')!.status).toBe('success');
  });

  it('halts everything after a failure when stop-on-failure is on', async () => {
    const board = { ...emptyBoard(), nodes: [node('missing', 0), node('z', 0, 300)], edges: [] };
    const { final, summary } = await run(board);
    expect(final.get('missing')).toMatchObject({ status: 'failed', failedStage: 'prepare' });
    expect(final.get('z')!.status).toBe('skipped');
    expect(send).not.toHaveBeenCalled();
    expect(summary).toMatchObject({ failed: 1, skipped: 1 });
  });

  it('pins the failure to the right stage', async () => {
    send
      .mockResolvedValueOnce({ ok: false, errorCode: 'PRE_SCRIPT_ERROR', errorMessage: 'x', timing: null, preScript: { logs: [], error: 'boom' } })
      .mockResolvedValueOnce({ ...ok({}), postScript: { logs: [], error: null, tests: [{ name: 't', passed: false, error: 'no' }] } })
      .mockResolvedValueOnce(ok('not an object'));
    const board = {
      ...emptyBoard(),
      stopOnFailure: false,
      nodes: [node('p', 0), node('t', 0, 200), node('e', 0, 400, { extracts: [{ id: 'x', path: 'a.b', variable: 'v' }] })],
      edges: [],
    };
    const { final } = await run(board);
    expect(final.get('p')).toMatchObject({ failedStage: 'preScript', message: 'boom' });
    expect(final.get('p')!.stages.request).toBe('skipped');
    expect(final.get('t')!.failedStage).toBe('tests');
    expect(final.get('e')).toMatchObject({ failedStage: 'extract' });
  });
});

describe('runChain with the main-owned body payload (P-03 consumer)', () => {
  beforeEach(() => {
    send.mockReset();
    setGlobal.mockReset();
    release.mockClear();
  });
  const withBody = (body: unknown, extra: Record<string, unknown> = {}) => ({
    ...ok({}),
    responseId: 'r-x',
    body,
    ...extra,
  });
  const board = () => ({
    ...emptyBoard(),
    nodes: [node('a', 0, 0, { extracts: [{ id: 'e', path: 'data.token', variable: 'tok' }] })],
    edges: [],
  });

  it('extracts from a large (>1 MiB) text payload and releases main\'s cached copy', async () => {
    const text = JSON.stringify({ data: { token: 'big' }, pad: 'x'.repeat(1024 * 1024 + 10) });
    send.mockResolvedValueOnce(withBody({ kind: 'text', text, large: true }));
    const { final } = await run(board());
    expect(setGlobal).toHaveBeenCalledWith({ key: 'tok', value: 'big' });
    expect(final.get('a')!.stages.extract).toBe('ok');
    expect(release).toHaveBeenCalledWith({ responseId: 'r-x' });
  });

  it('binary / image / evicted payloads have no text: extraction fails cleanly, no throw, still released', async () => {
    for (const body of [{ kind: 'binary', size: 5 }, { kind: 'image', bytes: new Uint8Array(2) }, { kind: 'evicted', size: 9 }, null]) {
      send.mockResolvedValueOnce(withBody(body));
      setGlobal.mockClear();
      release.mockClear();
      const { final } = await run(board());
      expect(setGlobal).not.toHaveBeenCalled();
      expect(final.get('a')!.stages.extract).not.toBe('ok');
      expect(release).toHaveBeenCalledTimes(1);
    }
  });

  it('a rejected release never fails the run', async () => {
    release.mockRejectedValueOnce(new Error('ipc down'));
    send.mockResolvedValueOnce(withBody({ kind: 'text', text: '{"data":{"token":"t"}}', large: false }));
    const { summary } = await run(board());
    expect(summary).toMatchObject({ failed: 0 });
    expect(setGlobal).toHaveBeenCalledWith({ key: 'tok', value: 't' });
  });
});

