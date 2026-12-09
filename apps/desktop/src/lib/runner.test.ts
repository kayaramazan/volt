import { describe, expect, it } from 'vitest';
import {
  dataRowVariables,
  iterationCount,
  orderRunItems,
  parseCsv,
  parseDataFile,
  runItems,
  stepFailed,
  toJUnitXml,
  type RunItem,
  type RunStepResult,
} from '@volt/shared';

const step = (over: Partial<RunStepResult> = {}): RunStepResult => ({
  iteration: 0,
  requestId: 'r1',
  name: 'Login',
  path: ['Auth'],
  method: 'POST',
  url: 'https://api.test/login',
  status: 200,
  durationMs: 120,
  sizeBytes: 10,
  error: null,
  tests: [],
  ...over,
});

describe('orderRunItems', () => {
  const folders = [
    { id: 'root', parentId: null, name: 'API', sortOrder: 0 },
    { id: 'b', parentId: 'root', name: 'Billing', sortOrder: 1 },
    { id: 'a', parentId: 'root', name: 'Auth', sortOrder: 0 },
    { id: 'other', parentId: null, name: 'Other', sortOrder: 1 },
  ];
  const requests = [
    { id: '1', collectionId: 'root', name: 'Health', method: 'GET', sortOrder: 0 },
    { id: '2', collectionId: 'b', name: 'Invoices', method: 'GET', sortOrder: 0 },
    { id: '3', collectionId: 'a', name: 'Refresh', method: 'POST', sortOrder: 1 },
    { id: '4', collectionId: 'a', name: 'Login', method: 'POST', sortOrder: 0 },
    { id: '5', collectionId: 'other', name: 'Ping', method: 'GET' },
  ];
  it('walks sub-folders first, then the folder requests, by sort order', () => {
    const items = orderRunItems('root', folders, requests);
    expect(items.map((i) => i.name)).toEqual(['Login', 'Refresh', 'Invoices', 'Health']);
    expect(items[0]!.path).toEqual(['Auth']);
    expect(items[3]!.path).toEqual([]);
  });
  it('null root is the whole workspace', () => {
    expect(orderRunItems(null, folders, requests).map((i) => i.id)).toEqual(['4', '3', '2', '1', '5']);
  });
  it('survives a parent cycle', () => {
    const cyc = [
      { id: 'x', parentId: 'y', name: 'X' },
      { id: 'y', parentId: 'x', name: 'Y' },
    ];
    expect(orderRunItems('x', cyc, [{ id: '1', collectionId: 'y', name: 'R', method: 'GET' }])).toHaveLength(1);
  });
});

describe('data files', () => {
  it('parses CSV with quotes, doubled quotes, CRLF and a BOM', () => {
    expect(parseCsv('﻿name,note\r\n"Kaya, R","say ""hi"""\r\n\r\nplain,\n')).toEqual([
      ['name', 'note'],
      ['Kaya, R', 'say "hi"'],
      ['plain', ''],
    ]);
  });
  it('CSV rows become objects keyed by the header', () => {
    expect(parseDataFile('user,pass\na,1\nb,2', 'users.csv')).toEqual([
      { user: 'a', pass: '1' },
      { user: 'b', pass: '2' },
    ]);
  });
  it('JSON must be an array of objects', () => {
    expect(parseDataFile('[{"id":1,"tags":["x"]}]', 'd.json')).toEqual([{ id: 1, tags: ['x'] }]);
    expect(() => parseDataFile('{"id":1}', 'd.json')).toThrow(/array of objects/);
    expect(() => parseDataFile('[1,2]')).toThrow(/array of objects/);
    expect(() => parseDataFile('  ')).toThrow(/empty/);
    expect(() => parseDataFile('user\n', 'u.csv')).toThrow(/at least one row/);
  });
  it('row values become variable text', () => {
    expect(dataRowVariables({ id: 1, name: 'a', tags: ['x'], gone: null })).toEqual({ id: '1', name: 'a', tags: '["x"]' });
  });
});

