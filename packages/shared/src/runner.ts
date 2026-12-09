// Collection runner: the parts shared by the desktop app and the CLI.
// Pure: ordering, data files, the run loop, the summary and the JUnit report.
// Sending one request is the caller's job (`sendOne`).

export interface RunFolderRef {
  id: string;
  parentId: string | null;
  name: string;
  sortOrder?: number | null;
}

export interface RunRequestRef {
  id: string;
  collectionId: string | null;
  name: string;
  method: string;
  sortOrder?: number | null;
}

/** One request of a run, in the order it is sent. */
export interface RunItem {
  id: string;
  name: string;
  method: string;
  /** Folder names from the run's root down to the request's folder. */
  path: string[];
}

const bySortOrder = <T extends { sortOrder?: number | null; name: string }>(a: T, b: T) =>
  (a.sortOrder ?? 0) - (b.sortOrder ?? 0) || a.name.localeCompare(b.name);

/**
 * Requests under `rootId` (a folder; null = the whole workspace) in sidebar
 * order: a folder's sub-folders first, then its own requests.
 */
export function orderRunItems(
  rootId: string | null,
  folders: RunFolderRef[],
  requests: RunRequestRef[],
): RunItem[] {
  const out: RunItem[] = [];
  const seen = new Set<string>();
  const walk = (folderId: string | null, path: string[]) => {
    if (folderId !== null) {
      if (seen.has(folderId)) return; // a parent cycle must not hang the run
      seen.add(folderId);
    }
    for (const f of folders.filter((c) => (c.parentId ?? null) === folderId).sort(bySortOrder)) {
      walk(f.id, [...path, f.name]);
    }
    for (const r of requests.filter((x) => (x.collectionId ?? null) === folderId).sort(bySortOrder)) {
      out.push({ id: r.id, name: r.name, method: r.method, path });
    }
  };
  walk(rootId, []);
  return out;
}

// ─────────────────────────────────────────────────────────
// Data files
// ─────────────────────────────────────────────────────────

export type DataRow = Record<string, unknown>;

/** Parse RFC 4180 CSV (quoted fields, doubled quotes, CRLF) into rows of cells. */
export function parseCsv(text: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let cell = '';
  let quoted = false;
  const src = text.charCodeAt(0) === 0xfeff ? text.slice(1) : text;
  for (let i = 0; i < src.length; i++) {
    const ch = src[i]!;
    if (quoted) {
      if (ch === '"') {
        if (src[i + 1] === '"') {
          cell += '"';
          i++;
        } else quoted = false;
      } else cell += ch;
    } else if (ch === '"' && cell === '') {
      quoted = true;
    } else if (ch === ',') {
      row.push(cell);
      cell = '';
    } else if (ch === '\n' || ch === '\r') {
      if (ch === '\r' && src[i + 1] === '\n') i++;
      row.push(cell);
      rows.push(row);
      row = [];
      cell = '';
    } else cell += ch;
  }
  if (cell !== '' || row.length > 0) {
    row.push(cell);
    rows.push(row);
  }
  // Blank lines are not rows.
  return rows.filter((r) => r.length > 1 || r[0] !== '');
}

/**
 * A runner data file: a JSON array of objects, or CSV whose first line names
 * the variables. Each row is one iteration. Throws with a message for the user.
 */
