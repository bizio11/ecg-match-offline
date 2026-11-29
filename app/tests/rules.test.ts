import { describe, expect, it } from 'vitest';
import { evalCond, scoreRules } from '../src/lib/match/rules';
import { matchPatient } from '../src/lib/match/engine';
import type { Cond, EcgDb, Rule } from '../src/lib/types';

const ev = (c: Cond, fm: Record<string, number>, sex: 'M' | 'F' | 'U' = 'U') => evalCond(c, fm, sex, []);

describe('three-valued rule logic', () => {
  it('missing features are not evaluable (null), never false', () => {
    expect(ev({ f: 'st60.V2', op: '>=', v: 0.2 }, {})).toBeNull();
  });
  it('all / any / atleast / not', () => {
    const fm = { a: 1, b: 0 };
    expect(ev({ all: [{ f: 'a', op: '>=', v: 1 }, { f: 'zz', op: '>', v: 0 }] }, fm)).toBeNull();
    expect(ev({ all: [{ f: 'a', op: '>=', v: 1 }, { f: 'b', op: '>', v: 0 }] }, fm)).toBe(false);
    expect(ev({ any: [{ f: 'zz', op: '>', v: 0 }, { f: 'a', op: '>', v: 0 }] }, fm)).toBe(true);
    expect(ev({ atleast: 2, of: [{ f: 'a', op: '>', v: 0 }, { f: 'zz', op: '>', v: 0 }, { f: 'b', op: '>', v: 0 }] }, fm)).toBeNull();
    expect(ev({ atleast: 2, of: [{ f: 'a', op: '>', v: 0 }, { f: 'b', op: '>', v: 0 }, { f: 'b', op: '>', v: 5 }] }, fm)).toBe(false);
    expect(ev({ not: { f: 'b', op: '>', v: 0 } }, fm)).toBe(true);
  });
  it('applies female thresholds (vf)', () => {
    const c: Cond = { f: 'st60.V2', op: '>=', v: 0.2, vf: 0.15 };
    expect(ev(c, { 'st60.V2': 0.17 }, 'M')).toBe(false);
    expect(ev(c, { 'st60.V2': 0.17 }, 'F')).toBe(true);
  });
  it('gates and exclusions lower the score multiplier; coverage reflects missing leads', () => {
    const rules: Rule[] = [
      { id: 'g', it: 'gate', w: 2, kind: 'gate', c: { f: 'qrs', op: '>=', v: 120 } },
      { id: 's', it: 'sup', w: 2, kind: 'support', c: { f: 'st60.V1', op: '>', v: 0 } },
      { id: 'x', it: 'excl', w: 1, kind: 'exclude', c: { f: 'hr', op: '>', v: 200 } },
    ];
    const r1 = scoreRules(rules, { qrs: 100 }, 'U');
    expect(r1.multiplier).toBeCloseTo(0.35);
    expect(r1.coverage).toBeCloseTo(0.5);
    const r2 = scoreRules(rules, { qrs: 130, 'st60.V1': 0.1, hr: 220 }, 'U');
    expect(r2.score).toBe(1);
    expect(r2.multiplier).toBeCloseTo(0.35);
  });
});

// Minimal TEST FIXTURE database (two criteria-only classes, proposed only when their gate holds).
const fixture: EcgDb = {
  schema: 1, version: 'test', fs: 250, pre: 63, post: 125, win: 189, units: 'uV', leads: [], sources: {}, templates: {},
  classes: [
    { id: 'STEMI_ANT', name: 'STEMI anteriore', group: 'ischemia', critical: true, template: null, focus: ['V2'], match_on: 'dominant',
      rules: [{ id: 'ste', it: 'STE V1-V4', w: 4, kind: 'gate', c: { atleast: 2, of: ['V1', 'V2', 'V3', 'V4'].map((L) => ({ f: `st60.${L}`, op: '>=' as const, v: L === 'V2' || L === 'V3' ? 0.2 : 0.1 })) } }] },
    { id: 'NORM', name: 'Normale', group: 'base', critical: false, template: null, focus: ['II'], match_on: 'dominant',
      rules: [{ id: 'nost', it: 'no STE', w: 1, kind: 'gate', c: { not: { atleast: 2, of: ['V1', 'V2', 'V3', 'V4'].map((L) => ({ f: `st60.${L}`, op: '>=' as const, v: 0.1 })) } } }] },
  ],
};

describe('engine', () => {
  it('ranks STEMI first when ST elevation is present in contiguous leads, with explanation', () => {
    const res = matchPatient(fixture, { 'st60.V1': 0.12, 'st60.V2': 0.31, 'st60.V3': 0.25, 'st60.V4': 0.05 }, { dominant: {}, ectopic: {} });
    expect(res[0].cls.id).toBe('STEMI_ANT');
    expect(res[0].reasons.join(' ')).toMatch(/ST J\+60 V2 \+0\.31 mV/);
  });
  it('ranks normal first without ST elevation', () => {
    const res = matchPatient(fixture, { 'st60.V1': 0, 'st60.V2': 0.05, 'st60.V3': 0.02, 'st60.V4': 0 }, { dominant: {}, ectopic: {} });
    expect(res[0].cls.id).toBe('NORM');
  });
});
