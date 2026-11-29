import { describe, expect, it } from 'vitest';
import { dtw, dtwSimilarity, morphCompare } from '../src/lib/match/dtw';
import { beat } from './synth';

const sig = (f: (t: number) => number, n = 189, shift = 0) => Float64Array.from({ length: n }, (_, i) => f((i - 63 - shift) / 250));

describe('DTW (Sakoe-Chiba)', () => {
  it('is zero for identical series', () => {
    const a = sig((t) => beat(t));
    expect(dtw(a, a, 10).cost).toBe(0);
  });
  it('is symmetric', () => {
    const a = sig((t) => beat(t)), b = sig((t) => beat(t, { st: 0.2 }));
    expect(dtw(a, b, 10).cost).toBeCloseTo(dtw(b, a, 10).cost, 9);
  });
  it('absorbs small time shifts better than the Euclidean/L1 distance', () => {
    const a = sig((t) => beat(t)), b = sig((t) => beat(t), 189, 4);
    let l1 = 0; for (let i = 0; i < a.length; i++) l1 += Math.abs(a[i] - b[i]);
    expect(dtw(a, b, 10).cost).toBeLessThan(l1 * 0.5);
  });
  it('band = 0 reduces to the L1 distance', () => {
    const a = sig((t) => beat(t)), b = sig((t) => beat(t, { tAmp: 0.6 }));
    let l1 = 0; for (let i = 0; i < a.length; i++) l1 += Math.abs(a[i] - b[i]);
    expect(dtw(a, b, 0).cost).toBeCloseTo(l1, 9);
  });
  it('a narrower band never yields a lower cost', () => {
    const a = sig((t) => beat(t)), b = sig((t) => beat(t, { qrsWidth: 140 }), 189, 6);
    expect(dtw(a, b, 2).cost).toBeGreaterThanOrEqual(dtw(a, b, 20).cost - 1e-9);
  });
  it('similarity ranks a wide-QRS beat further from normal than a noisy normal beat', () => {
    const norm = sig((t) => beat(t)).map((v) => Math.round(v * 1000));
    const env = Array.from(norm);
    const noisy = sig((t) => beat(t) + 0.02 * Math.sin(t * 300));
    const wide = sig((t) => beat(t, { qrsWidth: 160, tAmp: -0.3 }));
    const sN = morphCompare(noisy, env, env, env), sW = morphCompare(wide, env, env, env);
    expect(sN.score).toBeGreaterThan(sW.score);
    expect(dtwSimilarity(sN.dtw)).toBeGreaterThan(0.8);
  });
});
