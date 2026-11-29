// Pan & Tompkins (1985) QRS detector — 1:1 port of db-builder/ecgdb/dsp.py::pan_tompkins.
import { FS, butter2, filtfilt, mean, median, ms, std } from './filters';

function mwi(sq: Float64Array, w: number) {
  const n = sq.length, h1 = Math.floor(w / 2), h2 = w - h1 - 1;
  const c = new Float64Array(n + 1);
  for (let i = 0; i < n; i++) c[i + 1] = c[i] + sq[i];
  const out = new Float64Array(n);
  for (let i = 0; i < n; i++) {
    const lo = Math.min(n, Math.max(0, i - h1)), hi = Math.min(n, Math.max(0, i + h2 + 1));
    out[i] = (c[hi] - c[lo]) / w;
  }
  return out;
}

export interface PTDebug { mwi: Float64Array; }

/** Returns R fiducials (max |x| near each QRS) on a preprocessed 250 Hz lead. */
export function panTompkins(x: ArrayLike<number>, fs = FS, debug?: PTDebug): number[] {
  const n = x.length;
  if (n < fs) return [];
  let y = filtfilt(butter2(5, fs, 'hp'), x);
  y = filtfilt(butter2(15, fs, 'lp'), y);
  const d = new Float64Array(n);
  for (let k = 2; k < n - 2; k++) d[k] = (-y[k - 2] - 2 * y[k - 1] + 2 * y[k + 1] + y[k + 2]) / 8;
  const w = ms(150, fs);
  const sq = new Float64Array(n);
  for (let i = 0; i < n; i++) sq[i] = d[i] * d[i];
  const m = mwi(sq, w);
  if (debug) debug.mwi = m;

  const cand: number[] = [];
  for (let k = 1; k < n - 1; k++) if (m[k] > m[k - 1] && m[k] >= m[k + 1]) cand.push(k);
  const learn = m.subarray(0, 2 * fs);
  let spki = 0.25 * Math.max(...learn);
  let npki = 0.5 * mean(learn);
  let th1 = npki + 0.25 * (spki - npki);
  const refr = ms(200, fs), twin = ms(360, fs);
  const qrs: number[] = [];
  const slope = (k: number) => { let mx = 0; for (let i = Math.max(0, k - w); i <= k; i++) mx = Math.max(mx, Math.abs(d[i])); return mx; };

  for (const p of cand) {
    if (qrs.length >= 2) {
      const last = qrs.slice(-9); const rr: number[] = [];
      for (let i = 1; i < last.length; i++) rr.push(last[i] - last[i - 1]);
      const rrAvg = mean(rr);
      if (p - qrs[qrs.length - 1] > 1.66 * rrAvg) {
        let best = -1;
        for (const q of cand) {
          if (q <= qrs[qrs.length - 1] + refr) continue;
          if (q >= p - refr) break;
          if (m[q] > 0.5 * th1 && (best < 0 || m[q] > m[best])) best = q;
        }
        if (best >= 0) {
          qrs.push(best);
          spki = 0.25 * m[best] + 0.75 * spki;
          th1 = npki + 0.25 * (spki - npki);
        }
      }
    }
    if (qrs.length && p - qrs[qrs.length - 1] < refr) {
      if (m[p] > m[qrs[qrs.length - 1]] && m[p] > th1) qrs[qrs.length - 1] = p;
      continue;
    }
    if (m[p] > th1) {
      if (qrs.length && p - qrs[qrs.length - 1] < twin && slope(p) < 0.5 * slope(qrs[qrs.length - 1])) {
        npki = 0.125 * m[p] + 0.875 * npki;
      } else {
        qrs.push(p);
        spki = 0.125 * m[p] + 0.875 * spki;
      }
    } else {
      npki = 0.125 * m[p] + 0.875 * npki;
    }
    th1 = npki + 0.25 * (spki - npki);
  }

  const half = ms(75, fs);
  const out: number[] = [];
  for (const k of qrs) {
    const a = Math.max(0, k - half), b = Math.min(n, k + half + 1);
    let r = a;
    for (let i = a; i < b; i++) if (Math.abs(x[i]) > Math.abs(x[r])) r = i;
    if (out.length && r - out[out.length - 1] < refr) {
      if (Math.abs(x[r]) > Math.abs(x[out[out.length - 1]])) out[out.length - 1] = r;
      continue;
    }
    out.push(r);
  }
  return out;
}

export function refinePeaks(x: ArrayLike<number>, peaks: number[], half = 15): number[] {
  const n = x.length; const out: number[] = [];
  for (const k of peaks) {
    const a = Math.max(0, k - half), b = Math.min(n, k + half + 1);
    if (b <= a) continue;
    let r = a; for (let i = a; i < b; i++) if (Math.abs(x[i]) > Math.abs(x[r])) r = i;
    out.push(r);
  }
  return out;
}

export interface RRStats { rr_mean: number; hr: number; sdnn: number; rmssd: number; rr_cv: number; rr_irr: number; rr_pause: number; rr: number[] }

export function rrStats(peaks: number[], fs = FS): RRStats | null {
  if (peaks.length < 3) return null;
  const rr: number[] = [];
  for (let i = 1; i < peaks.length; i++) rr.push(((peaks[i] - peaks[i - 1]) * 1000) / fs);
  const m = mean(rr);
  const drr: number[] = []; for (let i = 1; i < rr.length; i++) drr.push(rr[i] - rr[i - 1]);
  return {
    rr,
    rr_mean: m,
    hr: 60000 / m,
    sdnn: std(rr),
    rmssd: drr.length ? Math.sqrt(mean(drr.map((v) => v * v))) : 0,
    rr_cv: std(rr) / m,
    rr_irr: drr.length ? median(drr.map(Math.abs)) / m : 0,
    rr_pause: Math.max(...rr) / median(rr),
  };
}
