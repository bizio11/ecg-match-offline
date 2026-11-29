// Deterministic delineation of a median beat — 1:1 port of db-builder/ecgdb/delineate.py.
import { FS, PRE_EXT, gradient, median, ms, percentile } from './filters';

export interface LeadFeatures {
  j: number; st60: number; st80: number; r: number; s: number; q: number;
  t: number; tpos: number; tneg: number; tbiph: number; tw: number;
  p: number; p_present: number; pr: number; prd: number; term: number;
  delta: number; qrsnet: number; qarea: number; qrs: number; qt: number; stS: number; stT: number; stslope: number;
  _on: number; _off: number; _bl: number; _t_end: number; _p_on: number;
}

const sign = (v: number) => (v > 0 ? 1 : v < 0 ? -1 : 0);

export function delineate(b: ArrayLike<number>, rrMs: number, r = PRE_EXT, fs = FS): LeadFeatures | null {
  const n = b.length;
  if (n < r + ms(200, fs)) return null;
  const d = gradient(b);
  const ad = d.map(Math.abs);
  const lo = Math.max(1, r - ms(120, fs));
  const hi = Math.min(n - 2, r + ms(180, fs));
  let m = 0; for (let i = lo; i <= hi; i++) m = Math.max(m, ad[i]);
  if (m <= 1e-9) return null;
  let first = -1, last = -1;
  for (let i = lo; i <= hi; i++) if (ad[i] > 0.3 * m) { if (first < 0) first = i; last = i; }
  // boundaries need a SUSTAINED low slope (16 ms), so q/s nadirs (instantaneous zero slope) are crossed
  const thr = 0.1 * m, S = ms(16, fs);
  const quietBack = (i: number) => { for (let k = 0; k < S; k++) if (i - k < 0 || ad[i - k] >= thr) return false; return true; };
  const quietFwd = (i: number) => { for (let k = 0; k < S; k++) if (i + k >= n || ad[i + k] >= thr) return false; return true; };
  let on = first;
  while (on > lo && !quietBack(on)) on--;
  let off = last;
  while (off < hi && !quietFwd(off)) off++;

  const L = ms(20, fs);
  const s0 = Math.max(0, on - ms(80, fs));
  let bestS = -1, bestC = Infinity;
  for (let s = s0; s < on - L; s++) {
    let c = 0; for (let i = s; i < s + L; i++) c += ad[i];
    if (c < bestC - 1e-12) { bestC = c; bestS = s; }
  }
  let bl: number;
  if (bestS >= 0) { bl = 0; for (let i = bestS; i < bestS + L; i++) bl += b[i]; bl /= L; } else bl = b[Math.max(0, on - 2)];
  const at = (i: number) => b[Math.min(n - 1, Math.max(0, i))] - bl;

  const j = at(off), st60 = at(off + ms(60, fs)), st80 = at(off + ms(80, fs));
  const seg: number[] = []; for (let i = on; i <= off; i++) seg.push(b[i] - bl);
  let ir = 0; for (let i = 1; i < seg.length; i++) if (seg[i] > seg[ir]) ir = i;
  const rAmp = Math.max(seg[ir], 0);
  const qAmp = ir > 0 ? Math.max(-Math.min(...seg.slice(0, ir)), 0) : 0;
  const sAmp = Math.max(-Math.min(...seg.slice(ir)), 0);
  const nt = Math.min(seg.length, ms(40, fs));
  let term = 0; for (let i = seg.length - nt; i < seg.length; i++) term += seg[i]; term /= nt;
  const nd = Math.min(ms(40, fs), off - on + 1);
  let delta = 0; for (let i = on; i < on + nd; i++) delta += ad[i]; delta = delta / nd / m;
  const qrsnet = rAmp - Math.max(qAmp, sAmp);
  let qarea = 0; for (const v of seg) qarea += v; qarea = (qarea * 1000) / fs; // net QRS area, mV*ms (frontal axis)
  const qrsMs = ((off - on) * 1000) / fs;

  // T wave
  const tLo = off + ms(60, fs);
  let tHi = Math.min(n - 1, r + Math.trunc((Math.min(0.65 * rrMs, 600) * fs) / 1000));
  if (tHi <= tLo + 5) tHi = Math.min(n - 1, tLo + ms(200, fs));
  let t = NaN, tpos = NaN, tneg = NaN, tw = NaN, tbiph = 0, tEnd = NaN, qt = NaN;
  if (tHi > tLo + 2) {
    const tseg: number[] = []; for (let i = tLo; i <= tHi; i++) tseg.push(b[i] - bl);
    let it = 0, imax = 0, imin = 0;
    for (let i = 1; i < tseg.length; i++) {
      if (Math.abs(tseg[i]) > Math.abs(tseg[it])) it = i;
      if (tseg[i] > tseg[imax]) imax = i;
      if (tseg[i] < tseg[imin]) imin = i;
    }
    t = tseg[it]; tpos = Math.max(tseg[imax], 0); tneg = Math.min(tseg[imin], 0);
    // Wellens A: +/- T, both lobes >= 1 mm, the negative one terminal and >= 1/3 of the positive
    tbiph = tpos >= 0.1 && tneg <= -0.1 && -tneg >= tpos / 3 && imax < imin ? 1 : 0;
    const ip = tLo + it;
    if (ip < tHi) {
      let k = ip;
      for (let i = ip; i <= tHi; i++) if (t > 0 ? d[i] < d[k] : d[i] > d[k]) k = i;
      const sl = d[k], v = b[k] - bl;
      const te = Math.abs(sl) > 1e-9 ? k - v / sl : tHi;
      tEnd = Math.min(Math.max(te, ip), tHi);
    } else tEnd = tHi;
    qt = ((tEnd - on) * 1000) / fs;
    const half = Math.abs(t) / 2;
    let a = it; while (a > 0 && Math.abs(tseg[a - 1]) >= half && sign(tseg[a - 1]) === sign(t)) a--;
    let z = it; while (z < tseg.length - 1 && Math.abs(tseg[z + 1]) >= half && sign(tseg[z + 1]) === sign(t)) z++;
    tw = ((z - a + 1) * 1000) / fs;
  }

  // P wave
  let p = NaN, pr = NaN, prd = NaN, pPresent = NaN, pOn = -1;
  const pHi = on - ms(30, fs);
  const pLo = Math.max(0, on - ms(300, fs), r - Math.trunc((0.45 * rrMs * fs) / 1000));
  if (pHi - pLo >= ms(40, fs)) {
    const pseg: number[] = []; for (let i = pLo; i <= pHi; i++) pseg.push(b[i] - bl);
    let ip = 0; for (let i = 1; i < pseg.length; i++) if (Math.abs(pseg[i]) > Math.abs(pseg[ip])) ip = i;
    p = pseg[ip];
    const boundary = ip <= 1 || ip >= pseg.length - 2;
    pPresent = Math.abs(p) >= 0.05 && !boundary ? 1 : 0;
    if (pPresent > 0) {
      // onset = where the upslope towards the P peak becomes flat (sustained 12 ms),
      // searched at most 100 ms before the peak: robust to a TP/PR level offset
      const sg = p > 0 ? 1 : -1;
      const pd = Array.from(gradient(pseg), (v) => v * sg);
      const a0 = Math.max(0, ip - ms(100, fs));
      let k = a0; for (let i = a0 + 1; i <= ip; i++) if (pd[i] > pd[k]) k = i;
      const pthr = 0.15 * Math.max(pd[k], 1e-9);
      const Q = ms(12, fs);
      const flat = (i: number) => { for (let q = 0; q < Q; q++) if (!(i - q >= 0 && pd[i - q] < pthr)) return false; return true; };
      while (k > a0 && !flat(k)) k--;
      pOn = pLo + k;
      pr = ((on - pOn) * 1000) / fs;
      if (k > ms(20, fs)) {
        let tp = 0; const L2 = ms(20, fs); for (let i = 0; i < L2; i++) tp += pseg[i]; tp /= L2;
        prd = -tp;
      }
    }
  }
  const stS = qrsnet < 0 && sAmp > 0.1 ? -st60 / sAmp : NaN;
  const stT = Number.isFinite(tpos) && tpos > 0.05 ? st60 / tpos : NaN;
  return {
    j, st60, st80, r: rAmp, s: sAmp, q: qAmp, t, tpos, tneg, tbiph, tw, p, p_present: pPresent, pr, prd,
    term, delta, qrsnet, qarea, qrs: qrsMs, qt, stS, stT, stslope: st80 - j,
    _on: on, _off: off, _bl: bl, _t_end: tEnd, _p_on: pOn,
  };
}

