// 1-D trace extraction from the ink mask with column-wise dynamic programming (Viterbi).
// States are the vertical ink runs of each column; transitions penalise vertical gaps,
// so the path follows the continuous trace and skips printed text / artefacts.
import { FS, median, resampleLinear } from '../dsp/filters';

interface Run { top: number; bot: number; ink: number }

export interface TraceParams { pxPerMm: number; speed: number; gain: number; rowMin?: number; rowMax?: number; lambda?: number; mu?: number }

export interface TraceResult {
  x0: number; x1: number;
  y: Float64Array; // chosen y (px, sub-pixel) per column x0..x1
  interpolated: Uint8Array;
  signal: Float64Array; // mV at 250 Hz
  fsPx: number; // native samples/s (pxPerMm*speed)
  coverage: number; // fraction of columns with real ink
}

function columnRuns(mask: Uint8Array, ink: Float32Array | null, w: number, x: number, r0: number, r1: number): Run[] {
  const runs: Run[] = []; let y = r0;
  while (y <= r1) {
    if (mask[y * w + x]) {
      const top = y; let s = 0;
      while (y <= r1 && mask[y * w + x]) { s += ink ? ink[y * w + x] : 1; y++; }
      runs.push({ top, bot: y - 1, ink: s / (y - top) });
    } else y++;
  }
  if (runs.length > 14) runs.sort((a, b) => b.bot - b.top - (a.bot - a.top)).splice(14);
  return runs.sort((a, b) => a.top - b.top);
}

export function extractTrace(mask: Uint8Array, ink: Float32Array | null, w: number, h: number, p: TraceParams): TraceResult | null {
  const r0 = Math.max(0, p.rowMin ?? 0), r1 = Math.min(h - 1, p.rowMax ?? h - 1);
  const lambda = p.lambda ?? 1.2; // cost per mm of vertical gap
  const mu = p.mu ?? 0.6; // pull towards the trace baseline row
  const cols: Run[][] = [];
  for (let x = 0; x < w; x++) cols.push(columnRuns(mask, ink, w, x, r0, r1));
  // reference row = row with most ink (iso-electric line of the main trace)
  const rowInk = new Float64Array(h);
  for (let x = 0; x < w; x++) for (const r of cols[x]) if (r.bot - r.top < 4 * p.pxPerMm) for (let y = r.top; y <= r.bot; y++) rowInk[y]++;
  const sm = new Float64Array(h); const rad = Math.max(1, Math.round(p.pxPerMm));
  for (let y = 0; y < h; y++) { let s = 0; for (let k = -rad; k <= rad; k++) s += rowInk[Math.min(h - 1, Math.max(0, y + k))]; sm[y] = s; }
  let yRef = r0; for (let y = r0; y <= r1; y++) if (sm[y] > sm[yRef]) yRef = y;
  const span = Math.max(1, r1 - r0);

  let x0 = 0; while (x0 < w && !cols[x0].length) x0++;
  let x1 = w - 1; while (x1 > x0 && !cols[x1].length) x1--;
  if (x1 - x0 < 10) return null;

  const states: Run[][] = []; const interp = new Uint8Array(x1 - x0 + 1);
  for (let x = x0; x <= x1; x++) {
    if (cols[x].length) states.push(cols[x]); else { states.push(states[states.length - 1]); interp[x - x0] = 1; }
  }
  const emis = (r: Run) => (1 - r.ink) + mu * Math.abs((r.top + r.bot) / 2 - yRef) / span * (r.bot - r.top < 3 * p.pxPerMm ? 1 : 0.3);
  const gap = (a: Run, b: Run) => Math.max(0, b.top - a.bot, a.top - b.bot);
  let cost = states[0].map(emis);
  const back: Int32Array[] = [new Int32Array(states[0].length).fill(-1)];
  for (let t = 1; t < states.length; t++) {
    const S = states[t], P = states[t - 1]; const c = new Array<number>(S.length); const bk = new Int32Array(S.length);
    const skip = interp[t] ? 0.35 : 0;
    for (let i = 0; i < S.length; i++) {
      let best = Infinity, bj = 0;
      for (let j = 0; j < P.length; j++) {
        const v = cost[j] + (lambda * gap(P[j], S[i])) / p.pxPerMm;
        if (v < best) { best = v; bj = j; }
      }
      c[i] = best + (interp[t] ? skip : emis(S[i])); bk[i] = bj;
    }
    cost = c; back.push(bk);
  }
  let k = 0; for (let i = 1; i < cost.length; i++) if (cost[i] < cost[k]) k = i;
  const chosen: Run[] = new Array(states.length);
  for (let t = states.length - 1; t >= 0; t--) { chosen[t] = states[t][k]; k = back[t][k]; }

  // per-column value: keep extremes of long vertical strokes (preserves R/S peak amplitude)
  const n = chosen.length; const y = new Float64Array(n);
  const centre = (r: Run) => (r.top + r.bot) / 2;
  for (let t = 0; t < n; t++) {
    const r = chosen[t];
    if (r.bot - r.top <= 3) { y[t] = centre(r); continue; }
    const prev = centre(chosen[Math.max(0, t - 1)]), next = centre(chosen[Math.min(n - 1, t + 1)]);
    if (prev > r.top + 1 && next > r.top + 1 && (prev - r.top) + (next - r.top) > (r.bot - prev) + (r.bot - next)) y[t] = r.top + 0.5;
    else if (prev < r.bot - 1 && next < r.bot - 1 && (r.bot - prev) + (r.bot - next) > (prev - r.top) + (next - r.top)) y[t] = r.bot - 0.5;
    else y[t] = centre(r);
  }
  // linear interpolation over columns without ink
  for (let t = 0; t < n; t++) if (interp[t]) {
    let a = t - 1; let b = t; while (b < n && interp[b]) b++;
    const ya = a >= 0 ? y[a] : y[Math.min(n - 1, b)], yb = b < n ? y[b] : ya;
    for (let u = t; u < b; u++) y[u] = ya + ((yb - ya) * (u - a)) / (b - a);
    t = b - 1;
  }
  const yBase = median(y);
  const mv = y.map((v) => (yBase - v) / (p.pxPerMm * p.gain));
  const fsPx = p.pxPerMm * p.speed;
  const signal = resampleLinear(mv, fsPx, FS);
  let real = 0; for (const v of interp) if (!v) real++;
  return { x0, x1, y, interpolated: interp, signal, fsPx, coverage: real / n };
}
