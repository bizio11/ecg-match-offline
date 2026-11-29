import { useEffect, useRef } from 'react';
import { setupHiDpi } from './canvas';

/** Small signal plot on a virtual mm grid (25 mm/s, 10 mm/mV). */
export default function MiniPlot({ signal, fs = 250, height = 90, color = '#34d399', marks = [] as number[] }: { signal: ArrayLike<number>; fs?: number; height?: number; color?: string; marks?: number[] }) {
  const ref = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    const c = ref.current; if (!c) return;
    const w = c.parentElement!.clientWidth; const ctx = setupHiDpi(c, w, height);
    ctx.fillStyle = '#0e141b'; ctx.fillRect(0, 0, w, height);
    const n = signal.length; if (!n) return;
    const pxPerSec = w / (n / fs);
    const mm = pxPerSec / 25;
    ctx.strokeStyle = 'rgba(248,113,113,0.12)'; ctx.lineWidth = 1;
    if (mm > 2.5) for (let x = 0; x < w; x += mm) { ctx.beginPath(); ctx.moveTo(x, 0); ctx.lineTo(x, height); ctx.stroke(); }
    ctx.strokeStyle = 'rgba(248,113,113,0.28)';
    for (let x = 0; x < w; x += 5 * mm) { ctx.beginPath(); ctx.moveTo(x, 0); ctx.lineTo(x, height); ctx.stroke(); }
    let lo = Infinity, hi = -Infinity; for (let i = 0; i < n; i++) { lo = Math.min(lo, signal[i]); hi = Math.max(hi, signal[i]); }
    const span = Math.max(0.5, hi - lo); const sy = (height - 10) / span;
    ctx.strokeStyle = color; ctx.lineWidth = 1.4; ctx.beginPath();
    for (let i = 0; i < n; i++) { const x = (i / n) * w, y = height - 5 - (signal[i] - lo) * sy; i ? ctx.lineTo(x, y) : ctx.moveTo(x, y); }
    ctx.stroke();
    ctx.fillStyle = '#fbbf24';
    for (const k of marks) ctx.fillRect((k / n) * w - 1, 0, 2, 6);
  }, [signal, fs, height, color, marks]);
  return <canvas ref={ref} className="w-full rounded-lg block" />;
}
