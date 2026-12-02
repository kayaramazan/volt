import { describe, it, expect } from 'vitest';
import { parseCpuTime, cpuPercentFromDeltas } from './cpu';

const row = (pid: number, cpuSec: number) => ({ pid, cpuSec });

describe('cpu time helpers', () => {
  it('parses ps time formats', () => {
    expect(parseCpuTime('0:12.34')).toBeCloseTo(12.34);
    expect(parseCpuTime('1:02:03')).toBe(3723);
    expect(parseCpuTime('1-00:00:01')).toBe(86401);
    expect(parseCpuTime('junk')).toBe(0);
  });
  it('computes percent from deltas of pids present at both ends', () => {
    // pid 1: +0.3s, pid 2 exited (ignored), pid 3 is new (ignored); 60 s window.
    expect(cpuPercentFromDeltas([row(1, 1), row(2, 5)], [row(1, 1.3), row(3, 9)], 60)).toBeCloseTo(0.5);
  });
});
