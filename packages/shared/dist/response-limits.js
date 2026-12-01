"use strict";
// Response body limits (decision note docs/decisions/F0.5.md, P-02..P-04).
//
// Kept in their own module so the sync constants in enums.ts / sync.ts can
// change independently.
Object.defineProperty(exports, "__esModule", { value: true });
exports.HISTORY_BODY_BUDGET = exports.HISTORY_BODY_CAP = exports.MAIN_BODY_CACHE_ENTRIES = exports.MAIN_BODY_CACHE_BYTES = exports.MAX_CACHED_TABS = exports.LARGE_BODY_THRESHOLD = void 0;
/** Text bodies above this skip pretty-print and syntax highlighting by default. */
exports.LARGE_BODY_THRESHOLD = 1024 * 1024; // 1 MiB
/** The renderer keeps only the displayed tab's body; every other tab holds metadata. */
exports.MAX_CACHED_TABS = 1;
/** Main-process LRU of response bodies (Buffers, outside the V8 heap). */
exports.MAIN_BODY_CACHE_BYTES = 32 * 1024 * 1024; // 32 MiB
exports.MAIN_BODY_CACHE_ENTRIES = 20;
/** Bodies larger than this are not stored in history (body NULL, size kept). */
exports.HISTORY_BODY_CAP = 1024 * 1024; // 1 MiB
/** Per-workspace sum of stored history bodies; older unpinned bodies are dropped beyond it. */
exports.HISTORY_BODY_BUDGET = 64 * 1024 * 1024; // 64 MiB
//# sourceMappingURL=response-limits.js.map