// Representative median beat — port of dsp.py::median_beat.
import { PRE, PRE_EXT, POST_EXT, WIN, pearson } from './filters';

function medianColumns(S: Float64Array[], len: number): Float64Array {
  const out = new Float64Array(len); const col = new Float64Array(S.length);
  for (let j = 0; j < len; j++) {
    for (let i = 0; i < S.length; i++) col[i] = S[i][j];
    const s = Array.from(col).sort((a, b) => a - b);
    const m = s.length;
    out[j] = m % 2 ? s[(m - 1) / 2] : (s[m / 2 - 1] + s[m / 2]) / 2;
  }
  return out;
}

export interface MedianBeat { med: Float64Array; kept: number[]; corrs: number[]; all: number[]; }

export function medianBeat(x: ArrayLike<number>, peaks: number[], pre = PRE_EXT, post = POST_EXT, minCorr = 0.8, lag = 4): MedianBeat | null {
  const n = x.length;
  let pk = peaks.filter((k) => k - pre - lag >= 0 && k + post + lag < n);
  if (!pk.length) return null;
  const len = pre + post + 1;
  const cut = (k: number) => Float64Array.from({ length: len }, (_, i) => x[k - pre + i]);
  let S = pk.map(cut);
  let med = medianColumns(S, len);
  let corrs = S.map((s) => pearson(s, med));
  if (pk.length >= 3) {
    pk = pk.map((k) => {
      let best = k, bc = -2;
      for (let l = -lag; l <= lag; l++) {
        const c = pearson(cut(k + l), med);
        if (c > bc + 1e-12) { bc = c; best = k + l; }
      }
      return best;
    });
    S = pk.map(cut);
    med = medianColumns(S, len);
    corrs = S.map((s) => pearson(s, med));
    const keep = corrs.map((c) => c >= minCorr);
    if (keep.filter(Boolean).length >= 2) {
      const S2 = S.filter((_, i) => keep[i]);
      const all = pk;
      pk = pk.filter((_, i) => keep[i]);
      med = medianColumns(S2, len);
      return { med, kept: pk, corrs, all };
    }
  }
  return { med, kept: pk, corrs, all: pk };
}

/** Stored template window (189 samples, R at 63) from an extended median beat. */
export function templateWindow(ext: ArrayLike<number>, baseline: number): Float64Array {
  const a = PRE_EXT - PRE;
  return Float64Array.from({ length: WIN }, (_, i) => ext[a + i] - baseline);
}