describe('runItems', () => {
  const items: RunItem[] = [
    { id: 'r1', name: 'Login', method: 'POST', path: [] },
    { id: 'r2', name: 'Me', method: 'GET', path: [] },
  ];
  const driver = (fail: (id: string, iteration: number) => boolean = () => false) => {
    const sent: string[] = [];
    return {
      sent,
      sendOne: async (item: RunItem, ctx: { iteration: number; data?: Record<string, unknown> }) => {
        sent.push(`${ctx.iteration}:${item.id}:${String(ctx.data?.u ?? '')}`);
        return step({ requestId: item.id, iteration: ctx.iteration, error: fail(item.id, ctx.iteration) ? 'boom' : null });
      },
      sleep: async () => {},
    };
  };

  it('one iteration per data row by default; the last row repeats', async () => {
    expect(iterationCount({ data: [{}, {}, {}] })).toBe(3);
    expect(iterationCount({ data: [{}], iterations: 2 })).toBe(2);
    expect(iterationCount({})).toBe(1);
    const d = driver();
    const { summary } = await runItems(items, { data: [{ u: 'a' }, { u: 'b' }], iterations: 3 }, d);
    expect(d.sent).toEqual(['0:r1:a', '0:r2:a', '1:r1:b', '1:r2:b', '2:r1:b', '2:r2:b']);
    expect(summary).toMatchObject({ iterations: 3, requests: 6, failedRequests: 0, ok: true, stopped: false });
  });
  it('bail stops at the first failure', async () => {
    const d = driver((id) => id === 'r1');
    const { steps, summary } = await runItems(items, { bail: true, iterations: 2 }, d);
    expect(steps).toHaveLength(1);
    expect(summary).toMatchObject({ failedRequests: 1, ok: false, stopped: true });
  });
  it('without bail every request runs and failures are counted', async () => {
    const d = driver((id) => id === 'r1');
    const { summary } = await runItems(items, { iterations: 2 }, d);
    expect(summary).toMatchObject({ requests: 4, failedRequests: 2, ok: false, stopped: false });
  });
  it('cancel stops before the next request', async () => {
    const d = driver();
    let n = 0;
    const { steps, summary } = await runItems(items, { iterations: 5 }, { ...d, cancelled: () => n++ >= 3 });
    expect(steps).toHaveLength(3);
    expect(summary.stopped).toBe(true);
    expect(summary.ok).toBe(false);
  });
  it('a throwing sendOne becomes a failed step', async () => {
    const { steps } = await runItems(items.slice(0, 1), {}, { sendOne: async () => { throw new Error('nope'); } });
    expect(steps[0]).toMatchObject({ error: 'nope', status: null });
  });
});

describe('failures and the JUnit report', () => {
  it('a failed test or an error fails the step; a 500 only with failOnStatus', () => {
    expect(stepFailed(step())).toBe(false);
    expect(stepFailed(step({ tests: [{ name: 't', passed: false }] }))).toBe(true);
    expect(stepFailed(step({ tests: [{ name: 't', passed: false, skipped: true }] }))).toBe(false);
    expect(stepFailed(step({ status: 500 }))).toBe(false);
    expect(stepFailed(step({ status: 500 }), { failOnStatus: true })).toBe(true);
  });
  it('writes suites, cases, failures and escapes text', () => {
    const out = toJUnitXml('Nightly <api>', [
      step({ tests: [{ name: 'status is 200', passed: true }, { name: 'has "token"', passed: false, error: 'expected a & b' }] }),
      step({ name: 'Me', method: 'GET', error: 'ECONNREFUSED', status: null, iteration: 1 }),
      step({ name: 'Ping', method: 'GET', path: [] }),
    ]);
    expect(out).toContain('<testsuites name="Nightly &lt;api&gt;" tests="4" failures="1" errors="1"');
    expect(out).toContain('<testsuite name="Auth / Login" tests="2" failures="1" errors="0"');
    expect(out).toContain('<failure message="expected a &amp; b"/>');
    expect(out).toContain('name="has &quot;token&quot;"');
    expect(out).toContain('Auth / Me (iteration 2)');
    expect(out).toContain('<error message="ECONNREFUSED"/>');
    expect(out).toContain('<testcase name="GET Ping → 200" classname="Ping" time="0.120"/>');
  });
});
