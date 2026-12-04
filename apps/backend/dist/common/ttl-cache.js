"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.TtlCache = void 0;
/**
 * Bounded cache with a per-entry TTL. No timers: an entry is checked when
 * read, and the oldest entry is dropped when the cache is full, so memory is
 * at most `max` small entries.
 */
class TtlCache {
    max;
    ttlMs;
    now;
    map = new Map();
    constructor(max, ttlMs, now = Date.now) {
        this.max = max;
        this.ttlMs = ttlMs;
        this.now = now;
    }
    get size() {
        return this.map.size;
    }
    get(key) {
        const e = this.map.get(key);
        if (!e)
            return undefined;
        if (e.exp <= this.now()) {
            this.map.delete(key);
            return undefined;
        }
        // Refresh recency (Map keeps insertion order).
        this.map.delete(key);
        this.map.set(key, e);
        return e.v;
    }
    set(key, v) {
        this.map.delete(key);
        if (this.map.size >= this.max)
            this.map.delete(this.map.keys().next().value);
        this.map.set(key, { v, exp: this.now() + this.ttlMs });
    }
    delete(key) {
        this.map.delete(key);
    }
}
exports.TtlCache = TtlCache;
//# sourceMappingURL=ttl-cache.js.map