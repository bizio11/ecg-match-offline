// Pure-TypeScript image primitives (deterministic; used directly and as OpenCV fallback).
export interface RGBA { width: number; height: number; data: Uint8ClampedArray }
export interface Gray { width: number; height: number; data: Float32Array }
export type Pt = { x: number; y: number };
export type Quad = [Pt, Pt, Pt, Pt]; // tl, tr, br, bl

export const newGray = (w: number, h: number): Gray => ({ width: w, height: h, data: new Float32Array(w * h) });

// ------------------------------------------------------------- homography
function solve(A: number[][], b: number[]): number[] {
  const n = b.length; const M = A.map((r, i) => [...r, b[i]]);
  for (let c = 0; c < n; c++) {
    let p = c; for (let r = c + 1; r < n; r++) if (Math.abs(M[r][c]) > Math.abs(M[p][c])) p = r;
    [M[c], M[p]] = [M[p], M[c]];
    const d = M[c][c]; if (Math.abs(d) < 1e-12) throw new Error('singular homography');
    for (let k = c; k <= n; k++) M[c][k] /= d;
    for (let r = 0; r < n; r++) if (r !== c) { const f = M[r][c]; for (let k = c; k <= n; k++) M[r][k] -= f * M[c][k]; }
  }
  return M.map((r) => r[n]);
}

/** H (3×3, row-major, h33=1) mapping src points to dst points. */
export function homography(src: Pt[], dst: Pt[]): number[] {
  const A: number[][] = [], b: number[] = [];
  for (let i = 0; i < 4; i++) {
    const { x, y } = src[i], { x: u, y: v } = dst[i];
    A.push([x, y, 1, 0, 0, 0, -u * x, -u * y]); b.push(u);
    A.push([0, 0, 0, x, y, 1, -v * x, -v * y]); b.push(v);
  }
  return [...solve(A, b), 1];
}

export function rectSize(q: Quad, maxSide = 2800): { w: number; h: number } {
  const d = (a: Pt, b: Pt) => Math.hypot(a.x - b.x, a.y - b.y);
  let w = Math.max(d(q[0], q[1]), d(q[3], q[2]));
  let h = Math.max(d(q[0], q[3]), d(q[1], q[2]));
  const s = Math.min(1, maxSide / Math.max(w, h));
  return { w: Math.max(8, Math.round(w * s)), h: Math.max(8, Math.round(h * s)) };
}

/** Perspective correction: maps quad `q` of `img` onto a w×h rectangle (bilinear). */
export function warpPerspective(img: RGBA, q: Quad, w: number, h: number): RGBA {
  const H = homography([{ x: 0, y: 0 }, { x: w - 1, y: 0 }, { x: w - 1, y: h - 1 }, { x: 0, y: h - 1 }], q);
  const out = new Uint8ClampedArray(w * h * 4);
  const { width: W, height: Hh, data } = img;
  for (let v = 0; v < h; v++) for (let u = 0; u < w; u++) {
    const z = H[6] * u + H[7] * v + H[8];
    const x = (H[0] * u + H[1] * v + H[2]) / z, y = (H[3] * u + H[4] * v + H[5]) / z;
    const x0 = Math.floor(x), y0 = Math.floor(y), fx = x - x0, fy = y - y0;
    const o = (v * w + u) * 4;
    if (x0 < 0 || y0 < 0 || x0 >= W - 1 || y0 >= Hh - 1) { out[o] = out[o + 1] = out[o + 2] = 255; out[o + 3] = 255; continue; }
    const i00 = (y0 * W + x0) * 4, i10 = i00 + 4, i01 = i00 + W * 4, i11 = i01 + 4;
    for (let c = 0; c < 3; c++)
      out[o + c] = (data[i00 + c] * (1 - fx) + data[i10 + c] * fx) * (1 - fy) + (data[i01 + c] * (1 - fx) + data[i11 + c] * fx) * fy;
    out[o + 3] = 255;
  }
  return { width: w, height: h, data: out };
}

