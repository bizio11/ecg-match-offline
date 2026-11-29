// Atrial activity analysis on the QRS-T–cancelled residual (deterministic).
//  * f-wave spectrum (AF / flutter): dominant frequency 3–10 Hz and its concentration
//  * P-wave train (AV blocks): atrial rate, beat-to-beat PR variability, non-conducted P
import { FS, mean, median, ms, pearson, std } from './filters';
import type { LeadFeatures } from './delineate';
import { PRE_EXT } from './filters';

function fftMag2(re: Float64Array): Float64Array {
  const n = re.length; const im = new Float64Array(n);
  for (let i = 1, j = 0; i < n; i++) {
    let bit = n >> 1; for (; j & bit; bit >>= 1) j ^= bit; j ^= bit;
    if (i < j) { [re[i], re[j]] = [re[j], re[i]]; }
  }
  for (let len = 2; len <= n; len <<= 1) {
    const ang = (-2 * Math.PI) / len; const wr = Math.cos(ang), wi = Math.sin(ang);
    for (let i = 0; i < n; i += len) {
      let cr = 1, ci = 0;
      for (let k = 0; k < len / 2; k++) {
        const a = i + k, b = a + len / 2;
        const tr = re[b] * cr - im[b] * ci, ti = re[b] * ci + im[b] * cr;
        re[b] = re[a] - tr; im[b] = im[a] - ti; re[a] += tr; im[a] += ti;
        const ncr = cr * wr - ci * wi; ci = cr * wi + ci * wr; cr = ncr;
      }
    }
  }
  const p = new Float64Array(n / 2 + 1);
  for (let i = 0; i <= n / 2; i++) p[i] = re[i] * re[i] + im[i] * im[i];
  return p;
}

export interface AtrialResult {
  f_peak?: number; f_conc?: number; f_rms?: number;
  p_rate?: number; p_ratio?: number; pr_sd?: number; p_drop?: number;
  pPeaks: number[]; residual: Float64Array;
}

