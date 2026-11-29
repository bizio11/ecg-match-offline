// Deterministic filters — 1:1 port of db-builder/ecgdb/dsp.py (keep in sync).
export const FS = 250;
export const PRE = 63; // template window: -252 ms
export const POST = 125; // +500 ms
export const WIN = PRE + POST + 1;
export const PRE_EXT = 100; // delineation window: -400 ms
export const POST_EXT = 175; // +700 ms

export const ms = (v: number, fs = FS) => Math.floor((v * fs) / 1000 + 0.5);

type Sos = [number, number, number, number, number]; // b0 b1 b2 a1 a2 (a0 = 1)

/** 2nd-order Butterworth via bilinear transform with prewarping (== scipy butter(2)). */
export function butter2(fc: number, fs: number, type: 'lp' | 'hp'): Sos {
  const K = Math.tan((Math.PI * fc) / fs);
  const Q = Math.SQRT1_2;
  const norm = 1 / (1 + K / Q + K * K);
  const a1 = 2 * (K * K - 1) * norm;
  const a2 = (1 - K / Q + K * K) * norm;
  if (type === 'lp') {
    const b0 = K * K * norm;
    return [b0, 2 * b0, b0, a1, a2];
  }
  return [norm, -2 * norm, norm, a1, a2];
}

function sosfilt(s: Sos, x: Float64Array, zi0: number): Float64Array {
  const [b0, b1, b2, a1, a2] = s;
  const g = (b0 + b1 + b2) / (1 + a1 + a2);
  let z2 = zi0 * (b2 - a2 * g);
  let z1 = zi0 * (b1 - a1 * g) + z2;
  const y = new Float64Array(x.length);
  for (let i = 0; i < x.length; i++) {
    const xi = x[i];
    const yi = b0 * xi + z1;
    z1 = b1 * xi - a1 * yi + z2;
    z2 = b2 * xi - a2 * yi;
    y[i] = yi;
  }
  return y;
}

/** Zero-phase forward-backward filtering with odd extension (scipy sosfiltfilt semantics). */
export function filtfilt(s: Sos, xin: ArrayLike<number>): Float64Array {
  const n = xin.length;
  const pad = Math.min(9, n - 1);
  if (n < 2) return Float64Array.from(xin);
  const ext = new Float64Array(n + 2 * pad);
  for (let i = 0; i < pad; i++) ext[i] = 2 * xin[0] - xin[pad - i];
  for (let i = 0; i < n; i++) ext[pad + i] = xin[i];
  for (let i = 0; i < pad; i++) ext[pad + n + i] = 2 * xin[n - 1] - xin[n - 2 - i];
  let y = sosfilt(s, ext, ext[0]);
  y.reverse();
  y = sosfilt(s, y, y[0]);
  y.reverse();
  return y.slice(pad, pad + n);
}

/** Median filter, 'nearest' edge mode (== scipy.ndimage.median_filter mode='nearest'). */
export function medianFilter(x: ArrayLike<number>, size: number): Float64Array {
  const n = x.length;
  const h = Math.floor(size / 2);
  const out = new Float64Array(n);
  const win: number[] = [];
  const at = (i: number) => x[Math.min(n - 1, Math.max(0, i))];
  // sorted window maintained by binary insertion/removal
  for (let i = -h; i <= h; i++) insertSorted(win, at(i));
  for (let i = 0; i < n; i++) {
    out[i] = win[h];
    removeSorted(win, at(i - h));
    insertSorted(win, at(i + h + 1));
  }
  return out;
}
function lowerBound(a: number[], v: number) {
  let lo = 0, hi = a.length;
  while (lo < hi) { const m = (lo + hi) >> 1; if (a[m] < v) lo = m + 1; else hi = m; }
  return lo;
}
function insertSorted(a: number[], v: number) { a.splice(lowerBound(a, v), 0, v); }
function removeSorted(a: number[], v: number) { const i = lowerBound(a, v); a.splice(i, 1); }

