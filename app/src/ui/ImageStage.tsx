import { useCallback, useEffect, useRef, useState } from 'react';
import { setupHiDpi } from './canvas';

export interface View { s: number; ox: number; oy: number }
export interface StageTool {
  /** return true if the tool takes this pointer (prevents panning) */
  down?: (p: { x: number; y: number }, v: View) => boolean;
  move?: (p: { x: number; y: number }, v: View) => void;
  up?: (p: { x: number; y: number }, v: View) => void;
  draw?: (ctx: CanvasRenderingContext2D, v: View, img: HTMLCanvasElement, size: { w: number; h: number }) => void;
}

/** Zoomable/pannable image canvas (pinch, wheel, double-tap) with pluggable tools in image coordinates. */
export default function ImageStage({ image, tool, height = 420, redrawKey }: { image: HTMLCanvasElement | null; tool?: StageTool; height?: number; redrawKey?: unknown }) {
  const ref = useRef<HTMLCanvasElement>(null);
  const [view, setView] = useState<View | null>(null);
  const size = useRef({ w: 0, h: height });
  const pts = useRef(new Map<number, { x: number; y: number }>());
  const gesture = useRef<{ kind: 'pan' | 'pinch' | 'tool'; start: View; a?: { x: number; y: number }; d0?: number; c0?: { x: number; y: number } } | null>(null);

  const fitView = useCallback(() => {
    if (!image || !ref.current) return;
    const w = ref.current.parentElement!.clientWidth; size.current = { w, h: height };
    const s = Math.min(w / image.width, height / image.height);
    setView({ s, ox: (w - image.width * s) / 2, oy: (height - image.height * s) / 2 });
  }, [image, height]);
  useEffect(() => { fitView(); }, [fitView]);
  useEffect(() => { const h = () => fitView(); window.addEventListener('resize', h); return () => window.removeEventListener('resize', h); }, [fitView]);

  useEffect(() => {
    const c = ref.current; if (!c || !view) return;
    const { w, h } = size.current; const ctx = setupHiDpi(c, w, h);
    ctx.fillStyle = '#05080b'; ctx.fillRect(0, 0, w, h);
    if (image) { ctx.imageSmoothingEnabled = view.s < 2; ctx.drawImage(image, view.ox, view.oy, image.width * view.s, image.height * view.s); }
    tool?.draw?.(ctx, view, image!, size.current);
  });

  const local = (e: React.PointerEvent) => { const r = ref.current!.getBoundingClientRect(); return { x: e.clientX - r.left, y: e.clientY - r.top }; };
  const toImg = (p: { x: number; y: number }, v: View) => ({ x: (p.x - v.ox) / v.s, y: (p.y - v.oy) / v.s });
  const lastTap = useRef(0);

  const onDown = (e: React.PointerEvent) => {
    if (!view) return; ref.current!.setPointerCapture(e.pointerId);
    const p = local(e); pts.current.set(e.pointerId, p);
    if (pts.current.size === 2) {
      const [a, b] = [...pts.current.values()];
      gesture.current = { kind: 'pinch', start: view, d0: Math.hypot(a.x - b.x, a.y - b.y), c0: { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 } };
      return;
    }
    const now = Date.now();
    if (now - lastTap.current < 300) { // double tap: zoom ×2.5 around point / reset
      lastTap.current = 0;
      const fit = Math.min(size.current.w / image!.width, size.current.h / image!.height);
      if (view.s > fit * 1.5) fitView(); else { const s = view.s * 2.5; setView({ s, ox: p.x - (p.x - view.ox) * 2.5, oy: p.y - (p.y - view.oy) * 2.5 }); }
      gesture.current = null; return;
    }
    lastTap.current = now;
    if (tool?.down?.(toImg(p, view), view)) { gesture.current = { kind: 'tool', start: view }; return; }
    gesture.current = { kind: 'pan', start: view, a: p };
  };
  const onMove = (e: React.PointerEvent) => {
    if (!view || !pts.current.has(e.pointerId)) return;
    const p = local(e); pts.current.set(e.pointerId, p); const g = gesture.current; if (!g) return;
    if (g.kind === 'tool') tool?.move?.(toImg(p, view), view);
    else if (g.kind === 'pan' && g.a) setView({ ...g.start, ox: g.start.ox + p.x - g.a.x, oy: g.start.oy + p.y - g.a.y });
    else if (g.kind === 'pinch' && pts.current.size === 2) {
      const [a, b] = [...pts.current.values()]; const d = Math.hypot(a.x - b.x, a.y - b.y); const c = { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 };
      const k = d / (g.d0 || 1); const s = Math.max(0.02, Math.min(20, g.start.s * k));
      const kk = s / g.start.s;
      setView({ s, ox: c.x - (g.c0!.x - g.start.ox) * kk, oy: c.y - (g.c0!.y - g.start.oy) * kk });
    }
  };
  const onUp = (e: React.PointerEvent) => {
    const g = gesture.current; pts.current.delete(e.pointerId);
    if (g?.kind === 'tool' && view) tool?.up?.(toImg(local(e), view), view);
    if (pts.current.size === 0) gesture.current = null;
  };
  const onWheel = (e: React.WheelEvent) => {
    if (!view) return; const p = { x: e.nativeEvent.offsetX, y: e.nativeEvent.offsetY }; const k = Math.exp(-e.deltaY / 400);
    const s = view.s * k; setView({ s, ox: p.x - (p.x - view.ox) * k, oy: p.y - (p.y - view.oy) * k });
  };
  // redrawKey forces repaint when overlay data changes
  void redrawKey;
  return (
    <div className="relative w-full rounded-xl overflow-hidden border border-line" style={{ height }}>
      <canvas ref={ref} onPointerDown={onDown} onPointerMove={onMove} onPointerUp={onUp} onPointerCancel={onUp} onWheel={onWheel} className="block" />
      <div className="absolute bottom-2 right-2 flex gap-1">
        <button className="btn-ghost !min-h-10 !px-3 !bg-black/60" aria-label="Zoom avanti" onClick={() => view && setView({ s: view.s * 1.6, ox: size.current.w / 2 - (size.current.w / 2 - view.ox) * 1.6, oy: size.current.h / 2 - (size.current.h / 2 - view.oy) * 1.6 })}>＋</button>
        <button className="btn-ghost !min-h-10 !px-3 !bg-black/60" aria-label="Zoom indietro" onClick={() => view && setView({ s: view.s / 1.6, ox: size.current.w / 2 - (size.current.w / 2 - view.ox) / 1.6, oy: size.current.h / 2 - (size.current.h / 2 - view.oy) / 1.6 })}>－</button>
        <button className="btn-ghost !min-h-10 !px-3 !bg-black/60" aria-label="Adatta" onClick={fitView}>⤢</button>
      </div>
    </div>
  );
}
