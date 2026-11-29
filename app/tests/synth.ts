// TEST-ONLY synthetic signals with known ground truth (never used as database content).
export const FS = 250;
const g = (t: number, mu: number, s: number, a: number) => a * Math.exp(-0.5 * ((t - mu) / s) ** 2);

export interface BeatOpts { st?: number; qrsWidth?: number; tAmp?: number; pAmp?: number; pr?: number }
export function beat(t: number, o: BeatOpts = {}) {
  const w = (o.qrsWidth ?? 90) / 90;
  const pr = (o.pr ?? 160) / 1000;
  let y = g(t, -pr + 0.02, 0.022, o.pAmp ?? 0.15) + g(t, -0.028 * w, 0.008 * w, -0.1) + g(t, 0, 0.01 * w, 1.2) + g(t, 0.03 * w, 0.009 * w, -0.25);
  y += g(t, 0.3, 0.05, o.tAmp ?? 0.3);
  const st = o.st ?? 0;
  if (st) y += (st / (1 + Math.exp(-(t - 0.045 * w) / 0.004))) * (1 / (1 + Math.exp((t - 0.3) / 0.03)));
  return y;
}

/** deterministic PRNG (mulberry32) */
export function rng(seed: number) {
  return () => { seed |= 0; seed = (seed + 0x6d2b79f5) | 0; let t = Math.imul(seed ^ (seed >>> 15), 1 | seed); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
}
export function gauss(r: () => number) { const u = Math.max(1e-12, r()), v = r(); return Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * v); }

export function synthEcg(opts: { hr?: number; dur?: number; noise?: number; wander?: number; seed?: number; rrJitter?: number } & BeatOpts = {}) {
  const hr = opts.hr ?? 72, dur = opts.dur ?? 10; const n = Math.round(dur * FS); const r = rng(opts.seed ?? 1);
  const x = new Float64Array(n); const truth: number[] = [];
  let tR = 0.6;
  while (tR < dur - 0.6) { truth.push(Math.round(tR * FS)); tR += (60 / hr) * (1 + (opts.rrJitter ?? 0) * (r() - 0.5)); }
  for (let i = 0; i < n; i++) {
    const t = i / FS; let v = 0;
    for (const k of truth) { const dt = t - k / FS; if (dt > -0.4 && dt < 0.7) v += beat(dt, opts); }
    x[i] = v + (opts.wander ?? 0.3) * Math.sin(2 * Math.PI * 0.2 * t) + (opts.noise ?? 0.02) * gauss(r);
  }
  return { x, truth };
}
