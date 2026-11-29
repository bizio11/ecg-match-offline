/// <reference lib="webworker" />
// Image pipeline worker: perspective, illumination, grid removal, calibration, Viterbi extraction.
// OpenCV.js (local, precached) accelerates corners / warp / closing; pure-TS fallbacks otherwise.
import { closing, rectSize, warpPerspective, type Gray, type Quad, type RGBA } from '../lib/image/core';
import { detectCornersTS } from '../lib/image/corners';
import { normalizeIllumination, removeGrid, renderPreview, type CleanParams, type CleanResult } from '../lib/image/clean';
import { estimatePitch } from '../lib/image/calibrate';
import { extractTrace, type TraceParams } from '../lib/image/trace';

declare const self: DedicatedWorkerGlobalScope & { cv?: any };
let base = '';
let cv: any = null;
let cvState: 'idle' | 'loading' | 'ready' | 'failed' = 'idle';
let src: RGBA | null = null;
let rect: RGBA | null = null;
let normed: RGBA | null = null;
let cleaned: CleanResult | null = null;

async function loadCv(): Promise<any> {
  if (cvState === 'ready' || cvState === 'failed') return cv;
  cvState = 'loading';
  try {
    self.importScripts(new URL('vendor/opencv.js', base).href);
    let m = self.cv;
    if (typeof m === 'function') m = m();
    if (m && typeof m.then === 'function') m = await m;
    if (m && !m.Mat) await new Promise<void>((res) => { m.onRuntimeInitialized = () => res(); });
    cv = m; cvState = 'ready';
  } catch (e) {
    console.warn('OpenCV.js not available, using TS fallback', e); cvState = 'failed'; cv = null;
  }
  return cv;
}

function cvCorners(img: RGBA): Quad | null {
  const mats: any[] = [];
  try {
    const scale = Math.min(1, 1000 / Math.max(img.width, img.height));
    const m = cv.matFromImageData(new ImageData(new Uint8ClampedArray(img.data), img.width, img.height)); mats.push(m);
    const small = new cv.Mat(); mats.push(small); cv.resize(m, small, new cv.Size(0, 0), scale, scale, cv.INTER_AREA);
    const gray = new cv.Mat(); mats.push(gray); cv.cvtColor(small, gray, cv.COLOR_RGBA2GRAY);
    cv.GaussianBlur(gray, gray, new cv.Size(5, 5), 0);
    const edges = new cv.Mat(); mats.push(edges); cv.Canny(gray, edges, 50, 150);
    const k = cv.getStructuringElement(cv.MORPH_RECT, new cv.Size(5, 5)); mats.push(k);
    cv.dilate(edges, edges, k);
    const contours = new cv.MatVector(), hier = new cv.Mat(); mats.push(contours, hier);
    cv.findContours(edges, contours, hier, cv.RETR_EXTERNAL, cv.CHAIN_APPROX_SIMPLE);
    let best: Quad | null = null, bestArea = 0.15 * small.rows * small.cols;
    for (let i = 0; i < contours.size(); i++) {
      const c = contours.get(i); const peri = cv.arcLength(c, true); const ap = new cv.Mat();
      cv.approxPolyDP(c, ap, 0.02 * peri, true);
      const area = Math.abs(cv.contourArea(ap));
      if (ap.rows === 4 && area > bestArea && cv.isContourConvex(ap)) {
        const p = [0, 1, 2, 3].map((j) => ({ x: ap.data32S[j * 2] / scale, y: ap.data32S[j * 2 + 1] / scale }));
        const s = [...p].sort((a, b) => a.x + a.y - (b.x + b.y)); const d = [...p].sort((a, b) => a.x - a.y - (b.x - b.y));
        best = [s[0], d[3], s[3], d[0]]; bestArea = area;
      }
      ap.delete(); c.delete();
    }
    return best;
  } finally { mats.forEach((m) => m.delete()); }
}