export function parseDataFile(text: string, fileName = ''): DataRow[] {
  const trimmed = text.trim();
  if (!trimmed) throw new Error('The data file is empty.');
  const looksJson = /\.json$/i.test(fileName) || (!/\.csv$/i.test(fileName) && /^[[{]/.test(trimmed));
  if (looksJson) {
    let parsed: unknown;
    try {
      parsed = JSON.parse(trimmed);
    } catch (e) {
      throw new Error(`The data file is not valid JSON: ${e instanceof Error ? e.message : String(e)}`);
    }
    if (!Array.isArray(parsed) || parsed.some((r) => r === null || typeof r !== 'object' || Array.isArray(r))) {
      throw new Error('A JSON data file must be an array of objects, one object per iteration.');
    }
    if (parsed.length === 0) throw new Error('The data file has no rows.');
    return parsed as DataRow[];
  }
  const [header, ...lines] = parseCsv(text);
  if (!header || lines.length === 0) {
    throw new Error('A CSV data file needs a header line and at least one row.');
  }
  const keys = header.map((h) => h.trim());
  return lines.map((cells) => Object.fromEntries(keys.map((k, i) => [k, cells[i] ?? ''])));
}

/** A data row as {{variables}}: strings as they are, other values JSON-encoded. */
export function dataRowVariables(row: DataRow | undefined): Record<string, string> {
  const out: Record<string, string> = {};
  for (const [k, v] of Object.entries(row ?? {})) {
    if (!k || v === undefined || v === null) continue;
    out[k] = typeof v === 'string' ? v : JSON.stringify(v);
  }
  return out;
}

// ─────────────────────────────────────────────────────────
// Results
// ─────────────────────────────────────────────────────────

export interface RunTestResult {
  name: string;
  passed: boolean;
  error?: string | null;
  skipped?: boolean;
}

export interface RunStepResult {
  /** Zero-based. */
  iteration: number;
  requestId: string;
  name: string;
  path: string[];
  method: string;
  url: string;
  /** HTTP status, or null when no response arrived. */
  status: number | null;
  durationMs: number;
  sizeBytes: number;
  /** Network, script or preparation error; null when the request completed. */
  error: string | null;
  tests: RunTestResult[];
}

export interface RunOptions {
  /** With a data file the default is one iteration per row. */
  iterations?: number;
  data?: DataRow[];
  /** Pause between requests. */
  delayMs?: number;
  /** Stop at the first failed request. */
  bail?: boolean;
  /** Count a 4xx / 5xx response as a failure even without a failing test. */
  failOnStatus?: boolean;
}

export function iterationCount(opts: RunOptions): number {
  const n = opts.iterations ?? (opts.data?.length || 1);
  return Math.max(1, Math.min(Math.floor(n), 10_000));
}

export function stepFailed(step: RunStepResult, opts: Pick<RunOptions, 'failOnStatus'> = {}): boolean {
  if (step.error) return true;
  if (step.tests.some((t) => !t.passed && !t.skipped)) return true;
  return !!opts.failOnStatus && step.status !== null && step.status >= 400;
}

export interface RunSummary {
  iterations: number;
  requests: number;
  failedRequests: number;
  tests: { total: number; passed: number; failed: number; skipped: number };
  durationMs: number;
  /** True when the run was stopped before every request was sent. */
  stopped: boolean;
  ok: boolean;
}

export function summarizeRun(
  steps: RunStepResult[],
  info: { iterations: number; durationMs: number; stopped?: boolean },
  opts: Pick<RunOptions, 'failOnStatus'> = {},
): RunSummary {
  const tests = { total: 0, passed: 0, failed: 0, skipped: 0 };
  let failedRequests = 0;
  for (const s of steps) {
    if (stepFailed(s, opts)) failedRequests++;
    for (const t of s.tests) {
      tests.total++;
      if (t.skipped) tests.skipped++;
      else if (t.passed) tests.passed++;
      else tests.failed++;
    }
  }
  return {
    iterations: info.iterations,
    requests: steps.length,
    failedRequests,
    tests,
    durationMs: info.durationMs,
    stopped: !!info.stopped,
    ok: failedRequests === 0 && !info.stopped,
  };
}

export interface RunDriver {
  /** Send one request; must resolve (never reject) with its result. */
  sendOne(item: RunItem, ctx: { iteration: number; count: number; data: DataRow | undefined }): Promise<RunStepResult>;
  onStart?(item: RunItem, iteration: number): void;
  onStep?(step: RunStepResult): void;
  /** Checked before each request; true stops the run. */
  cancelled?(): boolean;
  sleep?(ms: number): Promise<void>;
  now?(): number;
}

/** Runs every item for every iteration, in order. */
export async function runItems(
  items: RunItem[],
  opts: RunOptions,
  driver: RunDriver,
): Promise<{ steps: RunStepResult[]; summary: RunSummary }> {
  const now = driver.now ?? Date.now;
  const sleep = driver.sleep ?? ((ms: number) => new Promise<void>((r) => setTimeout(r, ms)));
  const count = iterationCount(opts);
  const steps: RunStepResult[] = [];
  const started = now();
  let stopped = false;
  let first = true;
  outer: for (let iteration = 0; iteration < count; iteration++) {
    // Fewer rows than iterations: the last row repeats (as in Postman).
    const data = opts.data?.length ? opts.data[Math.min(iteration, opts.data.length - 1)] : undefined;
    for (const item of items) {
      if (driver.cancelled?.()) {
        stopped = true;
        break outer;
      }
      if (!first && opts.delayMs && opts.delayMs > 0) await sleep(opts.delayMs);
      first = false;
      driver.onStart?.(item, iteration);
      let step: RunStepResult;
      try {
        step = await driver.sendOne(item, { iteration, count, data });
      } catch (e) {
        step = {
          iteration,
          requestId: item.id,
          name: item.name,
          path: item.path,
          method: item.method,
          url: '',
          status: null,
          durationMs: 0,
          sizeBytes: 0,
          error: e instanceof Error ? e.message : String(e),
          tests: [],
        };
      }
      steps.push(step);
      driver.onStep?.(step);
      if (opts.bail && stepFailed(step, opts)) {
        stopped = steps.length < count * items.length;
        break outer;
      }
    }
  }
  const summary = summarizeRun(steps, { iterations: count, durationMs: now() - started, stopped }, opts);
  return { steps, summary };
}

// ─────────────────────────────────────────────────────────
// JUnit report
// ─────────────────────────────────────────────────────────

function xml(s: string): string {
  return s
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    // Control characters are not allowed in XML 1.0.
    // eslint-disable-next-line no-control-regex
    .replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/g, '');
}

/**
 * JUnit XML: one <testsuite> per request, one <testcase> per pm.test. A
 * request without tests gets a single case so it still shows up in CI.
 */
export function toJUnitXml(
  runName: string,
  steps: RunStepResult[],
  opts: Pick<RunOptions, 'failOnStatus'> = {},
): string {
  let total = 0;
  let failures = 0;
  let errors = 0;
  let time = 0;
  const suites = steps.map((s) => {
    const suiteName = [...s.path, s.name].join(' / ') + (s.iteration > 0 ? ` (iteration ${s.iteration + 1})` : '');
    const cases: string[] = [];
    let f = 0;
    let e = 0;
    const secs = (s.durationMs / 1000).toFixed(3);
    if (s.error) {
      e++;
      cases.push(
        `    <testcase name="${xml(`${s.method} ${s.name}`)}" classname="${xml(suiteName)}" time="${secs}">\n      <error message="${xml(s.error)}"/>\n    </testcase>`,
      );
    } else if (s.tests.length === 0) {
      const bad = stepFailed(s, opts);
      if (bad) f++;
      cases.push(
        `    <testcase name="${xml(`${s.method} ${s.name} → ${s.status ?? 'no response'}`)}" classname="${xml(suiteName)}" time="${secs}"${
          bad ? `>\n      <failure message="${xml(`Status ${s.status}`)}"/>\n    </testcase>` : '/>'
        }`,
      );
    }
    for (const t of s.tests) {
      const open = `    <testcase name="${xml(t.name)}" classname="${xml(suiteName)}" time="${secs}"`;
      if (t.skipped) cases.push(`${open}>\n      <skipped/>\n    </testcase>`);
      else if (t.passed) cases.push(`${open}/>`);
      else {
        f++;
        cases.push(`${open}>\n      <failure message="${xml(t.error ?? 'Test failed')}"/>\n    </testcase>`);
      }
    }
    total += cases.length;
    failures += f;
    errors += e;
    time += s.durationMs;
    return `  <testsuite name="${xml(suiteName)}" tests="${cases.length}" failures="${f}" errors="${e}" time="${secs}">\n${cases.join('\n')}\n  </testsuite>`;
  });
  return (
    `<?xml version="1.0" encoding="UTF-8"?>\n` +
    `<testsuites name="${xml(runName)}" tests="${total}" failures="${failures}" errors="${errors}" time="${(time / 1000).toFixed(3)}">\n` +
    suites.join('\n') +
    (suites.length ? '\n' : '') +
    `</testsuites>\n`
  );
}