export function atrialAnalysis(x: Float64Array, peaks: number[], ext: Float64Array, f: LeadFeatures, hr: number, fs = FS): AtrialResult {
  const n = x.length;
  const res = Float64Array.from(x);
  const valid = new Uint8Array(n).fill(1);
  // QRS-T template: from QRS onset-8 ms to T end + 20 ms, tapered, baseline-relative
  const a0 = Math.max(0, f._on - ms(8, fs));
  const a1 = Math.min(ext.length - 1, Math.round(Number.isFinite(f._t_end) ? f._t_end : f._off + ms(250, fs)) + ms(20, fs));
  const tmpl = new Float64Array(ext.length);
  const taper = ms(16, fs);
  for (let i = a0; i <= a1; i++) {
    let w = 1;
    if (i - a0 < taper) w = (i - a0) / taper; else if (a1 - i < taper) w = (a1 - i) / taper;
    tmpl[i] = (ext[i] - f._bl) * w;
  }
  for (const r of peaks) {
    for (let i = 0; i < tmpl.length; i++) {
      const k = r - PRE_EXT + i; if (k >= 0 && k < n) res[k] -= tmpl[i];
    }
    for (let k = r - ms(60, fs); k <= r + ms(80, fs); k++) if (k >= 0 && k < n) { valid[k] = 0; }
  }
  // ignore filter edges
  for (let k = 0; k < Math.min(n, ms(200, fs)); k++) { valid[k] = 0; valid[n - 1 - k] = 0; }
  const out: AtrialResult = { pPeaks: [], residual: res };
  const vals: number[] = []; for (let i = 0; i < n; i++) if (valid[i]) vals.push(res[i]);
  if (vals.length < fs) return out;
  out.f_rms = Math.sqrt(mean(vals.map((v) => v * v)));

  // spectrum of the residual (blanked samples zeroed, Hann window)
  let N = 1; while (N < n) N <<= 1; N = Math.max(N, 4096);
  const buf = new Float64Array(N);
  const mv = mean(vals);
  for (let i = 0; i < n; i++) buf[i] = valid[i] ? (res[i] - mv) * (0.5 - 0.5 * Math.cos((2 * Math.PI * i) / (n - 1))) : 0;
  const P = fftMag2(buf);
  const df = fs / N;
  const k3 = Math.ceil(3 / df), k10 = Math.floor(10 / df);
  let kp = k3, tot = 0; for (let k = k3; k <= k10; k++) { tot += P[k]; if (P[k] > P[kp]) kp = k; }
  const kw = Math.round(0.5 / df); let pk = 0;
  for (let k = Math.max(k3, kp - kw); k <= Math.min(k10, kp + kw); k++) pk += P[k];
  out.f_peak = kp * df; out.f_conc = tot > 0 ? pk / tot : 0;

  // P-wave train on the residual
  const mad = median(vals.map((v) => Math.abs(v - median(vals))));
  const polarity = Number.isFinite(f.p) && f.p_present === 1 ? Math.sign(f.p) || 1 : (Math.max(...vals) >= -Math.min(...vals) ? 1 : -1);
  const pAmp = Number.isFinite(f.p) && f.p_present === 1 ? Math.abs(f.p) : 0.08;
  const thr = Math.max(0.04, 0.5 * pAmp, 4 * 1.4826 * mad);
  const refr = ms(200, fs);
  const cands: number[] = [];
  for (let i = 1; i < n - 1; i++) {
    if (!valid[i]) continue;
    const v = polarity * res[i];
    if (v > thr && v >= polarity * res[i - 1] && v > polarity * res[i + 1]) {
      const last = cands[cands.length - 1];
      if (last !== undefined && i - last < refr) { if (v > polarity * res[last]) cands[cands.length - 1] = i; } else cands.push(i);
    }
  }
  out.pPeaks = cands;
  const validSec = vals.length / fs;
  // rate over valid (non-blanked) time only, so P waves hidden in QRS windows do not bias it
  out.p_rate = (cands.length / validSec) * 60;
  if (hr > 0) out.p_ratio = out.p_rate / hr;
  const onOff = PRE_EXT - f._on; // R - onset in samples
  const prs: number[] = [];
  for (const r of peaks) {
    const onset = r - onOff;
    let best = -1;
    for (const c of cands) if (c < onset - ms(60, fs) && c > onset - ms(450, fs)) best = c;
    if (best >= 0) prs.push(((onset - best) * 1000) / fs);
  }
  if (prs.length >= 3) out.pr_sd = std(prs);
  let intervals = 0, dropped = 0;
  for (let i = 1; i < peaks.length; i++) {
    const a = peaks[i - 1] + ms(100, fs), b = peaks[i] - ms(60, fs);
    if (b - a < ms(100, fs)) continue;
    intervals++;
    const cnt = cands.filter((c) => c > a && c < b).length;
    if (cnt >= 2) dropped++;
  }
  if (intervals >= 2) out.p_drop = dropped / intervals;
  return out;
}

