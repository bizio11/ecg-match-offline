// Atrial activity analysis on the QRS-T–cancelled residual (deterministic).
//  * f-wave spectrum (AF / flutter): dominant frequency 3–10 Hz and its concentration
//  * P-wave train (AV blocks): atrial rate, beat-to-beat PR variability, non-conducted P
import { FS, mean, median, ms, std } from './filters';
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
