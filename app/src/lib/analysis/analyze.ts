// Patient analysis: preprocess → Pan-Tompkins → median beat → delineation → atrial analysis.
import { FS, POST_EXT, PRE_EXT, ms, preprocess } from '../dsp/filters';
import { panTompkins, rrStats, type RRStats } from '../dsp/panTompkins';
import { medianBeat, templateWindow } from '../dsp/beats';
import { delineate, globalFeatures, type LeadFeatures } from '../dsp/delineate';
import { atrialAnalysis, flutterAc, pLock } from '../dsp/atrial';
import type { FeatureMap, Lead } from '../types';
import { PRE } from '../dsp/filters';

export interface LeadInput { lead: Lead; signal: Float64Array | number[]; fs?: number }

export interface LeadAnalysis {
  lead: Lead;
  x: Float64Array; // preprocessed 250 Hz mV
  peaks: number[];
  kept: number[];
  ectopic: number[];
  rr: RRStats | null;
  template: Float64Array | null; // stored window (189), mV, baseline 0
  ext: Float64Array | null; // extended median beat (PRE_EXT + POST_EXT + 1)
  ectTemplate: Float64Array | null;
  feats: LeadFeatures | null;
  ectFeats: LeadFeatures | null;
  marks: { on: number; off: number; tEnd: number; pOn: number } | null; // indices in template window
  pPeaks: number[];
}

export interface PatientAnalysis {
  leads: LeadAnalysis[];
  rhythmLead: Lead | null;
  features: FeatureMap;
  rr: RRStats | null;
}

function analyzeLead(inp: LeadInput): LeadAnalysis {
  const x = preprocess(Float64Array.from(inp.signal));
  const peaks = panTompkins(x, FS);
  const rr = rrStats(peaks, FS);
  const rrMs = rr?.rr_mean ?? 800;
  const out: LeadAnalysis = { lead: inp.lead, x, peaks, kept: [], ectopic: [], rr, template: null, ext: null, ectTemplate: null, feats: null, ectFeats: null, marks: null, pPeaks: [] };
  // allow single beats for short strips (≥1 complete window)
  const mb = medianBeat(x, peaks, PRE_EXT, POST_EXT, 0.8);
  if (!mb) return out;
  out.kept = mb.kept;
  const f = delineate(mb.med, rrMs);
  if (!f) return out;
  out.feats = f;
  out.ext = mb.med;
  out.template = templateWindow(mb.med, f._bl);
  const sh = PRE_EXT - PRE;
  out.marks = { on: f._on - sh, off: f._off - sh, tEnd: f._t_end - sh, pOn: f._p_on >= 0 ? f._p_on - sh : -1 };
  // ectopic beats: correlation < 0.7 with the dominant median
  const ect = mb.all.filter((_, i) => mb.corrs[i] < 0.7);
  out.ectopic = ect;
  if (ect.length >= 1) {
    const eb = medianBeat(x, ect, PRE_EXT, POST_EXT, 0.0, 0);
    if (eb) {
      const ef = delineate(eb.med, rrMs);
      if (ef) { out.ectFeats = ef; out.ectTemplate = templateWindow(eb.med, ef._bl); }
    }
  }
  return out;
}

const RHYTHM_PREF: Lead[] = ['II', 'V1', 'I', 'aVF', 'III', 'V2', 'V5'];
const FLUTTER_LEADS: Lead[] = ['II', 'III', 'aVF', 'V1'];
const P_LEADS: Lead[] = ['II', 'III', 'aVF', 'V1', 'I'];

export function analyzePatient(inputs: LeadInput[]): PatientAnalysis {
  const leads = inputs.map(analyzeLead);
  // rhythm lead: most beats, ties broken by preference order
  let rhythm: LeadAnalysis | null = null;
  for (const la of leads) {
    if (!la.rr) continue;
    if (!rhythm || la.peaks.length > rhythm.peaks.length ||
      (la.peaks.length === rhythm.peaks.length && RHYTHM_PREF.indexOf(la.lead) >= 0 && (RHYTHM_PREF.indexOf(rhythm.lead) < 0 || RHYTHM_PREF.indexOf(la.lead) < RHYTHM_PREF.indexOf(rhythm.lead)))) rhythm = la;
  }
  const lf: Record<string, LeadFeatures | null> = {};
  for (const la of leads) if (la.feats) lf[la.lead] = la.feats;
  const rrRec = rhythm?.rr ? { ...rhythm.rr } as unknown as Record<string, number> : null;
  const g = globalFeatures(lf, rrRec);
  const fm: FeatureMap = { ...g };
  for (const la of leads) {
    if (!la.feats) continue;
    for (const [k, v] of Object.entries(la.feats)) if (!k.startsWith('_') && Number.isFinite(v)) fm[`${k}.${la.lead}`] = v as number;
  }
  if (rhythm && rhythm.feats) {
    const mb = medianBeat(rhythm.x, rhythm.peaks, PRE_EXT, POST_EXT, 0.8);
    if (mb) {
      const at = atrialAnalysis(rhythm.x, rhythm.peaks, mb.med, rhythm.feats, rhythm.rr?.hr ?? 0);
      rhythm.pPeaks = at.pPeaks;
      for (const k of ['f_peak', 'f_conc', 'f_rms', 'p_rate', 'p_ratio', 'pr_sd', 'p_drop'] as const) {
        const v = at[k]; if (v !== undefined && Number.isFinite(v)) fm[k] = v;
      }
    }
  }
  // flutter periodicity and P–QRS locking: best over the leads where atrial waves are largest
  // (same rule as db-builder/ecgdb/atrial.py)
  let fl: { ac: number; cl: number } | null = null;
  let pl: number | null = null;
  for (const name of P_LEADS) {
    const la = leads.find((l) => l.lead === name);
    if (!la || !la.rr || !la.feats || !la.ext) continue;
    if (FLUTTER_LEADS.includes(name)) {
      const r = flutterAc(la.x, la.peaks, la.ext, la.feats, la.rr.rr_mean);
      if (r && (!fl || r.ac > fl.ac)) fl = r;
    }
    const v = pLock(la.x, la.peaks, la.ext, la.feats);
    if (v !== null && (pl === null || v > pl)) pl = v;
  }
  if (fl) { fm.f_ac = fl.ac; fm.f_cl = fl.cl; }
  if (pl !== null) fm.p_lock = pl;
  // ectopic burden (over all leads with enough beats)
  const withBeats = leads.filter((l) => l.peaks.length >= 3);
  if (withBeats.length) {
    const best = withBeats.reduce((a, b) => (b.peaks.length > a.peaks.length ? b : a));
    fm.ect_frac = best.ectopic.length / Math.max(1, best.peaks.length);
    const e = leads.find((l) => l.ectFeats);
    if (e?.ectFeats) fm.ect_qrs = e.ectFeats.qrs;
  }
  return { leads, rhythmLead: rhythm?.lead ?? null, features: fm, rr: rhythm?.rr ?? null };
}

export const SAMPLE_MS = 1000 / FS;
export const msToSamples = (v: number) => ms(v);
