// Dynamic Time Warping with Sakoe-Chiba band + helpers for morphological similarity.
import { pearson, znorm } from '../dsp/filters';

export interface DtwResult { cost: number; pathLen: number; norm: number; }

/** DTW (|a-b| local cost) restricted to |i - j·n/m| <= band. Deterministic, O(n·band). */
export function dtw(a: ArrayLike<number>, b: ArrayLike<number>, band: number): DtwResult {
  const n = a.length, m = b.length;
  if (!n || !m) return { cost: Infinity, pathLen: 0, norm: Infinity };
  const w = Math.max(band, Math.abs(n - m));
  const INF = Infinity;
  let prev = new Float64Array(m + 1).fill(INF), cur = new Float64Array(m + 1).fill(INF);
  let prevL = new Int32Array(m + 1), curL = new Int32Array(m + 1);
  prev[0] = 0;
  for (let i = 1; i <= n; i++) {
    cur.fill(INF);
    const center = Math.round((i * m) / n);
    const j0 = Math.max(1, center - w), j1 = Math.min(m, center + w);
    for (let j = j0; j <= j1; j++) {
      const c = Math.abs(a[i - 1] - b[j - 1]);
      // ties broken deterministically: diagonal, then up, then left
      let best = prev[j - 1], L = prevL[j - 1];
      if (prev[j] < best) { best = prev[j]; L = prevL[j]; }
      if (cur[j - 1] < best) { best = cur[j - 1]; L = curL[j - 1]; }
      cur[j] = c + best; curL[j] = L + 1;
    }
    [prev, cur] = [cur, prev];
    [prevL, curL] = [curL, prevL];
  }
  const cost = prev[m], pathLen = prevL[m];
  return { cost, pathLen, norm: pathLen ? cost / pathLen : Infinity };
}

/** Similarity in [0,1] from a normalised DTW distance on z-scored beats. */
export const dtwSimilarity = (d: number) => 1 / (1 + (d / 0.35) ** 2);

/** Best lag (±maxLag) maximising Pearson r; returns aligned copy of `a` (edge-padded). */
export function alignByXcorr(a: ArrayLike<number>, b: ArrayLike<number>, maxLag: number): { lag: number; r: number; aligned: Float64Array } {
  const n = a.length; let best = 0, br = -2;
  const shifted = (lag: number) => Float64Array.from({ length: n }, (_, i) => a[Math.min(n - 1, Math.max(0, i + lag))]);
  for (let lag = -maxLag; lag <= maxLag; lag++) {
    const r = pearson(shifted(lag), b);
    if (r > br + 1e-12) { br = r; best = lag; }
  }
  return { lag: best, r: br, aligned: shifted(best) };
}

export interface MorphScore { dtw: number; dtwSim: number; r: number; env: number; score: number; lag: number }

/** Compare a patient beat (mV, template window) with a class template (µV arrays). */
export function morphCompare(patient: ArrayLike<number>, medUv: number[], p25Uv: number[], p75Uv: number[]): MorphScore {
  const med = medUv.map((v) => v / 1000);
  const { lag, r, aligned } = alignByXcorr(patient, med, 10);
  const d = dtw(znorm(aligned), znorm(med), Math.round(0.1 * med.length));
  const dtwSim = dtwSimilarity(d.norm);
  let inside = 0;
  for (let i = 0; i < med.length; i++) {
    const lo = p25Uv[i] / 1000 - 0.05, hi = p75Uv[i] / 1000 + 0.05;
    if (aligned[i] >= lo && aligned[i] <= hi) inside++;
  }
  const env = inside / med.length;
  const score = 0.5 * dtwSim + 0.3 * Math.max(0, r) + 0.2 * env;
  return { dtw: d.norm, dtwSim, r, env, score, lag };
}
