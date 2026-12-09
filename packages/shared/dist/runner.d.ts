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
/**
 * Requests under `rootId` (a folder; null = the whole workspace) in sidebar
 * order: a folder's sub-folders first, then its own requests.
 */
export declare function orderRunItems(rootId: string | null, folders: RunFolderRef[], requests: RunRequestRef[]): RunItem[];
export type DataRow = Record<string, unknown>;
/** Parse RFC 4180 CSV (quoted fields, doubled quotes, CRLF) into rows of cells. */
export declare function parseCsv(text: string): string[][];
/**
 * A runner data file: a JSON array of objects, or CSV whose first line names
 * the variables. Each row is one iteration. Throws with a message for the user.
 */
export declare function parseDataFile(text: string, fileName?: string): DataRow[];
/** A data row as {{variables}}: strings as they are, other values JSON-encoded. */
export declare function dataRowVariables(row: DataRow | undefined): Record<string, string>;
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
export declare function iterationCount(opts: RunOptions): number;
export declare function stepFailed(step: RunStepResult, opts?: Pick<RunOptions, 'failOnStatus'>): boolean;
export interface RunSummary {
    iterations: number;
    requests: number;
    failedRequests: number;
    tests: {
        total: number;
        passed: number;
        failed: number;
        skipped: number;
    };
    durationMs: number;
    /** True when the run was stopped before every request was sent. */
    stopped: boolean;
    ok: boolean;
}
export declare function summarizeRun(steps: RunStepResult[], info: {
    iterations: number;
    durationMs: number;
    stopped?: boolean;
}, opts?: Pick<RunOptions, 'failOnStatus'>): RunSummary;
export interface RunDriver {
    /** Send one request; must resolve (never reject) with its result. */
    sendOne(item: RunItem, ctx: {
        iteration: number;
        count: number;
        data: DataRow | undefined;
    }): Promise<RunStepResult>;
    onStart?(item: RunItem, iteration: number): void;
    onStep?(step: RunStepResult): void;
    /** Checked before each request; true stops the run. */
    cancelled?(): boolean;
    sleep?(ms: number): Promise<void>;
    now?(): number;
}
/** Runs every item for every iteration, in order. */
export declare function runItems(items: RunItem[], opts: RunOptions, driver: RunDriver): Promise<{
    steps: RunStepResult[];
    summary: RunSummary;
}>;
/**
 * JUnit XML: one <testsuite> per request, one <testcase> per pm.test. A
 * request without tests gets a single case so it still shows up in CI.
 */
export declare function toJUnitXml(runName: string, steps: RunStepResult[], opts?: Pick<RunOptions, 'failOnStatus'>): string;
