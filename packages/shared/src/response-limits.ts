// Response body limits (decision note docs/decisions/F0.5.md, P-02..P-04).
//
// Kept in their own module so the sync constants in enums.ts / sync.ts can
// change independently.

/** Text bodies above this skip pretty-print and syntax highlighting by default. */
export const LARGE_BODY_THRESHOLD = 1024 * 1024; // 1 MiB

/** The renderer keeps only the displayed tab's body; every other tab holds metadata. */
export const MAX_CACHED_TABS = 1;

/** Main-process LRU of response bodies (Buffers, outside the V8 heap). */
export const MAIN_BODY_CACHE_BYTES = 32 * 1024 * 1024; // 32 MiB
export const MAIN_BODY_CACHE_ENTRIES = 20;

/** Bodies larger than this are not stored in history (body NULL, size kept). */
export const HISTORY_BODY_CAP = 1024 * 1024; // 1 MiB

/** Per-workspace sum of stored history bodies; older unpinned bodies are dropped beyond it. */
export const HISTORY_BODY_BUDGET = 64 * 1024 * 1024; // 64 MiB