// Organised atrial activity (flutter waves): QRS-T cancelled with the median beat scaled per beat
// (least squares, clipped to 0.6–1.4), then the normalised autocorrelation of the residual outside
// the QRS windows. Index = max over the autocorrelation's local maxima at lags L of 160–350 ms
// (atrial cycle 170–375/min) of c(L) − c(L/2): a periodic F wave correlates at one cycle and
// anti-correlates at half a cycle. Lags within ±12% of the RR are skipped (residual T waves repeat
// at the RR). Same algorithm as db-builder/ecgdb/atrial.py.
export function flutterAc(x: Float64Array, peaks: number[], ext: Float64Array, f: LeadFeatures, rrMs: number, fs = FS): { ac: number; cl: number } | null {
  const n = x.length;
  const res = Float64Array.from(x);
  const valid = new Uint8Array(n).fill(1);
  const a0 = Math.max(0, f._on - ms(8, fs));
  const a1 = Math.min(ext.length - 1, Math.round(Number.isFinite(f._t_end) ? f._t_end : f._off + ms(250, fs)) + ms(20, fs));
  const tmpl = new Float64Array(ext.length);
  const taper = ms(16, fs);
  for (let i = a0; i <= a1; i++) {
    let w = 1;
    if (i - a0 < taper) w = (i - a0) / taper; else if (a1 - i < taper) w = (a1 - i) / taper;
    tmpl[i] = (ext[i] - f._bl) * w;
  }
  for (const r of peaks) {
    const k0 = r - PRE_EXT;
    const i0 = Math.max(0, -k0), i1 = Math.min(tmpl.length, n - k0);
    if (i1 > i0) {
      let d = 0, xt = 0;
      for (let i = i0; i < i1; i++) { d += tmpl[i] * tmpl[i]; xt += x[k0 + i] * tmpl[i]; }
      const al = d > 0 ? Math.min(1.4, Math.max(0.6, xt / d)) : 1;
      for (let i = i0; i < i1; i++) res[k0 + i] -= al * tmpl[i];
    }
    for (let k = Math.max(0, r - ms(60, fs)); k < Math.min(n, r + ms(80, fs) + 1); k++) valid[k] = 0;
  }
  const e = Math.min(n, ms(200, fs));
  for (let k = 0; k < e; k++) { valid[k] = 0; valid[n - 1 - k] = 0; }
  let nv = 0, m = 0;
  for (let i = 0; i < n; i++) if (valid[i]) { nv++; m += res[i]; }
  if (nv < fs) return null;
  m /= nv;
  const z = new Float64Array(n);
  for (let i = 0; i < n; i++) z[i] = valid[i] ? res[i] - m : 0;
  const lo = ms(160, fs), hi = ms(350, fs);
  const c = new Map<number, number>();
  for (let L = Math.max(1, Math.round(lo / 2)); L <= hi + 1; L++) {
    let cnt = 0, ab = 0, aa = 0, bb = 0;
    for (let i = 0; i + L < n; i++) {
      if (!valid[i] || !valid[i + L]) continue;
      cnt++; const a = z[i], b = z[i + L]; ab += a * b; aa += a * a; bb += b * b;
    }
    if (cnt < fs) continue;
    const den = Math.sqrt(aa * bb);
    c.set(L, den > 0 ? ab / den : 0);
  }
  let best = -Infinity, bestL = 0;
  for (let L = lo; L <= hi; L++) {
    if (rrMs > 0 && Math.abs((L * 1000) / fs - rrMs) < 0.12 * rrMs) continue;
    const h = Math.round(L / 2);
    const cl = c.get(L), cm = c.get(L - 1), cp = c.get(L + 1), ch = c.get(h);
    if (cl === undefined || cm === undefined || cp === undefined || ch === undefined) continue;
    if (cl < cm || cl < cp) continue; // only true periodicity peaks, not the edge of a slow trend
    if (cl - ch > best) { best = cl - ch; bestL = L; }
  }
  return bestL === 0 ? null : { ac: best, cl: (bestL * 1000) / fs };
}

// P–QRS locking: median Pearson correlation between each beat's window of the 300 ms before QRS
// onset (P wave + PR segment) and the same window of the median beat. In sinus rhythm (any PR) the
// P wave repeats at a fixed distance from the QRS (0.9–1.0); with AV dissociation / non-conducted P
// waves (2nd–3rd degree AV block) or fibrillation it does not. Beats whose window would reach into
// the previous QRS are skipped. Same algorithm as db-builder/ecgdb/atrial.py.
export function pLock(x: Float64Array, peaks: number[], ext: Float64Array, f: LeadFeatures, fs = FS): number | null {
  const n = x.length;
  const w0 = f._on - ms(300, fs), w1 = f._on - ms(20, fs);
  if (w0 < 0) return null;
  const mw = ext.subarray(w0, w1);
  const cs: number[] = [];
  for (let i = 0; i < peaks.length; i++) {
    const r = peaks[i]; const k0 = r - PRE_EXT;
    if (k0 + w0 < 0 || k0 + w1 > n) continue;
    if (i > 0 && r - peaks[i - 1] < PRE_EXT - w0 + ms(60, fs)) continue;
    cs.push(pearson(x.subarray(k0 + w0, k0 + w1), mw));
  }
  return cs.length < 3 ? null : median(cs);
}
