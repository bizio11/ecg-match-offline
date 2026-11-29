import { describe, expect, it } from 'vitest';
import { preprocess, butter2 } from '../src/lib/dsp/filters';
import { panTompkins, rrStats } from '../src/lib/dsp/panTompkins';
import { synthEcg } from './synth';

describe('filters', () => {
  it('2nd-order Butterworth matches scipy.signal.butter(2, 0.5, "highpass", fs=250)', () => {
    // reference values from scipy 1.11: b=[0.99115, -1.98230, 0.99115], a=[1, -1.98222, 0.98238]
    const [b0, b1, b2, a1, a2] = butter2(0.5, 250, 'hp');
    expect(b0).toBeCloseTo(0.991153595, 6); expect(b1).toBeCloseTo(-1.98230719, 6); expect(b2).toBeCloseTo(0.991153595, 6);
    expect(a1).toBeCloseTo(-1.98222893, 6); expect(a2).toBeCloseTo(0.982385450, 6);
  });
});

describe('Pan-Tompkins', () => {
  for (const hr of [45, 72, 110, 160]) {
    it(`detects every beat at ${hr} bpm with baseline wander and noise`, () => {
      const { x, truth } = synthEcg({ hr, noise: 0.03, wander: 0.4, seed: hr });
      const pk = panTompkins(preprocess(x));
      expect(pk.length).toBe(truth.length);
      for (let i = 0; i < truth.length; i++) expect(Math.abs(pk[i] - truth[i])).toBeLessThanOrEqual(3);
      const st = rrStats(pk)!;
      expect(Math.abs(st.hr - hr)).toBeLessThan(hr * 0.03);
    });
  }
  it('does not double-detect tall T waves', () => {
    const { x, truth } = synthEcg({ hr: 80, tAmp: 0.9, seed: 7 });
    expect(panTompkins(preprocess(x)).length).toBe(truth.length);
  });
  it('flags irregular rhythm through RR statistics', () => {
    const reg = rrStats(panTompkins(preprocess(synthEcg({ hr: 90, seed: 3 }).x)))!;
    const irr = rrStats(panTompkins(preprocess(synthEcg({ hr: 90, rrJitter: 0.5, seed: 3 }).x)))!;
    expect(reg.rr_cv).toBeLessThan(0.03);
    expect(irr.rr_cv).toBeGreaterThan(0.08);
    expect(irr.rmssd).toBeGreaterThan(reg.rmssd * 4);
  });
});
