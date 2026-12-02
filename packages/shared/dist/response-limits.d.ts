/** Text bodies above this skip pretty-print and syntax highlighting by default. */
export declare const LARGE_BODY_THRESHOLD: number;
/** The renderer keeps only the displayed tab's body; every other tab holds metadata. */
export declare const MAX_CACHED_TABS = 1;
/** Main-process LRU of response bodies (Buffers, outside the V8 heap). */
export declare const MAIN_BODY_CACHE_BYTES: number;
export declare const MAIN_BODY_CACHE_ENTRIES = 20;
/** Bodies larger than this are not stored in history (body NULL, size kept). */
export declare const HISTORY_BODY_CAP: number;
/** Per-workspace sum of stored history bodies; older unpinned bodies are dropped beyond it. */
export declare const HISTORY_BODY_BUDGET: number;
