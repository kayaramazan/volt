import { prepareSavedSend } from '@/lib/send-saved';
import { selectPath } from '@/lib/jsonpath-mini';
import { voltApi } from '@/lib/volt-api';

import { executionOrder } from './graph';
import type {
  ChainBoard,
  NodeRun,
  RunSummary,
  SentRequest,
  StageKey,
  StageState,
} from './types';

const MAX_BODY_CHARS = 200_000;

export interface RunHandle {
  cancelled: boolean;
  inFlightId: string | null;
}

export function createRunHandle(): RunHandle {
  return { cancelled: false, inFlightId: null };
}

export async function cancelRun(handle: RunHandle) {
  handle.cancelled = true;
  if (handle.inFlightId) {
    await voltApi['request:cancel']({ inFlightId: handle.inFlightId }).catch(() => {});
  }
}

const freshStages = (): Record<StageKey, StageState> => ({
  prepare: 'pending',
  preScript: 'pending',
  request: 'pending',
  postScript: 'pending',
  tests: 'pending',
  extract: 'pending',
});

/** Mark every stage that hadn't finished as skipped. */
function skipRest(stages: Record<StageKey, StageState>) {
  for (const k of Object.keys(stages) as StageKey[]) {
    if (stages[k] === 'pending' || stages[k] === 'running') stages[k] = 'skipped';
  }
}

function toSentRequest(
  req: { method: string; url: string; headers: Record<string, string>; body: SentRequest['body'] },
  dispatched: boolean,
): SentRequest {
  return {
    method: req.method,
    url: req.url,
    headers: Object.entries(req.headers ?? {}),
    body: req.body ?? { type: 'none' },
    dispatched,
  };
}

type SendOutput = Awaited<ReturnType<(typeof voltApi)['request:send']>>;

/**
 * Runs the board's requests one at a time in execution order. A node runs
 * only if every upstream node succeeded; otherwise it is skipped with the
 * reason. Sequential on purpose: nodes share variables, so parallel branches
 * would race on the values they read and write.
 */
