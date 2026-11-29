// Three-valued evaluator for the deterministic criteria DSL (see db-builder/ecgdb/criteria.py).
import type { Cond, FeatureMap, Rule, Sex } from '../types';

export type Tri = true | false | null;
export interface Evidence { f: string; value: number; op: string; thr: number | [number, number]; ok: boolean }
export interface RuleResult { rule: Rule; value: Tri; evidence: Evidence[] }

const has = (fm: FeatureMap, f: string) => f in fm && Number.isFinite(fm[f]);

export function evalCond(c: Cond, fm: FeatureMap, sex: Sex, ev: Evidence[]): Tri {
  if ('all' in c) {
    let anyNull = false;
    for (const s of c.all) { const v = evalCond(s, fm, sex, ev); if (v === false) return false; if (v === null) anyNull = true; }
    return anyNull ? null : true;
  }
  if ('any' in c) {
    let anyNull = false;
    for (const s of c.any) { const v = evalCond(s, fm, sex, ev); if (v === true) return true; if (v === null) anyNull = true; }
    return anyNull ? null : false;
  }
  if ('atleast' in c) {
    let t = 0, u = 0;
    for (const s of c.of) { const v = evalCond(s, fm, sex, ev); if (v === true) t++; else if (v === null) u++; }
    if (t >= c.atleast) return true;
    if (t + u < c.atleast) return false;
    return null;
  }
  if ('not' in c) { const v = evalCond(c.not, fm, sex, []); return v === null ? null : !v; }
  if (!has(fm, c.f)) return null;
  const x = fm[c.f];
  const thr = (sex === 'F' && c.vf !== undefined ? c.vf : c.v) as number | [number, number];
  let ok: boolean;
  switch (c.op) {
    case '>=': ok = x >= (thr as number); break;
    case '<=': ok = x <= (thr as number); break;
    case '>': ok = x > (thr as number); break;
    case '<': ok = x < (thr as number); break;
    case 'between': ok = x >= (thr as [number, number])[0] && x <= (thr as [number, number])[1]; break;
    case 'true': ok = x >= 0.5; break;
    case 'false': ok = x < 0.5; break;
    default: return null;
  }
  ev.push({ f: c.f, value: x, op: c.op, thr: thr ?? 0, ok });
  return ok;
}

export interface RuleScore {
  score: number | null; // weighted fraction of evaluable support/gate rules that hold (+ satisfied bonus rules)
  coverage: number; // evaluable weight / total weight
  multiplier: number; // < 1 when a gate fails or an exclusion holds
  results: RuleResult[];
}

export function scoreRules(rules: Rule[], fm: FeatureMap, sex: Sex): RuleScore {
  let wTot = 0, wEval = 0, wOk = 0, mult = 1;
  const results: RuleResult[] = [];
  for (const rule of rules) {
    const evidence: Evidence[] = [];
    const v = evalCond(rule.c, fm, sex, evidence);
    results.push({ rule, value: v, evidence });
    if (rule.kind === 'exclude') { if (v === true) mult *= 0.35; continue; }
    // bonus: severity/specificity marker that many true cases lack → counts only when satisfied
    if (rule.kind === 'bonus') { if (v === true) { wEval += rule.w; wOk += rule.w; } continue; }
    wTot += rule.w;
    if (v !== null) { wEval += rule.w; if (v) wOk += rule.w; }
    if (rule.kind === 'gate' && v === false) mult *= 0.35;
  }
  return { score: wEval > 0 ? wOk / wEval : null, coverage: wTot > 0 ? wEval / wTot : 0, multiplier: mult, results };
}

/** Human-readable value with unit inferred from the feature name. */
export function fmtFeature(f: string, v: number): string {
  const base = f.split('.')[0];
  if (['hr'].includes(base)) return `${v.toFixed(0)} bpm`;
  if (['pr', 'qrs', 'qt', 'qtc_b', 'qtc_f', 'tw', 'sdnn', 'rmssd', 'pr_sd', 'ect_qrs', 'f_cl'].includes(base)) return `${v.toFixed(0)} ms`;
  if (['rr_cv', 'rr_irr', 'p_drop', 'ect_frac', 'f_conc'].includes(base)) return `${(v * 100).toFixed(0)}%`;
  if (['f_peak'].includes(base)) return `${v.toFixed(1)} Hz`;
  if (base === 'f_ac' || base === 'p_lock') return v.toFixed(2);
  if (['axis'].includes(base)) return `${v.toFixed(0)}°`;
  if (['p_present', 'tbiph'].includes(base)) return v >= 0.5 ? 'sì' : 'no';
  if (['p_ratio', 'rr_pause', 'stS', 'stT', 'delta'].includes(base)) return v.toFixed(2);
  if (['p_rate'].includes(base)) return `${v.toFixed(0)}/min`;
  // amplitudes in mV, shown also in mm at 10 mm/mV
  return `${v >= 0 ? '+' : ''}${v.toFixed(2)} mV (${v >= 0 ? '+' : ''}${(v * 10).toFixed(1)} mm)`;
}

export const FEATURE_LABEL: Record<string, string> = {
  hr: 'FC', pr: 'PR', qrs: 'QRS', qt: 'QT', qtc_b: 'QTc Bazett', qtc_f: 'QTc Fridericia', rr_cv: 'CV RR', rr_irr: 'ΔRR mediano',
  rr_pause: 'Pausa RR', p_present: 'Onda P', p_rate: 'Freq. atriale', p_ratio: 'P/QRS', pr_sd: 'DS PR', p_drop: 'P bloccate',
  f_peak: 'Picco atriale', f_ac: 'Periodicità atriale', p_lock: 'Aggancio P–QRS', f_cl: 'Ciclo atriale', f_conc: 'Concentrazione spettrale', sokolow: 'Sokolow-Lyon', cornell: 'Cornell', axis: 'Asse QRS',
  ect_frac: 'Battiti ectopici', ect_qrs: 'QRS ectopico', sdnn: 'SDNN', rmssd: 'RMSSD',
  j: 'Punto J', st60: 'ST J+60', st80: 'ST J+80', stslope: 'Pendenza ST', r: 'R', s: 'S', q: 'Q', t: 'T', tpos: 'T+', tneg: 'T−',
  tbiph: 'T bifasica', tw: 'Semiampiezza T', p: 'P', prd: 'Livello PR', term: 'QRS terminale', delta: 'Indice delta',
  qrsnet: 'QRS netto', qarea: 'Area QRS', stS: 'ST/S', stT: 'ST/T',
};
export function featureName(f: string) { const [b, L] = f.split('.'); return `${FEATURE_LABEL[b] ?? b}${L ? ' ' + L : ''}`; }
