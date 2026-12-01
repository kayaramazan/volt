// Pure helpers for CPU-time based idle CPU measurement (no Electron/Node-builtin imports so vitest can load them).

/** Parse `ps -o time=` output ("0:12.34", "1:02:03", "1-02:03:04") into seconds. */
export function parseCpuTime(s: string): number {
  const m = s.trim().match(/^(?:(\d+)-)?(?:(\d+):)?(\d+):(\d+(?:\.\d+)?)$/);
  if (!m) return 0;
  return (+(m[1] ?? 0)) * 86400 + (+(m[2] ?? 0)) * 3600 + +m[3] * 60 + parseFloat(m[4]);
}

/** Sum of CPU-time deltas for pids present at both ends; returns percent of one core. */
export interface CpuRow { pid: number; cpuSec: number }

export function cpuPercentFromDeltas(start: CpuRow[], end: CpuRow[], wallSec: number): number {
  const before = new Map(start.map((p) => [p.pid, p.cpuSec]));
  let delta = 0;
  for (const p of end) {
    const b = before.get(p.pid);
    if (b !== undefined) delta += Math.max(0, p.cpuSec - b);
  }
  return wallSec > 0 ? (delta / wallSec) * 100 : 0;
}