export async function runChain(
  board: ChainBoard,
  requestNames: Map<string, string>,
  handle: RunHandle,
  onUpdate: (nodeId: string, run: NodeRun) => void,
): Promise<RunSummary> {
  const order = executionOrder(board.nodes, board.edges);
  const upstream = new Map<string, string[]>();
  for (const e of board.edges)
    upstream.set(e.target, [...(upstream.get(e.target) ?? []), e.source]);

  const runs = new Map<string, NodeRun>();
  const emit = (id: string, run: NodeRun) => {
    const copy = { ...run, stages: { ...run.stages } };
    runs.set(id, copy);
    onUpdate(id, copy);
  };

  // Everything starts queued so the board shows the plan immediately.
  order.forEach((n, i) =>
    emit(n.id, {
      status: 'queued',
      order: i + 1,
      stages: freshStages(),
      tests: [],
      preLogs: [],
      postLogs: [],
      extracted: [],
    }),
  );

  const startedAll = Date.now();
  let haltedBy: string | null = null;
  const nameOf = (nodeId: string) => {
    const n = board.nodes.find((x) => x.id === nodeId);
    return (n && requestNames.get(n.requestId)) || 'previous step';
  };

  for (const node of order) {
    const run = { ...runs.get(node.id)!, stages: freshStages() };

    const skip = (message: string) => {
      skipRest(run.stages);
      emit(node.id, { ...run, status: 'skipped', message });
    };
    if (handle.cancelled) {
      skip('Run was stopped');
      continue;
    }
    if (haltedBy) {
      skip(`Not run: "${nameOf(haltedBy)}" failed and stop-on-failure is on`);
      continue;
    }
    const blocker = (upstream.get(node.id) ?? []).find((p) => runs.get(p)?.status !== 'success');
    if (blocker) {
      const how = runs.get(blocker)?.status === 'failed' ? 'failed' : 'was skipped';
      skip(`Not run: upstream "${nameOf(blocker)}" ${how}`);
      continue;
    }

    run.status = 'running';
    run.startedAt = Date.now();
    run.stages.prepare = 'running';
    emit(node.id, run);

    const fail = (stage: StageKey, message: string) => {
      run.stages[stage] = 'failed';
      skipRest(run.stages);
      run.status = 'failed';
      run.failedStage = stage;
      run.message = message;
      emit(node.id, run);
      if (board.stopOnFailure) haltedBy = node.id;
    };

    // 1. Resolve the saved request against current variables.
    let prepared: Awaited<ReturnType<typeof prepareSavedSend>>;
    try {
      prepared = await prepareSavedSend(node.requestId, 'chain-send', node.overrides);
    } catch (err) {
      fail('prepare', err instanceof Error ? err.message : String(err));
      continue;
    }
    if (!prepared.ok) {
      fail('prepare', prepared.error);
      continue;
    }
    const { input } = prepared;
    const req = input.request as {
      method: string;
      url: string;
      headers: Record<string, string>;
      body: SentRequest['body'];
    };
    run.sent = { method: req.method, url: req.url };
    run.sentRequest = toSentRequest(req, false);
    run.stages.prepare = 'ok';
    const hasPre = !!input.preRequestScript?.trim();
    const hasPost = !!input.postResponseScript?.trim();
    run.stages.preScript = hasPre ? 'running' : 'none';
    if (!hasPre) run.stages.request = 'running';
    emit(node.id, run);

    // 2–4. Pre-script, HTTP, post-script all happen inside one IPC call.
    let r: SendOutput;
    try {
      handle.inFlightId = input.inFlightId;
      r = await voltApi['request:send'](input);
    } catch (err) {
      fail('request', err instanceof Error ? err.message : String(err));
      continue;
    } finally {
      handle.inFlightId = null;
    }

    if (r.sentRequest) {
      // The pre-request script may have changed URL, headers or body.
      run.sentRequest = toSentRequest(r.sentRequest, true);
      run.sent = { method: r.sentRequest.method, url: r.sentRequest.url };
    }
    run.preLogs = r.preScript?.logs ?? [];
    run.postLogs = r.postScript?.logs ?? [];
    run.durationMs = r.timing?.totalMs ?? Date.now() - run.startedAt;
    run.tests = [...(r.preScript?.tests ?? []), ...(r.postScript?.tests ?? [])];

    if (!r.ok) {
      if (r.errorCode === 'PRE_SCRIPT_ERROR') {
        fail('preScript', r.preScript?.error ?? r.errorMessage);
      } else if (handle.cancelled || r.errorCode === 'ABORT') {
        fail('request', 'Cancelled');
      } else {
        if (hasPre) run.stages.preScript = r.preScript?.error ? 'failed' : 'ok';
        fail('request', `${r.errorCode}: ${r.errorMessage}`);
      }
      continue;
    }

    if (hasPre) run.stages.preScript = r.preScript?.error ? 'failed' : 'ok';
    run.statusCode = r.statusCode;
    run.statusText = r.statusText;
    run.sizeBytes = r.bodySizeBytes;
    // Text is decoded in main (F0.5 P-03); binary / image bodies have none.
    const decoded = r.body?.kind === 'text' ? r.body.text : null;
    // Chain runs don't show the body in a response tab, so main's cached copy
    // is not needed (history keeps its own).
    void voltApi['response:release']?.({ responseId: r.responseId })?.catch(() => {});
    run.response = {
      headers: r.headers,
      contentType: r.bodyContentType,
      bodyText: decoded != null ? decoded.slice(0, MAX_BODY_CHARS) : null,
      truncated: decoded != null && decoded.length > MAX_BODY_CHARS,
    };

    if (board.failOnHttpError && r.statusCode >= 400) {
      fail('request', `HTTP ${r.statusCode}${r.statusText ? ` ${r.statusText}` : ''}`);
      continue;
    }
    run.stages.request = 'ok';

    if (hasPost) {
      if (r.postScript?.error) {
        fail('postScript', r.postScript.error);
        continue;
      }
      run.stages.postScript = 'ok';
    } else {
      run.stages.postScript = 'none';
    }

    if (run.tests.length === 0) {
      run.stages.tests = 'none';
    } else {
      const failedTests = run.tests.filter((t) => !t.passed && !t.skipped);
      if (failedTests.length) {
        fail(
          'tests',
          `${failedTests.length} of ${run.tests.length} test${run.tests.length === 1 ? '' : 's'} failed`,
        );
        continue;
      }
      run.stages.tests = 'ok';
    }

    // 5. Extract rules → globals for the next nodes.
    const rules = node.extracts.filter((x) => x.path.trim() && x.variable.trim());
    if (rules.length === 0) {
      run.stages.extract = 'none';
    } else {
      let json: unknown;
      let parsed = false;
      if (decoded != null) {
        try {
          json = JSON.parse(decoded);
          parsed = true;
        } catch {
          /* not JSON */
        }
      }
      if (!parsed) {
        fail('extract', 'Response body is not JSON, so nothing could be extracted');
        continue;
      }
      const missing: string[] = [];
      for (const rule of rules) {
        const value = selectPath(json, rule.path.trim());
        if (value === undefined) {
          missing.push(rule.path.trim());
          continue;
        }
        // F3-01: extracts write this device's value only (never synced).
        await voltApi['globals:set']({ workspaceId: prepared.saved.workspaceId, key: rule.variable.trim(), value });
        run.extracted.push({ variable: rule.variable.trim(), value });
      }
      if (missing.length) {
        fail('extract', `Path not found in response: ${missing.join(', ')}`);
        continue;
      }
      run.stages.extract = 'ok';
    }

    run.status = 'success';
    emit(node.id, run);
  }

  const all = [...runs.values()];
  return {
    passed: all.filter((x) => x.status === 'success').length,
    failed: all.filter((x) => x.status === 'failed').length,
    skipped: all.filter((x) => x.status === 'skipped').length,
    totalMs: Date.now() - startedAll,
    cancelled: handle.cancelled,
  };
}
