import { describe, expect, it } from 'vitest';
import { MIXES, simulate } from './batching';
import { gpuMemory, KV_BYTES_PER_TOKEN } from './gpuMemory';
import { BLOCKS, layout, STEPS } from './kvCacheSteps';

describe('gpu memory', () => {
  it('matches the numbers in the lessons', () => {
    expect(KV_BYTES_PER_TOKEN).toBe(128 * 1024);
    const h100 = gpuMemory({ gpuGb: 80, precision: 'FP16', context: 8192, requests: 1 });
    expect(h100.weights).toBeCloseTo(16.1, 1);
    expect(h100.maxRequests).toBe(52);
  });

  it('agrees with itself at the limit', () => {
    const input = { gpuGb: 24, precision: 'INT4', context: 4096 } as const;
    const { maxRequests } = gpuMemory({ ...input, requests: 1 });
    expect(gpuMemory({ ...input, requests: maxRequests }).fits).toBe(true);
    expect(gpuMemory({ ...input, requests: maxRequests + 1 }).fits).toBe(false);
  });

  it('adds up to the whole card', () => {
    const m = gpuMemory({ gpuGb: 48, precision: 'FP8', context: 2048, requests: 30 });
    expect(m.weights + m.reserved + m.kv + m.free).toBeCloseTo(48);
  });
});

describe('batching', () => {
  it('matches the static example in the lesson', () => {
    const s = simulate([100, 20, 20, 20], 4, 'static');
    expect(s.steps).toBe(100);
    expect(s.utilization).toBeCloseTo(0.4);
  });

  it('starts a waiting request as soon as a slot is free', () => {
    const { runs } = simulate([10, 2, 3], 2, 'continuous');
    expect(runs[2]).toMatchObject({ slot: 1, start: 2 });
    expect(simulate([10, 2, 3], 2, 'static').runs[2]).toMatchObject({ start: 10 });
  });

  it.each([2, 4, 8])('continuous wins on mixed lengths with %i slots', (slots) => {
    const fixed = simulate(MIXES.mixed, slots, 'static');
    const live = simulate(MIXES.mixed, slots, 'continuous');
    expect(live.throughput).toBeGreaterThan(fixed.throughput);
    expect(live.averageWait).toBeLessThan(fixed.averageWait);
  });

  it('gives no advantage when lengths are equal', () => {
    expect(simulate(MIXES.equal, 4, 'continuous')).toEqual(simulate(MIXES.equal, 4, 'static'));
  });

  it('never runs two requests in one slot at once', () => {
    for (const mode of ['static', 'continuous'] as const) {
      const { runs } = simulate(MIXES.mixed, 4, mode);
      for (const a of runs)
        for (const b of runs)
          if (a.id < b.id && a.slot === b.slot)
            expect(b.start).toBeGreaterThanOrEqual(a.start + a.length);
    }
  });

  it('compares mixes with the same amount of work', () => {
    const sum = (xs: readonly number[]) => xs.reduce((a, b) => a + b, 0);
    expect(sum(MIXES.mixed)).toBe(sum(MIXES.equal));
  });
});

describe('kv cache steps', () => {
  it('always fill the same card, and the last step fills it completely', () => {
    for (const step of STEPS) expect(layout(step)).toHaveLength(BLOCKS);
    expect(STEPS.slice(-1).flatMap(layout)).not.toContain('free');
  });
});
