// Request-chain board model.
//
// A board is a directed acyclic graph of saved requests. An edge A → B means
// "B runs after A, and only if A succeeded". Data flows between requests
// through variables: an extract rule copies a JSON path from a node's
// response into a global, which later nodes reference as {{name}} (their
// scripts can of course write variables too).

import type { ResolvedRequest } from '@volt/shared';

export interface ExtractRule {
  id: string;
  /** Dot/bracket JSON path into the response body, e.g. `data.token`. */
  path: string;
  /** Global variable to write the value into. */
  variable: string;
}

/** A params / headers row, same shape the request editor stores. */
export interface OverrideRow {
  id: string;
  key: string;
  value: string;
  enabled?: boolean;
  description?: string;
  kind?: 'text' | 'file';
}

/**
 * Chain-only data for one node. Each field replaces the saved request's
 * value for this board only; a missing field falls back to the saved request
 * (so later edits to the request still flow in).
 */
export interface NodeOverrides {
  queryParams?: OverrideRow[];
  headers?: OverrideRow[];
  /** Same shape as the saved request's body (see BodyEditor's `Body`). */
  body?: { type: string } & Record<string, unknown>;
}

export type OverrideField = keyof NodeOverrides;

export const OVERRIDE_FIELDS: Array<{ key: OverrideField; label: string }> = [
  { key: 'queryParams', label: 'Params' },
  { key: 'headers', label: 'Headers' },
  { key: 'body', label: 'Body' },
];

/** Labels of the fields a node customizes, e.g. ["Headers", "Body"]. */
export function overriddenFields(o: NodeOverrides | undefined): string[] {
  return OVERRIDE_FIELDS.filter((f) => o?.[f.key] !== undefined).map((f) => f.label);
}

export interface ChainNode {
  id: string;
  requestId: string;
  x: number;
  y: number;
  extracts: ExtractRule[];
  /** Chain-only params / headers / body; absent = use the saved request. */
  overrides?: NodeOverrides;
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
  /**
   * Full request as dispatched: variables resolved, auth applied, and the
   * pre-request script's changes included once the request reached the wire.
   */
  sentRequest?: SentRequest;
  startedAt?: number;
}

export interface SentRequest {
  method: string;
  url: string;
  headers: Array<[string, string]>;
  body: ResolvedRequest['body'];
  /** False when only resolved locally (the run stopped before dispatch). */
  dispatched: boolean;
}

export interface RunSummary {
  passed: number;
  failed: number;
  skipped: number;
  totalMs: number;
  cancelled: boolean;
}
