import { describe, expect, it } from 'vitest';
import { analyzePatient } from '../src/lib/analysis/analyze';
import { synthEcg } from './synth';

describe('delineation on median beats', () => {
  it('measures a normal beat', () => {
    const { x } = synthEcg({ hr: 70, seed: 11 });
    const a = analyzePatient([{ lead: 'II', signal: x }]);
    const f = a.features;
    expect(f.hr).toBeGreaterThan(67); expect(f.hr).toBeLessThan(73);
    expect(f.qrs).toBeGreaterThan(60); expect(f.qrs).toBeLessThan(120);
    expect(f.p_present).toBe(1);
    expect(f.pr).toBeGreaterThan(110); expect(f.pr).toBeLessThan(220);
    expect(Math.abs(f['st60.II'])).toBeLessThan(0.08);
    expect(f.qt).toBeGreaterThan(300); expect(f.qt).toBeLessThan(480);
  });
  it('detects ST elevation at J+60', () => {
    const { x } = synthEcg({ hr: 70, st: 0.3, seed: 5 });
    const f = analyzePatient([{ lead: 'V2', signal: x }]).features;
    expect(f['st60.V2']).toBeGreaterThan(0.18);
  });
  it('detects a wide QRS', () => {
    const { x } = synthEcg({ hr: 70, qrsWidth: 170, seed: 9 });
    const f = analyzePatient([{ lead: 'V1', signal: x }]).features;
    expect(f.qrs).toBeGreaterThanOrEqual(115);
  });
  it('detects first-degree AV block (long PR)', () => {
    const { x } = synthEcg({ hr: 65, pr: 300, seed: 4 });
    const f = analyzePatient([{ lead: 'II', signal: x }]).features;
    expect(f.pr).toBeGreaterThan(220);
  });
});
