// Explainable hybrid engine: morphology (DTW + Pearson + envelope) + clinical rules + dataset statistics.
import type { DbClass, EcgDb, FeatureMap, Lead, Sex, Stat } from '../types';
import { morphCompare, type MorphScore } from './dtw';
import { featureName, fmtFeature, scoreRules, type RuleScore } from './rules';

export interface PatientBeats { dominant: Partial<Record<Lead, ArrayLike<number>>>; ectopic: Partial<Record<Lead, ArrayLike<number>>> }

export interface LeadMorph extends MorphScore { lead: Lead; focus: boolean }
export interface StatDev { f: string; value: number; stat: Stat; score: number }

export interface MatchResult {
  cls: DbClass;
  score: number; // 0..1
  components: { morph: number | null; rules: number | null; stats: number | null };
  weights: { morph: number; rules: number; stats: number };
  morph: LeadMorph[];
  rules: RuleScore;
  stats: StatDev[];
  reasons: string[]; // short explanation lines
}

const CRITERIA_ONLY_CAP = 0.9;
const FOCUS_MISSING = 0.8;
const STAT_KEYS_GLOBAL =['hr', 'rr_cv', 'rr_irr', 'pr', 'qrs', 'qt', 'qtc_b', 'qtc_f', 'sokolow', 'cornell', 'axis'];
const STAT_KEYS_LEAD = ['j', 'st60', 'st80', 'r', 's', 'q', 't', 'tpos', 'tneg', 'qrsnet', 'term'];

function statScore(v: number, s: Stat): number {
  const [p10, p25, , p75, p90] = s;
  if (v >= p25 && v <= p75) return 1;
  if (v >= p10 && v <= p90) return 0.6;
  const spread = Math.max(1e-6, p90 - p10);
  const dist = v < p10 ? p10 - v : v - p90;
  return Math.max(0, 0.6 - (0.6 * dist) / spread);
}

export function matchPatient(db: EcgDb, fm: FeatureMap, beats: PatientBeats, sex: Sex = 'U', topN = 5): MatchResult[] {
  const out: MatchResult[] = [];
  for (const cls of db.classes) {
    const tset = cls.template ? db.templates[cls.template] : null;
    // morphology
    const morph: LeadMorph[] = [];
    if (tset) {
      const src = cls.match_on === 'ectopic' ? beats.ectopic : beats.dominant;
      for (const [lead, tpl] of Object.entries(tset.leads) as [Lead, NonNullable<(typeof tset.leads)[Lead]>][]) {
        const pb = src[lead];
        if (!pb || pb.length !== tpl.med.length) continue;
        morph.push({ ...morphCompare(pb, tpl.med, tpl.p25, tpl.p75), lead, focus: cls.focus.includes(lead) });
      }
    }
    let morphScore: number | null = null;
    if (morph.length) {
      let s = 0, w = 0;
      for (const m of morph) { const wi = m.focus ? 2 : 1; s += wi * m.score; w += wi; }
      morphScore = s / w;
    }
    // rules
    const rules = scoreRules(cls.rules, fm, sex);
    const rulesScore = rules.score === null ? null : rules.score * (0.5 + 0.5 * rules.coverage);
    // dataset statistics
    const stats: StatDev[] = [];
    if (tset) {
      const keys = [...STAT_KEYS_GLOBAL, ...Object.keys(fm).filter((k) => STAT_KEYS_LEAD.includes(k.split('.')[0]) && k.includes('.'))];
      for (const k of keys) {
        const st = tset.stats[k]; const v = fm[k];
        if (!st || st[5] < 5 || !Number.isFinite(v)) continue;
        stats.push({ f: k, value: v, stat: st, score: statScore(v, st) });
      }
    }
    const statsScore = stats.length >= 3 ? stats.reduce((a, b) => a + b.score, 0) / stats.length : null;

    const base = { morph: 0.4, rules: 0.45, stats: 0.15 };
    const w = { morph: morphScore === null ? 0 : base.morph, rules: rulesScore === null ? 0 : base.rules, stats: statsScore === null ? 0 : base.stats };
    const wsum = w.morph + w.rules + w.stats;
    if (wsum === 0) continue;
    const raw = ((morphScore ?? 0) * w.morph + (rulesScore ?? 0) * w.rules + (statsScore ?? 0) * w.stats) / wsum;
    // Criteria-only classes (no public dataset → no morphology/statistics) are proposed only on
    // positive evidence: at least one necessary criterion measured and satisfied. Their score is
    // capped (×0.9) so that a pure rule match never outranks an equally good rule+morphology match.
    if (!tset) {
      const gates = rules.results.filter((x) => x.rule.kind === 'gate');
      if (!gates.some((g) => g.value === true)) continue;
    }
    // Pattern defined by specific leads (e.g. Brugada → V1/V2) with none of them acquired and no
    // necessary criterion measurable: the match rests on unrelated leads only → down-weighted.
    const gatesAll = rules.results.filter((x) => x.rule.kind === 'gate');
    const focusMissing = tset !== null && cls.focus.length > 0 && !morph.some((m) => m.focus)
      && gatesAll.every((g) => g.value === null);
    const score = raw * rules.multiplier * (tset ? 1 : CRITERIA_ONLY_CAP) * (focusMissing ? FOCUS_MISSING : 1);

    const reasons: string[] = [];
    if (morph.length) {
      const best = [...morph].sort((a, b) => Number(b.focus) - Number(a.focus) || b.score - a.score).slice(0, 2);
      for (const m of best) reasons.push(`DTW ${(m.dtwSim * 100).toFixed(0)}% · r=${m.r.toFixed(2)} in ${m.lead}`);
    } else if (!tset) reasons.push('Classe solo-criteri (nessun dataset pubblico con template reali)');
    for (const r of rules.results) {
      if (r.value !== true || r.rule.kind === 'exclude') continue;
      const ev = r.evidence.filter((e) => e.ok).slice(0, 2).map((e) => `${featureName(e.f)} ${fmtFeature(e.f, e.value)}`);
      reasons.push(`✓ ${r.rule.it}${ev.length ? ` — ${ev.join(', ')}` : ''}`);
    }
    if (focusMissing) reasons.push(`⚠ Derivazioni caratteristiche non acquisite (${cls.focus.join(', ')}): confronto solo su altre derivazioni`);
    for (const r of rules.results) {
      if (r.rule.kind === 'gate' && r.value === false) reasons.push(`✗ Criterio necessario non soddisfatto: ${r.rule.it}`);
      if (r.rule.kind === 'exclude' && r.value === true) reasons.push(`⚠ Criterio di esclusione presente: ${r.rule.it}`);
    }
    out.push({ cls, score, components: { morph: morphScore, rules: rulesScore, stats: statsScore }, weights: w, morph, rules, stats, reasons });
  }
  out.sort((a, b) => b.score - a.score || a.cls.id.localeCompare(b.cls.id));
  return out.slice(0, topN);
}
