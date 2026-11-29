// Illumination normalisation (morphological closing + division) and grid removal in CIELAB.
import { boxBlur, channel, closing, downscale, newGray, otsu, resizeGray, type Gray, type RGBA } from './core';

export type CloseFn = (g: Gray, k: number) => Gray;

/** Removes shadows / reflections / paper folds: each RGB channel is divided by its
 *  background estimated with a morphological closing (dark thin strokes are filled). */
export function normalizeIllumination(img: RGBA, closeFn: CloseFn = closing): RGBA {
  const { width: w, height: h } = img;
  const f = Math.max(1, Math.floor(Math.min(w, h) / 300));
  const out = new Uint8ClampedArray(img.data.length);
  for (let c = 0; c < 3; c++) {
    const ch = channel(img, c);
    const small = downscale(ch, f);
    const k = Math.max(9, (Math.round(Math.min(small.width, small.height) / 14) | 1));
    let bg = closeFn(small, k);
    bg = boxBlur(bg, Math.max(2, k >> 1));
    const full = resizeGray(bg, w, h);
    for (let i = 0; i < w * h; i++) out[i * 4 + c] = Math.min(255, (255 * ch.data[i]) / Math.max(1, full.data[i]));
  }
  for (let i = 0; i < w * h; i++) out[i * 4 + 3] = 255;
  return { width: w, height: h, data: out };
}

// sRGB -> CIELAB (D65)
const lin = (u: number) => { u /= 255; return u <= 0.04045 ? u / 12.92 : ((u + 0.055) / 1.055) ** 2.4; };
const LUT = Float32Array.from({ length: 256 }, (_, i) => lin(i));
const fLab = (t: number) => (t > 0.008856 ? Math.cbrt(t) : 7.787 * t + 16 / 116);
export function rgbToLab(r: number, g: number, b: number): [number, number, number] {
  const R = LUT[r], G = LUT[g], B = LUT[b];
  const X = (0.4124 * R + 0.3576 * G + 0.1805 * B) / 0.95047, Y = 0.2126 * R + 0.7152 * G + 0.0722 * B, Z = (0.0193 * R + 0.1192 * G + 0.9505 * B) / 1.08883;
  const fx = fLab(X), fy = fLab(Y), fz = fLab(Z);
  return [116 * fy - 16, 500 * (fx - fy), 200 * (fy - fz)];
}

export interface CleanParams {
  /** ink threshold on the ink-probability map (0..1); null = automatic (Otsu, floored) */
  threshold: number | null;
  adaptive: boolean;
  /** chroma (CIELAB C*) above which a pixel is considered grid colour (red/pink/orange/blue/green) */
  chromaLo: number; chromaHi: number;
}
export const DEFAULT_CLEAN: CleanParams = { threshold: null, adaptive: false, chromaLo: 14, chromaHi: 32 };

export interface CleanResult {
  ink: Gray; // ink probability 0..1
  mask: Uint8Array; // 1 = trace ink
  grid: Gray; // grid evidence 0..1 (for calibration)
  threshold: number;
  colouredGrid: boolean;
}

/** Ink probability = darkness × (1 − chroma penalty): dark, achromatic pixels are trace ink;
 *  saturated pixels (any hue) are grid. Works for red/pink/orange/blue/green grids. */
export function removeGrid(img: RGBA, p: CleanParams = DEFAULT_CLEAN): CleanResult {
  const { width: w, height: h, data } = img; const n = w * h;
  const ink = newGray(w, h), grid = newGray(w, h);
  let coloured = 0;
  for (let i = 0; i < n; i++) {
    const [L, a, b] = rgbToLab(data[i * 4], data[i * 4 + 1], data[i * 4 + 2]);
    const C = Math.hypot(a, b);
    const dark = Math.min(1, Math.max(0, (92 - L) / 72));
    const pen = C <= p.chromaLo ? 1 : C >= p.chromaHi ? 0 : 1 - (C - p.chromaLo) / (p.chromaHi - p.chromaLo);
    // very dark pixels are ink even on top of a grid line (anti-aliased crossing)
    ink.data[i] = L < 25 ? dark : dark * pen;
    if (C > p.chromaLo && L > 30) { grid.data[i] = Math.min(1, (C - p.chromaLo) / 30); coloured++; }
  }
  const colouredGrid = coloured > 0.01 * n;
  if (!colouredGrid) {
    // grey/black-and-white grid: grid = light-grey lines (moderate darkness that is not ink)
    for (let i = 0; i < n; i++) { const v = ink.data[i]; grid.data[i] = v > 0.06 && v < 0.45 ? v : 0; }
  }
  let thr = p.threshold ?? Math.max(0.42, Math.min(0.75, otsu(ink.data)));
  const mask = new Uint8Array(n);
  if (p.adaptive) {
    const local = boxBlur(ink, Math.max(7, Math.round(Math.min(w, h) / 40)));
    const off = (p.threshold ?? 0.5) * 0.4;
    for (let i = 0; i < n; i++) mask[i] = ink.data[i] > local.data[i] + off && ink.data[i] > 0.18 ? 1 : 0;
    thr = p.threshold ?? 0.5;
  } else for (let i = 0; i < n; i++) mask[i] = ink.data[i] >= thr ? 1 : 0;
  return { ink, mask, grid, threshold: thr, colouredGrid };
}

/** Preview: white paper, black ink, grid shown faintly in pink. */
export function renderPreview(r: CleanResult, showGrid = true): RGBA {
  const { width: w, height: h } = r.ink; const out = new Uint8ClampedArray(w * h * 4);
  for (let i = 0; i < w * h; i++) {
    let R = 255, G = 255, B = 255;
    if (showGrid && r.grid.data[i] > 0.1) { G = 200; B = 210; }
    if (r.mask[i]) { R = G = B = 0; }
    out[i * 4] = R; out[i * 4 + 1] = G; out[i * 4 + 2] = B; out[i * 4 + 3] = 255;
  }
  return { width: w, height: h, data: out };
}
