// Canvas helpers.
import type { RGBA } from '../lib/image/core';

export const MAX_DIM = 4096; // iOS canvas safety (16.7 Mpx limit)

export function toCanvas(img: RGBA): HTMLCanvasElement {
  const c = document.createElement('canvas'); c.width = img.width; c.height = img.height;
  c.getContext('2d')!.putImageData(new ImageData(new Uint8ClampedArray(img.data), img.width, img.height), 0, 0);
  return c;
}

/** Decode a File/Blob (EXIF orientation applied) to RGBA, downscaled to MAX_DIM. */
export async function fileToRGBA(file: Blob, maxDim = MAX_DIM): Promise<RGBA> {
  let bmp: ImageBitmap | HTMLImageElement;
  try { bmp = await createImageBitmap(file, { imageOrientation: 'from-image' } as ImageBitmapOptions); }
  catch {
    bmp = await new Promise<HTMLImageElement>((res, rej) => { const i = new Image(); i.onload = () => res(i); i.onerror = rej; i.src = URL.createObjectURL(file); });
  }
  const w0 = bmp.width, h0 = bmp.height; const s = Math.min(1, maxDim / Math.max(w0, h0));
  return drawableToRGBA(bmp, Math.round(w0 * s), Math.round(h0 * s));
}

export function drawableToRGBA(d: CanvasImageSource, w: number, h: number): RGBA {
  const c = document.createElement('canvas'); c.width = w; c.height = h;
  const ctx = c.getContext('2d', { willReadFrequently: true })!; ctx.drawImage(d, 0, 0, w, h);
  const id = ctx.getImageData(0, 0, w, h);
  return { width: w, height: h, data: id.data };
}

/** Fit a w×h image into a box, returning scale and offsets. */
export function fit(w: number, h: number, bw: number, bh: number) {
  const s = Math.min(bw / w, bh / h); return { s, ox: (bw - w * s) / 2, oy: (bh - h * s) / 2 };
}

export function setupHiDpi(c: HTMLCanvasElement, w: number, h: number) {
  const dpr = Math.min(3, window.devicePixelRatio || 1);
  c.width = Math.round(w * dpr); c.height = Math.round(h * dpr); c.style.width = `${w}px`; c.style.height = `${h}px`;
  const ctx = c.getContext('2d')!; ctx.setTransform(dpr, 0, 0, dpr, 0, 0); return ctx;
}