// ------------------------------------------------------------- morphology
/** Sliding max/min over 1-D strided data (monotonic deque, O(n)), 'nearest' borders. */
function slide(src: Float32Array, dst: Float32Array, off: number, stride: number, n: number, k: number, isMax: boolean) {
  const h = k >> 1; const dq = new Int32Array(n + k); let head = 0, tail = 0;
  const val = (i: number) => src[off + Math.min(n - 1, Math.max(0, i)) * stride];
  const better = (a: number, b: number) => (isMax ? a >= b : a <= b);
  // indices are virtual positions from -h to n-1+h
  let next = -h;
  for (let i = 0; i < n; i++) {
    while (next <= i + h) {
      const v = val(next);
      while (tail > head && better(v, val(dq[tail - 1]))) tail--;
      dq[tail++] = next; next++;
    }
    while (dq[head] < i - h) head++;
    dst[off + i * stride] = val(dq[head]);
  }
}
function morph2d(g: Gray, kx: number, ky: number, isMax: boolean): Gray {
  const { width: w, height: h } = g; const tmp = new Float32Array(w * h), out = new Float32Array(w * h);
  for (let y = 0; y < h; y++) slide(g.data, tmp, y * w, 1, w, kx, isMax);
  for (let x = 0; x < w; x++) slide(tmp, out, x, w, h, ky, isMax);
  return { width: w, height: h, data: out };
}
export const dilate = (g: Gray, k: number) => morph2d(g, k, k, true);
export const erode = (g: Gray, k: number) => morph2d(g, k, k, false);
/** Grayscale closing (removes dark structures smaller than k). */
export const closing = (g: Gray, k: number) => erode(dilate(g, k), k);

export function boxBlur(g: Gray, r: number): Gray {
  const { width: w, height: h } = g; const tmp = new Float32Array(w * h), out = new Float32Array(w * h);
  const pass = (src: Float32Array, dst: Float32Array, n: number, stride: number, count: number, step: number) => {
    for (let c = 0; c < count; c++) {
      const off = c * step; let s = 0;
      const v = (i: number) => src[off + Math.min(n - 1, Math.max(0, i)) * stride];
      for (let i = -r; i <= r; i++) s += v(i);
      for (let i = 0; i < n; i++) { dst[off + i * stride] = s / (2 * r + 1); s += v(i + r + 1) - v(i - r); }
    }
  };
  pass(g.data, tmp, w, 1, h, w); pass(tmp, out, h, w, w, 1);
  return { width: w, height: h, data: out };
}

export function resizeGray(g: Gray, w: number, h: number): Gray {
  const out = newGray(w, h); const sx = g.width / w, sy = g.height / h;
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const fx = Math.min(g.width - 1.001, Math.max(0, (x + 0.5) * sx - 0.5)), fy = Math.min(g.height - 1.001, Math.max(0, (y + 0.5) * sy - 0.5));
    const x0 = Math.floor(fx), y0 = Math.floor(fy), ax = fx - x0, ay = fy - y0, i = y0 * g.width + x0;
    out.data[y * w + x] = (g.data[i] * (1 - ax) + g.data[i + 1] * ax) * (1 - ay) + (g.data[i + g.width] * (1 - ax) + g.data[i + g.width + 1] * ax) * ay;
  }
  return out;
}
/** Area-average downscale by integer factor. */
export function downscale(g: Gray, f: number): Gray {
  if (f <= 1) return g;
  const w = Math.max(1, Math.floor(g.width / f)), h = Math.max(1, Math.floor(g.height / f)); const out = newGray(w, h);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    let s = 0; for (let j = 0; j < f; j++) for (let i = 0; i < f; i++) s += g.data[(y * f + j) * g.width + x * f + i];
    out.data[y * w + x] = s / (f * f);
  }
  return out;
}

export function channel(img: RGBA, c: number): Gray {
  const g = newGray(img.width, img.height); for (let i = 0; i < g.data.length; i++) g.data[i] = img.data[i * 4 + c]; return g;
}
export function luminance(img: RGBA): Gray {
  const g = newGray(img.width, img.height);
  for (let i = 0; i < g.data.length; i++) g.data[i] = 0.299 * img.data[i * 4] + 0.587 * img.data[i * 4 + 1] + 0.114 * img.data[i * 4 + 2];
  return g;
}

/** Otsu threshold on values in [0,1]. */
export function otsu(v: Float32Array, bins = 256): number {
  const hist = new Float64Array(bins);
  for (const x of v) hist[Math.min(bins - 1, Math.max(0, Math.floor(x * bins)))]++;
  const total = v.length; let sum = 0; for (let i = 0; i < bins; i++) sum += i * hist[i];
  let sumB = 0, wB = 0, best = 0, th = 0;
  for (let i = 0; i < bins; i++) {
    wB += hist[i]; if (!wB) continue; const wF = total - wB; if (!wF) break;
    sumB += i * hist[i]; const mB = sumB / wB, mF = (sum - sumB) / wF; const between = wB * wF * (mB - mF) ** 2;
    if (between > best) { best = between; th = i; }
  }
  return (th + 0.5) / bins;
}
