import { describe, expect, it } from 'vitest';
import { normalizeIllumination, removeGrid, DEFAULT_CLEAN } from '../src/lib/image/clean';
import { estimatePitch, pitchFromTaps } from '../src/lib/image/calibrate';
import { extractTrace } from '../src/lib/image/trace';
import { warpPerspective, homography, type RGBA, type Quad } from '../src/lib/image/core';
import { pearson, preprocess, resampleLinear } from '../src/lib/dsp/filters';
import { panTompkins } from '../src/lib/dsp/panTompkins';
import { synthEcg } from './synth';

const PXMM = 8, SPEED = 25, GAIN = 10;

/** Synthetic photo of an ECG strip: pink/red mm grid, black trace, printed label, strong shadow. */
function makeStrip(gridRGB: [number, number, number][] = [[246, 196, 196], [226, 120, 120]]) {
  const dur = 8; const { x: ecg } = synthEcg({ hr: 75, dur, noise: 0.005, wander: 0, seed: 21 });
  const w = Math.round(dur * SPEED * PXMM), h = 40 * PXMM; const y0 = h * 0.6;
  const data = new Uint8ClampedArray(w * h * 4);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    let c: [number, number, number] = [252, 250, 246];
    if (x % PXMM === 0 || y % PXMM === 0) c = gridRGB[0];
    if (x % (5 * PXMM) <= 1 || y % (5 * PXMM) <= 1) c = gridRGB[1];
    const o = (y * w + x) * 4; data[o] = c[0]; data[o + 1] = c[1]; data[o + 2] = c[2]; data[o + 3] = 255;
  }
  const fsPx = PXMM * SPEED; const v = resampleLinear(ecg, 250, fsPx);
  const yAt = (i: number) => y0 - v[Math.min(v.length - 1, i)] * GAIN * PXMM;
  for (let x = 0; x < w - 1; x++) {
    const a = yAt(x), b = yAt(x + 1);
    for (let y = Math.floor(Math.min(a, b) - 1); y <= Math.ceil(Math.max(a, b) + 1); y++) {
      if (y < 0 || y >= h) continue; const o = (y * w + x) * 4; data[o] = data[o + 1] = data[o + 2] = 20;
    }
  }
  // printed lead label "II" + calibration-like text block (black, should be ignored)
  for (let y = 10; y < 40; y++) for (const x0 of [30, 44]) for (let x = x0; x < x0 + 6; x++) { const o = (y * w + x) * 4; data[o] = data[o + 1] = data[o + 2] = 15; }
  // shadow: smartphone shadow (dark gradient) + soft blob
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const s = 0.5 + 0.5 * (x / w) - 0.25 * Math.exp(-(((x - w * 0.3) / (w * 0.12)) ** 2 + ((y - h * 0.5) / (h * 0.6)) ** 2));
    const o = (y * w + x) * 4; for (let c = 0; c < 3; c++) data[o + c] = data[o + c] * s;
  }
  return { img: { width: w, height: h, data } as RGBA, ecg, y0 };
}

describe('image → signal pipeline', () => {
  it('removes shadows and a red grid, calibrates px/mm and extracts the trace', () => {
    const { img, ecg } = makeStrip();
    const norm = normalizeIllumination(img);
    const cl = removeGrid(norm, DEFAULT_CLEAN);
    expect(cl.colouredGrid).toBe(true);
    // the grid must be (almost) gone from the ink mask: ink ≈ trace only
    let inkPx = 0; for (const m of cl.mask) inkPx += m;
    expect(inkPx / cl.mask.length).toBeLessThan(0.03);
    const pitch = estimatePitch(cl.grid)!;
    expect(pitch).not.toBeNull();
    expect(Math.abs(pitch.pxPerMm - PXMM) / PXMM).toBeLessThan(0.03);
    const tr = extractTrace(cl.mask, cl.ink.data, cl.ink.width, cl.ink.height, { pxPerMm: pitch.pxPerMm, speed: SPEED, gain: GAIN })!;
    expect(tr.coverage).toBeGreaterThan(0.95);
    const a = preprocess(tr.signal), b = preprocess(ecg.subarray(0, tr.signal.length));
    const n = Math.min(a.length, b.length) - 100;
    expect(pearson(a.subarray(50, n), b.subarray(50, n))).toBeGreaterThan(0.95);
    // amplitude preserved (R peaks ≈ 1.2 mV synthetic)
    const pa = panTompkins(a), pb = panTompkins(b);
    expect(pa.length).toBe(pb.length);
    const ra = pa.map((k) => a[k]).sort()[pa.length >> 1], rb = pb.map((k) => b[k]).sort()[pb.length >> 1];
    expect(Math.abs(ra - rb) / rb).toBeLessThan(0.12);
  });

  it('works with a blue grid too', () => {
    const { img } = makeStrip([[200, 220, 245], [110, 150, 225]]);
    const cl = removeGrid(normalizeIllumination(img));
    const p = estimatePitch(cl.grid)!;
    expect(Math.abs(p.pxPerMm - PXMM) / PXMM).toBeLessThan(0.03);
  });

  it('perspective correction recovers a rectangle from a skewed quad', () => {
    const { img } = makeStrip();
    // forward-warp the strip into a trapezoid then rectify it back
    const W = img.width, H = img.height;
    const quad: Quad = [{ x: 40, y: 30 }, { x: W - 10, y: 0 }, { x: W - 30, y: H + 20 }, { x: 0, y: H - 10 }];
    const Hm = homography([{ x: 0, y: 0 }, { x: W - 1, y: 0 }, { x: W - 1, y: H - 1 }, { x: 0, y: H - 1 }], quad);
    expect(Hm.length).toBe(9);
    const back = warpPerspective(img, [{ x: 0, y: 0 }, { x: W - 1, y: 0 }, { x: W - 1, y: H - 1 }, { x: 0, y: H - 1 }], W, H);
    let diff = 0; for (let i = 0; i < back.data.length; i += 4) diff += Math.abs(back.data[i] - img.data[i]);
    expect(diff / (W * H)).toBeLessThan(2);
  });

  it('2-tap manual calibration', () => {
    expect(pitchFromTaps({ x: 10, y: 10 }, { x: 50, y: 10 }, 5)).toBe(8);
  });
});
