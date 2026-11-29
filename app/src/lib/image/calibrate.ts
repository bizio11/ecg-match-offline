// Automatic grid pitch (px/mm) from the grid evidence map via autocorrelation of projections.
import type { Gray } from './core';

export interface PitchEstimate { pxPerMm: number; confidence: number; axis: 'x' | 'y' | 'xy'; majorPx: number; method: string }

function autocorr(p: Float64Array, maxLag: number): Float64Array {
  const n = p.length; let m = 0; for (const v of p) m += v; m /= n;
  const q = p.map((v) => v - m); const ac = new Float64Array(maxLag + 1);
  for (let l = 0; l <= maxLag; l++) { let s = 0; for (let i = 0; i + l < n; i++) s += q[i] * q[i + l]; ac[l] = s / (n - l); }
  const a0 = ac[0] || 1; for (let l = 0; l <= maxLag; l++) ac[l] /= a0;
  return ac;
}
function peaks(ac: Float64Array, from: number): number[] {
  const out: number[] = [];
  for (let l = Math.max(2, from); l < ac.length - 1; l++) if (ac[l] > ac[l - 1] && ac[l] >= ac[l + 1] && ac[l] > 0.05) out.push(l);
  return out;
}
const parabolic = (ac: Float64Array, l: number) => {
  const a = ac[l - 1], b = ac[l], c = ac[l + 1]; const d = a - 2 * b + c; return d !== 0 ? l + (0.5 * (a - c)) / d : l;
};
/** refine a period by locating the peak nearest to k·p and dividing by k */
function refine(ac: Float64Array, p: number): number {
  let best = p;
  for (const k of [10, 5, 4, 3, 2]) {
    const c = Math.round(k * p); if (c + 2 >= ac.length) continue;
    let l = c; for (let d = -2; d <= 2; d++) if (ac[c + d] > ac[l]) l = c + d;
    if (ac[l] > ac[l - 1] && ac[l] >= ac[l + 1]) { best = parabolic(ac, l) / k; break; }
  }
  return best;
}

function axisPitch(proj: Float64Array): { p: number; conf: number; major: number; method: string } | null {
  const maxLag = Math.min(600, Math.floor(proj.length / 3));
  if (maxLag < 12) return null;
  const ac = autocorr(proj, maxLag);
  const pk = peaks(ac, 3);
  if (!pk.length) return null;
  const top = Math.max(...pk.map((l) => ac[l]));
  // P = dominant period (first strong peak): either the 5 mm (major) or the 1 mm (minor) pitch
  const P = pk.find((l) => ac[l] > 0.5 * top);
  if (P === undefined) return null;
  const near = (c: number) => pk.filter((l) => Math.abs(l - c) <= Math.max(1, 0.1 * c));
  const val = (c: number) => { const s = near(c); return s.length ? Math.max(...s.map((l) => ac[l])) : -1; };
  let p: number, major: number, method: string;
  const q = P / 5;
  // sub-harmonic structure at P/5, 2P/5, 3P/5 → P is the major pitch, minor lines resolved
  const subOk = q >= 2.5 && [1, 2, 3, 4].every((k) => val(k * q) > 0.02);
  // P is minor if the autocorrelation is enhanced every 5th multiple (major lines)
  const enh5 = val(5 * P) > Math.max(val(4 * P), val(6 * P)) + 0.02;
  if (subOk) { major = refine(ac, P); p = major / 5; method = 'minor+major'; }
  else if (enh5) { p = refine(ac, P); major = 5 * p; method = 'minor+major'; }
  else if (P >= 20) { major = refine(ac, P); p = major / 5; method = 'major-only'; }
  else { p = refine(ac, P); major = 5 * p; method = 'minor-only'; }
  const conf = Math.max(0, Math.min(1, ac[P] * (subOk || enh5 ? 1 : 0.6)));
  return { p, conf, major, method };
}

export function estimatePitch(grid: Gray): PitchEstimate | null {
  const { width: w, height: h, data } = grid;
  const px = new Float64Array(w), py = new Float64Array(h);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) { const v = data[y * w + x]; px[x] += v; py[y] += v; }
  const ex = axisPitch(px), ey = axisPitch(py);
  if (!ex && !ey) return null;
  if (ex && ey && Math.abs(ex.p - ey.p) / Math.max(ex.p, ey.p) < 0.1) {
    const p = (ex.p * ex.conf + ey.p * ey.conf) / (ex.conf + ey.conf || 1);
    return { pxPerMm: p, confidence: Math.min(1, (ex.conf + ey.conf) / 2 + 0.15), axis: 'xy', majorPx: 5 * p, method: ex.method };
  }
  const e = !ey || (ex && ex.conf >= ey.conf) ? ex! : ey;
  return { pxPerMm: e.p, confidence: e.conf * 0.8, axis: e === ex ? 'x' : 'y', majorPx: e.major, method: e.method };
}

/** Manual 2-tap fallback: two points `mm` millimetres apart (default 5 mm = one large square). */
export const pitchFromTaps = (a: { x: number; y: number }, b: { x: number; y: number }, mm = 5) => Math.hypot(a.x - b.x, a.y - b.y) / mm;