export function removeBaseline(x: ArrayLike<number>, fs = FS): Float64Array {
  const w1 = ms(200, fs) | 1;
  const w2 = ms(600, fs) | 1;
  const b = medianFilter(medianFilter(x, w1), w2);
  const y = new Float64Array(x.length);
  for (let i = 0; i < x.length; i++) y[i] = x[i] - b[i];
  return y;
}

export function bandpass(x: ArrayLike<number>, lo = 0.5, hi = 40, fs = FS): Float64Array {
  if (x.length < 32) return Float64Array.from(x);
  return filtfilt(butter2(hi, fs, 'lp'), filtfilt(butter2(lo, fs, 'hp'), x));
}

/** Baseline-wander removal + 0.5–40 Hz band-pass, zero-phase (forward-backward).
 *  The 0.5 Hz high-pass IS the baseline removal: a zero-phase high-pass ≤ 0.67 Hz preserves
 *  the ST segment (AHA/ACCF/HRS 2007). Median-filter baselines (200/600 ms) are NOT used
 *  because they flatten ST elevation plateaus. Input must already be at FS. */
export const preprocess = (x: ArrayLike<number>, fs = FS) => bandpass(x, 0.5, 40, fs);

/** Linear-interpolation resampling of a uniformly sampled signal. */
export function resampleLinear(x: ArrayLike<number>, fsIn: number, fsOut = FS): Float64Array {
  const dur = (x.length - 1) / fsIn;
  const n = Math.floor(dur * fsOut) + 1;
  const y = new Float64Array(n);
  for (let i = 0; i < n; i++) {
    const t = (i / fsOut) * fsIn;
    const k = Math.floor(t);
    const f = t - k;
    y[i] = k + 1 < x.length ? x[k] * (1 - f) + x[k + 1] * f : x[x.length - 1];
  }
  return y;
}

// ---------------------------------------------------------------- statistics
export function mean(a: ArrayLike<number>) { let s = 0; for (let i = 0; i < a.length; i++) s += a[i]; return a.length ? s / a.length : NaN; }
export function std(a: ArrayLike<number>) { const m = mean(a); let s = 0; for (let i = 0; i < a.length; i++) s += (a[i] - m) ** 2; return a.length ? Math.sqrt(s / a.length) : NaN; }
/** numpy.percentile default ('linear'). */
export function percentile(arr: ArrayLike<number>, q: number) {
  const a = Array.from(arr).filter((v) => Number.isFinite(v)).sort((x, y) => x - y);
  if (!a.length) return NaN;
  const pos = ((a.length - 1) * q) / 100;
  const lo = Math.floor(pos), hi = Math.ceil(pos);
  return a[lo] + (a[hi] - a[lo]) * (pos - lo);
}
export const median = (a: ArrayLike<number>) => percentile(a, 50);
export function gradient(x: ArrayLike<number>): Float64Array {
  const n = x.length; const d = new Float64Array(n);
  if (n < 2) return d;
  d[0] = x[1] - x[0]; d[n - 1] = x[n - 1] - x[n - 2];
  for (let i = 1; i < n - 1; i++) d[i] = (x[i + 1] - x[i - 1]) / 2;
  return d;
}
export function pearson(a: ArrayLike<number>, b: ArrayLike<number>) {
  const n = Math.min(a.length, b.length); let ma = 0, mb = 0;
  for (let i = 0; i < n; i++) { ma += a[i]; mb += b[i]; }
  ma /= n; mb /= n; let num = 0, da = 0, db = 0;
  for (let i = 0; i < n; i++) { const x = a[i] - ma, y = b[i] - mb; num += x * y; da += x * x; db += y * y; }
  const den = Math.sqrt(da * db); return den > 0 ? num / den : 0;
}
export function znorm(v: ArrayLike<number>): Float64Array {
  const m = mean(v), s = std(v); const o = new Float64Array(v.length);
  for (let i = 0; i < v.length; i++) o[i] = s > 1e-9 ? (v[i] - m) / s : 0;
  return o;
}
