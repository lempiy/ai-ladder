export type Mode = 'static' | 'continuous';

/** One request on the timeline. Every step gives each running request one token. */
export interface Run {
  id: number;
  slot: number;
  start: number;
  length: number;
}

/** Answer lengths in tokens. The same total for both mixes, so only the spread differs. */
export const MIXES = {
  mixed: [20, 4, 6, 3, 5, 16, 4, 8, 6, 4, 12, 8],
  equal: Array.from({ length: 12 }, () => 8),
} as const satisfies Record<string, readonly number[]>;

/** All requests are waiting at step 0 and start in order. */
export function simulate(lengths: readonly number[], slots: number, mode: Mode) {
  const runs: Run[] = [];
  const freeAt = Array.from({ length: slots }, () => 0);
  lengths.forEach((length, id) => {
    if (mode === 'static' && id % slots === 0) freeAt.fill(Math.max(...freeAt));
    const start = Math.min(...freeAt);
    const slot = freeAt.indexOf(start);
    freeAt[slot] = start + length;
    runs.push({ id, slot, start, length });
  });
  const steps = Math.max(...freeAt);
  const tokens = lengths.reduce((a, b) => a + b, 0);
  return {
    runs,
    steps,
    /** Tokens per step, for all requests together. */
    throughput: tokens / steps,
    /** Share of slot-steps that produced a token. */
    utilization: tokens / (steps * slots),
    averageWait: runs.reduce((sum, r) => sum + r.start, 0) / runs.length,
  };
}
