"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.FixedWindowLimiter = void 0;
class FixedWindowLimiter {
    entries = new Map();
    max;
    windowMs;
    maxKeys;
    now;
    lockOnLimit;
    constructor(opts) {
        if (opts.max < 1 || opts.windowMs <= 0)
            throw new Error('invalid limiter options');
        this.max = opts.max;
        this.windowMs = opts.windowMs;
        this.maxKeys = Math.max(1, opts.maxKeys ?? 10_000);
        this.now = opts.now ?? Date.now;
        this.lockOnLimit = opts.lockOnLimit ?? false;
    }
    /** Number of tracked keys (for tests and diagnostics). */
    get size() {
        return this.entries.size;
    }
    /** True when `key` has used up its window. Does not count a hit. */
    isLimited(key) {
        const e = this.live(key);
        return !!e && e.count >= this.max;
    }
    /**
     * Counts one hit. `allowed` is false once `max` hits were counted in the
     * current window; the key stays limited until the window resets.
     */
    hit(key) {
        const now = this.now();
        let e = this.live(key);
        if (!e) {
            this.makeRoom(now);
            e = { count: 0, resetAt: now + this.windowMs };
            this.entries.set(key, e);
        }
        if (e.count < this.max) {
            e.count += 1;
            if (this.lockOnLimit && e.count >= this.max)
                e.resetAt = now + this.windowMs;
            return { allowed: true, retryAfterMs: 0 };
        }
        if (this.lockOnLimit)
            e.resetAt = now + this.windowMs; // re-lock
        return { allowed: false, retryAfterMs: e.resetAt - now };
    }
    /** Clears the key, e.g. after a successful login. */
    reset(key) {
        this.entries.delete(key);
    }
    live(key) {
        const e = this.entries.get(key);
        if (e && e.resetAt <= this.now()) {
            this.entries.delete(key);
            return undefined;
        }
        return e;
    }
    /**
     * One pass: drops expired entries and remembers the oldest key that is not
     * currently limited. That one is evicted first, so flooding the map with
     * fresh keys can never push out a locked key. Only when every live key is
     * limited does the oldest locked key go. Still bounded at maxKeys.
     */
    makeRoom(now) {
        if (this.entries.size < this.maxKeys)
            return;
        let oldestUnlimited;
        for (const [k, e] of this.entries) {
            if (e.resetAt <= now)
                this.entries.delete(k);
            else if (oldestUnlimited === undefined && e.count < this.max)
                oldestUnlimited = k;
        }
        if (this.entries.size < this.maxKeys)
            return;
        // Map iterates in insertion order, so the first key is the oldest.
        const victim = oldestUnlimited ?? this.entries.keys().next().value;
        this.entries.delete(victim);
    }
}
exports.FixedWindowLimiter = FixedWindowLimiter;
//# sourceMappingURL=rate-limit.js.map