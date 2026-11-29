// Request-chain board model.
//
// A board is a directed acyclic graph of saved requests. An edge A → B means
// "B runs after A, and only if A succeeded". Data flows between requests
// through variables: an extract rule copies a JSON path from a node's
// response into a global, which later nodes reference as {{name}} (their
// scripts can of course write variables too).

export interface ExtractRule {
  id: string;
  /** Dot/bracket JSON path into the response body, e.g. `data.token`. */
  path: string;
  /** Global variable to write the value into. */
  variable: string;
}

export interface ChainNode {
  id: string;
  requestId: string;
  x: number;
  y: number;
  extracts: ExtractRule[];
}

export interface ChainEdge {
  id: string;
  source: string;
  target: string;
}

export interface ChainBoard {
  nodes: ChainNode[];
  edges: ChainEdge[];
  viewport?: { x: number; y: number; zoom: number };
  /** Stop the whole run at the first failure (otherwise only dependants skip). */
  stopOnFailure: boolean;
  /** Count HTTP 4xx/5xx responses as failures. */
  failOnHttpError: boolean;
}

export const emptyBoard = (): ChainBoard => ({
  nodes: [],
  edges: [],
  stopOnFailure: true,
  failOnHttpError: true,
});

// ─── Run results ────────────────────────────────────────────

/** The phases a node goes through, in order. */
export type StageKey = 'prepare' | 'preScript' | 'request' | 'postScript' | 'tests' | 'extract';

export const STAGES: Array<{ key: StageKey; label: string }> = [
  { key: 'prepare', label: 'Resolve' },
  { key: 'preScript', label: 'Pre-script' },
  { key: 'request', label: 'Request' },
  { key: 'postScript', label: 'Post-script' },
  { key: 'tests', label: 'Tests' },
  { key: 'extract', label: 'Extract' },
];

/** `none` = the stage doesn't apply (no script / no tests / no extract rules). */
export type StageState = 'pending' | 'running' | 'ok' | 'failed' | 'none' | 'skipped';

export type NodeStatus = 'queued' | 'running' | 'success' | 'failed' | 'skipped';

export interface TestResult {
  name: string;
  passed: boolean;
  error?: string | null;
  skipped?: boolean;
}

export interface NodeRun {
  status: NodeStatus;
  /** 1-based position in this run's execution order. */
  order: number;
  stages: Record<StageKey, StageState>;
  failedStage?: StageKey;
  /** Human-readable reason for a failure or skip. */
  message?: string;
  statusCode?: number;
  statusText?: string;
  durationMs?: number;
  sizeBytes?: number;
  tests: TestResult[];
  preLogs: string[];
  postLogs: string[];
  extracted: Array<{ variable: string; value: unknown }>;
  response?: {
    headers: Array<[string, string]>;
    contentType: string | null;
    /** Decoded body (truncated for display), null when binary / streamed to disk. */
    bodyText: string | null;
    truncated: boolean;
  };
  /** Resolved method + URL that was actually sent. */
  sent?: { method: string; url: string };
  startedAt?: number;
}

export interface RunSummary {
  passed: number;
  failed: number;
  skipped: number;
  totalMs: number;
  cancelled: boolean;
}