function cvWarp(img: RGBA, q: Quad, w: number, h: number): RGBA {
  const m = cv.matFromImageData(new ImageData(new Uint8ClampedArray(img.data), img.width, img.height));
  const srcPts = cv.matFromArray(4, 1, cv.CV_32FC2, q.flatMap((p) => [p.x, p.y]));
  const dstPts = cv.matFromArray(4, 1, cv.CV_32FC2, [0, 0, w - 1, 0, w - 1, h - 1, 0, h - 1]);
  const M = cv.getPerspectiveTransform(srcPts, dstPts); const out = new cv.Mat();
  cv.warpPerspective(m, out, M, new cv.Size(w, h), cv.INTER_LINEAR, cv.BORDER_CONSTANT, new cv.Scalar(255, 255, 255, 255));
  const res: RGBA = { width: w, height: h, data: new Uint8ClampedArray(out.data) };
  [m, srcPts, dstPts, M, out].forEach((x) => x.delete());
  return res;
}

function cvClosing(g: Gray, k: number): Gray {
  const m = cv.matFromArray(g.height, g.width, cv.CV_32F, g.data); const out = new cv.Mat();
  const ker = cv.getStructuringElement(cv.MORPH_RECT, new cv.Size(k, k));
  cv.morphologyEx(m, out, cv.MORPH_CLOSE, ker, new cv.Point(-1, -1), 1, cv.BORDER_REPLICATE);
  const res: Gray = { width: g.width, height: g.height, data: new Float32Array(out.data32F) };
  [m, out, ker].forEach((x) => x.delete());
  return res;
}

type Msg =
  | { type: 'init'; base: string }
  | { type: 'load'; width: number; height: number; data: Uint8ClampedArray }
  | { type: 'corners' }
  | { type: 'rectify'; quad: Quad; maxSide?: number }
  | { type: 'clean'; params: CleanParams }
  | { type: 'extract'; params: TraceParams };

self.onmessage = async (ev: MessageEvent<{ id: number; msg: Msg }>) => {
  const { id, msg } = ev.data;
  const reply = (result: unknown, transfer: Transferable[] = []) => self.postMessage({ id, result }, transfer);
  try {
    switch (msg.type) {
      case 'init': base = msg.base; loadCv(); reply({ ok: true }); break;
      case 'load': src = { width: msg.width, height: msg.height, data: msg.data }; rect = normed = null; cleaned = null; reply({ ok: true }); break;
      case 'corners': {
        if (!src) throw new Error('no image');
        await loadCv();
        let q: Quad | null = null; let method = 'ts';
        if (cv) { try { q = cvCorners(src); method = 'opencv'; } catch (e) { console.warn(e); } }
        if (!q) { q = detectCornersTS(src); method = 'ts'; }
        reply({ quad: q, method, opencv: cvState === 'ready' });
        break;
      }
      case 'rectify': {
        if (!src) throw new Error('no image');
        const { w, h } = rectSize(msg.quad, msg.maxSide ?? 2800);
        rect = cv ? cvWarp(src, msg.quad, w, h) : warpPerspective(src, msg.quad, w, h);
        normed = normalizeIllumination(rect, cv ? cvClosing : closing);
        const copy = new Uint8ClampedArray(normed.data);
        reply({ width: w, height: h, data: copy }, [copy.buffer]);
        break;
      }
      case 'clean': {
        if (!normed) throw new Error('not rectified');
        cleaned = removeGrid(normed, msg.params);
        const prev = renderPreview(cleaned);
        const pitch = estimatePitch(cleaned.grid);
        reply({ width: prev.width, height: prev.height, data: prev.data, threshold: cleaned.threshold, colouredGrid: cleaned.colouredGrid, pitch }, [prev.data.buffer]);
        break;
      }
      case 'extract': {
        if (!cleaned) throw new Error('not cleaned');
        const t = extractTrace(cleaned.mask, cleaned.ink.data, cleaned.ink.width, cleaned.ink.height, msg.params);
        if (!t) throw new Error('Nessuna traccia trovata: regolare la soglia o il ritaglio');
        reply({ x0: t.x0, x1: t.x1, y: t.y, signal: t.signal, coverage: t.coverage, fsPx: t.fsPx }, [t.y.buffer, t.signal.buffer]);
        break;
      }
    }
  } catch (e) {
    self.postMessage({ id, error: (e as Error).message ?? String(e) });
  }
};
