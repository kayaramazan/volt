// Main-process cache of response bodies (F0.5 P-02).
//
// The renderer never holds bodies it isn't displaying; when a tab comes back
// it asks main for the body by responseId. This LRU keeps the most recent
// bodies as Buffers (outside the V8 heap), bounded by total bytes AND entry
// count. No timers: entries leave on eviction, `response:release` (tab closed
// or replaced), workspace switch and logout.
//
// No electron import here so it stays unit-testable.

import { MAIN_BODY_CACHE_BYTES, MAIN_BODY_CACHE_ENTRIES } from '@volt/shared';

export interface CachedBody {
  /** In-memory bytes; null for >10 MB bodies that were spilled to a temp file. */
  body: Buffer | null;
  tempFile: string | null;
  contentType: string | null;
  size: number;
}

export class BodyLru {
  // Map iteration order = insertion order, so the first key is the least
  // recently used one (get() re-inserts to mark use).
  private readonly map = new Map<string, CachedBody>();
  private bytes = 0;

  constructor(
    readonly maxBytes: number,
    readonly maxEntries: number,
  ) {}

  /** Bytes currently held (temp-file entries count 0). */
  get totalBytes(): number {
    return this.bytes;
  }

  get size(): number {
    return this.map.size;
  }

  has(id: string): boolean {
    return this.map.has(id);
  }

  get(id: string): CachedBody | undefined {
    const e = this.map.get(id);
    if (!e) return undefined;
    this.map.delete(id);
    this.map.set(id, e);
    return e;
  }

  set(id: string, entry: CachedBody): void {
    this.delete(id);
    const cost = costOf(entry);
    // A body that alone exceeds the budget would evict everything and then
    // itself; don't cache it (reload falls back to history / "not available").
    if (cost > this.maxBytes) return;
    this.map.set(id, entry);
    this.bytes += cost;
    this.evict();
  }

  delete(id: string): boolean {
    const e = this.map.get(id);
    if (!e) return false;
    this.map.delete(id);
    this.bytes -= costOf(e);
    return true;
  }

  clear(): void {
    this.map.clear();
    this.bytes = 0;
  }

  private evict() {
    while (this.map.size > 0 && (this.bytes > this.maxBytes || this.map.size > this.maxEntries)) {
      const oldest = this.map.keys().next().value as string;
      this.delete(oldest);
    }
  }
}

function costOf(e: CachedBody): number {
  return e.body ? e.body.length : 0;
}

export const bodyCache = new BodyLru(MAIN_BODY_CACHE_BYTES, MAIN_BODY_CACHE_ENTRIES);
