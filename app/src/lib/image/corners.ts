// Pure-TS fallback for automatic document corner detection (OpenCV path lives in the worker).
import { downscale, luminance, otsu, type Quad, type RGBA } from './core';

/** Largest bright connected region → extreme points (min x+y, max x−y, max x+y, min x−y). */
export function detectCornersTS(img: RGBA): Quad {
  const lum = luminance(img);
  const f = Math.max(1, Math.floor(Math.max(img.width, img.height) / 400));
  const s = downscale(lum, f); const { width: w, height: h } = s;
  const v = s.data.map((x) => x / 255);
  const thr = otsu(v);
  const bright = new Uint8Array(w * h); for (let i = 0; i < w * h; i++) bright[i] = v[i] > thr ? 1 : 0;
  // connected components (4-neighbourhood), keep the largest
  const lab = new Int32Array(w * h); let best = 0, bestSize = 0, cur = 0; const stack: number[] = [];
  for (let i = 0; i < w * h; i++) {
    if (!bright[i] || lab[i]) continue;
    cur++; let size = 0; stack.push(i); lab[i] = cur;
    while (stack.length) {
      const p = stack.pop()!; size++; const x = p % w, y = (p / w) | 0;
      for (const q of [x > 0 ? p - 1 : -1, x < w - 1 ? p + 1 : -1, y > 0 ? p - w : -1, y < h - 1 ? p + w : -1])
        if (q >= 0 && bright[q] && !lab[q]) { lab[q] = cur; stack.push(q); }
    }
    if (size > bestSize) { bestSize = size; best = cur; }
  }
  const inset = (): Quad => {
    const mx = img.width * 0.03, my = img.height * 0.03;
    return [{ x: mx, y: my }, { x: img.width - mx, y: my }, { x: img.width - mx, y: img.height - my }, { x: mx, y: img.height - my }];
  };
  if (bestSize < 0.2 * w * h) return inset();
  // region touching ≥3 image borders → the photo is all paper (no background visible)
  let bx0 = w, by0 = h, bx1 = 0, by1 = 0;
  for (let i = 0; i < w * h; i++) if (lab[i] === best) { const x = i % w, y = (i / w) | 0; bx0 = Math.min(bx0, x); bx1 = Math.max(bx1, x); by0 = Math.min(by0, y); by1 = Math.max(by1, y); }
  if ([bx0 <= 1, by0 <= 1, bx1 >= w - 2, by1 >= h - 2].filter(Boolean).length >= 3)
    return [{ x: 0, y: 0 }, { x: img.width - 1, y: 0 }, { x: img.width - 1, y: img.height - 1 }, { x: 0, y: img.height - 1 }];
  let tl = 0, tr = 0, br = 0, bl = 0, vtl = Infinity, vtr = -Infinity, vbr = -Infinity, vbl = Infinity;
  for (let i = 0; i < w * h; i++) {
    if (lab[i] !== best) continue; const x = i % w, y = (i / w) | 0;
    if (x + y < vtl) { vtl = x + y; tl = i; } if (x + y > vbr) { vbr = x + y; br = i; }
    if (x - y > vtr) { vtr = x - y; tr = i; } if (x - y < vbl) { vbl = x - y; bl = i; }
  }
  const pt = (i: number) => ({ x: ((i % w) + 0.5) * f, y: (((i / w) | 0) + 0.5) * f });
  return [pt(tl), pt(tr), pt(br), pt(bl)];
}