export type Globals = Record<string, number>;

/** Combine per-lead delineation into global intervals (port of global_features). */
export function globalFeatures(lf: Record<string, LeadFeatures | null>, rr: Record<string, number> | null): Globals {
  const g: Globals = {};
  if (rr) for (const k of ['hr', 'rr_cv', 'rr_irr', 'sdnn', 'rmssd', 'rr_pause']) if (k in rr) g[k] = rr[k];
  const list = Object.values(lf).filter(Boolean) as LeadFeatures[];
  if (!list.length) return g;
  // global QRS: from the early onsets to the late offsets across leads (20th/80th percentile,
  // robust to one noisy lead) - closer to the clinical "earliest onset to latest offset"
  g.qrs = ((percentile(list.map((f) => f._off), 80) - percentile(list.map((f) => f._on), 20)) * 1000) / FS;
  g.qt = percentile(list.map((f) => f.qt), 75);
  const pres = list.map((f) => f.p_present).filter((v) => Number.isFinite(v));
  if (pres.length) {
    g.p_present = pres.reduce((a, b) => a + b, 0) / pres.length >= 0.5 ? 1 : 0;
    const prs = list.filter((f) => f.p_present === 1).map((f) => f.pr);
    g.pr = prs.length ? median(prs) : NaN;
  }
  if (rr?.rr_mean && Number.isFinite(g.qt)) {
    const s = rr.rr_mean / 1000;
    g.qtc_b = g.qt / Math.sqrt(s);
    g.qtc_f = g.qt / Math.cbrt(s);
  }
  const get = (L: string, k: keyof LeadFeatures) => (lf[L] ? (lf[L]![k] as number) : NaN);
  const sV1 = get('V1', 's'), rV5 = get('V5', 'r'), rV6 = get('V6', 'r');
  if (Number.isFinite(sV1) && (Number.isFinite(rV5) || Number.isFinite(rV6)))
    g.sokolow = sV1 + Math.max(...[rV5, rV6].filter(Number.isFinite));
  const rAvl = get('aVL', 'r'), sV3 = get('V3', 's');
  if (Number.isFinite(rAvl) && Number.isFinite(sV3)) g.cornell = rAvl + sV3;
  const nI = get('I', 'qarea'), nAvf = get('aVF', 'qarea');
  if (Number.isFinite(nI) && Number.isFinite(nAvf)) g.axis = (Math.atan2(nAvf, nI) * 180) / Math.PI;
  return g;
}
