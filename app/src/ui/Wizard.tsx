import { useEffect, useMemo, useRef, useState } from 'react';
import type { CaseLead, SourceImage } from '../state';
import { LEADS_ALL, type Lead } from '../lib/types';
import type { Pt, Quad, RGBA } from '../lib/image/core';
import { DEFAULT_CLEAN, type CleanParams } from '../lib/image/clean';
import type { PitchEstimate } from '../lib/image/calibrate';
import { pitchFromTaps } from '../lib/image/calibrate';
import { imageWorker } from '../workers/client';
import ImageStage, { type StageTool, type View } from './ImageStage';
import { toCanvas } from './canvas';
import MiniPlot from './MiniPlot';

type Step = 'crop' | 'clean' | 'calib' | 'extract';
const STEPS: [Step, string][] = [['crop', 'Ritaglio'], ['clean', 'Pulizia'], ['calib', 'Calibrazione'], ['extract', 'Estrazione']];

function drawLoupe(ctx: CanvasRenderingContext2D, img: HTMLCanvasElement, at: Pt, v: View, size: { w: number; h: number }) {
  const R = 64, zoom = 4; const sx = v.ox + at.x * v.s, sy = v.oy + at.y * v.s;
  const cx = sx < size.w / 2 ? size.w - R - 10 : R + 10, cy = R + 10;
  const half = R / (v.s * zoom);
  ctx.save(); ctx.beginPath(); ctx.arc(cx, cy, R, 0, Math.PI * 2); ctx.clip();
  ctx.fillStyle = '#000'; ctx.fillRect(cx - R, cy - R, 2 * R, 2 * R);
  ctx.imageSmoothingEnabled = false;
  ctx.drawImage(img, at.x - half, at.y - half, 2 * half, 2 * half, cx - R, cy - R, 2 * R, 2 * R);
  ctx.strokeStyle = '#f87171'; ctx.lineWidth = 1; ctx.beginPath(); ctx.moveTo(cx - R, cy); ctx.lineTo(cx + R, cy); ctx.moveTo(cx, cy - R); ctx.lineTo(cx, cy + R); ctx.stroke();
  ctx.restore(); ctx.strokeStyle = '#fff'; ctx.lineWidth = 2; ctx.beginPath(); ctx.arc(cx, cy, R, 0, Math.PI * 2); ctx.stroke();
}

export default function Wizard({ source, existing, onCancel, onDone }: { source: SourceImage; existing: Lead[]; onCancel: () => void; onDone: (l: CaseLead) => void }) {
  const W = imageWorker();
  const [step, setStep] = useState<Step>('crop');
  const [busy, setBusy] = useState<string | null>('Preparazione immagine…');
  const [err, setErr] = useState<string | null>(null);
  const srcCanvas = useMemo(() => toCanvas(source.img), [source]);
  const [quad, setQuad] = useState<Quad | null>(null);
  const [cornerMethod, setCornerMethod] = useState('');
  const drag = useRef<number>(-1);
  const [dragPt, setDragPt] = useState<Pt | null>(null);
  const [rectImg, setRectImg] = useState<HTMLCanvasElement | null>(null);
  const [cleanImg, setCleanImg] = useState<HTMLCanvasElement | null>(null);
  const [showOrig, setShowOrig] = useState(false);
  const [params, setParams] = useState<CleanParams>(DEFAULT_CLEAN);
  const [autoThr, setAutoThr] = useState(0.5);
  const [pitch, setPitch] = useState<PitchEstimate | null>(null);
  const [pxPerMm, setPxPerMm] = useState(10);
  const [speed, setSpeed] = useState(25);
  const [gain, setGain] = useState(10);
  const [taps, setTaps] = useState<Pt[] | null>(null);
  const [band, setBand] = useState<[number, number] | null>(null);
  const bandDrag = useRef<number>(-1);
  const [trace, setTrace] = useState<{ x0: number; y: Float64Array; signal: Float64Array; coverage: number } | null>(null);
  const [lead, setLead] = useState<Lead>(() => (['II', 'V1', 'V2', 'V3', 'V4', 'V5', 'V6', 'I', 'III', 'aVR', 'aVL', 'aVF'] as Lead[]).find((l) => !existing.includes(l)) ?? 'II');

  useEffect(() => {
    let alive = true;
    (async () => {
      try {
        const data = new Uint8ClampedArray(source.img.data);
        await W({ type: 'load', width: source.img.width, height: source.img.height, data }, [data.buffer]);
        setBusy('Rilevamento angoli…');
        const r = await W<{ quad: Quad; method: string; opencv: boolean }>({ type: 'corners' });
        if (alive) { setQuad(r.quad); setCornerMethod(`${r.method}|${r.opencv ? 'cv' : 'nocv'}`); }
      } catch (e) { setErr((e as Error).message); } finally { if (alive) setBusy(null); }
    })();
    return () => { alive = false; };
  }, [source]); // eslint-disable-line react-hooks/exhaustive-deps

  const fullQuad = (): Quad => [{ x: 0, y: 0 }, { x: source.img.width - 1, y: 0 }, { x: source.img.width - 1, y: source.img.height - 1 }, { x: 0, y: source.img.height - 1 }];

  const runClean = async (p: CleanParams) => {
    setBusy('Rimozione griglia…');
    try {
      const r = await W<RGBA & { threshold: number; pitch: PitchEstimate | null; colouredGrid: boolean }>({ type: 'clean', params: p });
      setCleanImg(toCanvas(r)); setAutoThr(r.threshold);
      if (r.pitch) { setPitch(r.pitch); setPxPerMm(+r.pitch.pxPerMm.toFixed(2)); }
    } catch (e) { setErr((e as Error).message); } finally { setBusy(null); }
  };

  const toClean = async () => {
    if (!quad) return; setBusy('Correzione prospettica e illuminazione…'); setErr(null);
    try {
      const r = await W<RGBA>({ type: 'rectify', quad });
      setRectImg(toCanvas(r)); setBand([0, r.height - 1]); setTrace(null); setStep('clean');
      await runClean(params);
    } catch (e) { setErr((e as Error).message); setBusy(null); }
  };

  // debounce threshold changes
  const tmr = useRef<number>(0);
  const changeParams = (p: CleanParams) => { setParams(p); window.clearTimeout(tmr.current); tmr.current = window.setTimeout(() => runClean(p), 250); };

  const runExtract = async () => {
    if (!band) return; setBusy('Estrazione traccia (Viterbi)…'); setErr(null);
    try {
      const r = await W<{ x0: number; y: Float64Array; signal: Float64Array; coverage: number }>({ type: 'extract', params: { pxPerMm, speed, gain, rowMin: Math.min(...band), rowMax: Math.max(...band) } });
      setTrace(r);
    } catch (e) { setErr((e as Error).message); } finally { setBusy(null); }
  };
  useEffect(() => { if (step === 'extract' && !trace) runExtract(); }, [step]); // eslint-disable-line react-hooks/exhaustive-deps

  // ---------------------------------------------------------------- tools
  const cropTool: StageTool = {
    down: (p, v) => {
      if (!quad) return false; const tol = 28 / v.s;
      let best = -1, bd = Infinity; quad.forEach((q, i) => { const d = Math.hypot(q.x - p.x, q.y - p.y); if (d < bd) { bd = d; best = i; } });
      if (bd > tol) return false; drag.current = best; setDragPt(quad[best]); return true;
    },
    move: (p) => {
      if (drag.current < 0 || !quad) return; const q = [...quad] as Quad;
      q[drag.current] = { x: Math.max(0, Math.min(source.img.width - 1, p.x)), y: Math.max(0, Math.min(source.img.height - 1, p.y)) };
      setQuad(q); setDragPt(q[drag.current]);
    },
    up: () => { drag.current = -1; setDragPt(null); },
    draw: (ctx, v, img, size) => {
      if (!quad) return; const S = (p: Pt) => [v.ox + p.x * v.s, v.oy + p.y * v.s] as const;
      ctx.fillStyle = 'rgba(96,165,250,0.12)'; ctx.strokeStyle = '#60a5fa'; ctx.lineWidth = 2; ctx.beginPath();
      quad.forEach((p, i) => { const [x, y] = S(p); i ? ctx.lineTo(x, y) : ctx.moveTo(x, y); }); ctx.closePath(); ctx.fill(); ctx.stroke();
      quad.forEach((p) => { const [x, y] = S(p); ctx.fillStyle = '#60a5fa'; ctx.beginPath(); ctx.arc(x, y, 12, 0, Math.PI * 2); ctx.fill(); ctx.fillStyle = '#fff'; ctx.beginPath(); ctx.arc(x, y, 4, 0, Math.PI * 2); ctx.fill(); });
      if (dragPt) drawLoupe(ctx, img, dragPt, v, size);
    },
  };

  const calibTool: StageTool = {
    down: (p) => {
      if (!taps) return false;
      const t = [...taps, p]; if (t.length === 2) { setPxPerMm(+pitchFromTaps(t[0], t[1], 5).toFixed(2)); setTaps(null); } else setTaps(t);
      return true;
    },
    draw: (ctx, v, img) => {
      const step5 = pxPerMm * 5 * v.s; if (step5 < 4 || !img) return;
      const x1 = v.ox + img.width * v.s, y1 = v.oy + img.height * v.s;
      ctx.strokeStyle = 'rgba(34,211,238,0.55)'; ctx.lineWidth = 1;
      for (let x = v.ox; x <= x1; x += step5) { ctx.beginPath(); ctx.moveTo(x, v.oy); ctx.lineTo(x, y1); ctx.stroke(); }
      for (let y = v.oy; y <= y1; y += step5) { ctx.beginPath(); ctx.moveTo(v.ox, y); ctx.lineTo(x1, y); ctx.stroke(); }
      for (const t of taps ?? []) { ctx.fillStyle = '#fbbf24'; ctx.beginPath(); ctx.arc(v.ox + t.x * v.s, v.oy + t.y * v.s, 7, 0, Math.PI * 2); ctx.fill(); }
    },
  };

  const extractTool: StageTool = {
    down: (p, v) => {
      if (!band) return false; const tol = 24 / v.s; const d0 = Math.abs(p.y - band[0]), d1 = Math.abs(p.y - band[1]);
      if (Math.min(d0, d1) > tol) return false; bandDrag.current = d0 < d1 ? 0 : 1; return true;
    },
    move: (p) => { if (bandDrag.current < 0 || !band || !rectImg) return; const b = [...band] as [number, number]; b[bandDrag.current] = Math.max(0, Math.min(rectImg.height - 1, Math.round(p.y))); setBand(b); },
    up: () => { if (bandDrag.current >= 0) { bandDrag.current = -1; setTrace(null); runExtract(); } },
    draw: (ctx, v, _img, size) => {
      if (band) {
        ctx.fillStyle = 'rgba(0,0,0,0.45)';
        const [a, b] = [Math.min(...band), Math.max(...band)].map((y) => v.oy + y * v.s);
        ctx.fillRect(0, 0, size.w, a); ctx.fillRect(0, b, size.w, size.h - b);
        ctx.strokeStyle = '#fbbf24'; ctx.lineWidth = 2; for (const y of [a, b]) { ctx.beginPath(); ctx.moveTo(0, y); ctx.lineTo(size.w, y); ctx.stroke(); ctx.fillStyle = '#fbbf24'; ctx.fillRect(size.w / 2 - 22, y - 6, 44, 12); }
      }
      if (trace) {
        ctx.strokeStyle = '#34d399'; ctx.lineWidth = 2; ctx.beginPath();
        for (let i = 0; i < trace.y.length; i++) { const x = v.ox + (trace.x0 + i) * v.s, y = v.oy + trace.y[i] * v.s; i ? ctx.lineTo(x, y) : ctx.moveTo(x, y); }
        ctx.stroke();
      }
    },
  };

  const stageImg = step === 'crop' ? srcCanvas : step === 'clean' ? (showOrig ? rectImg : cleanImg) : (showOrig ? rectImg : cleanImg);
  const tool = step === 'crop' ? cropTool : step === 'calib' ? calibTool : step === 'extract' ? extractTool : undefined;
  const idx = STEPS.findIndex(([s]) => s === step);
  const stageH = Math.max(260, Math.min(window.innerHeight * 0.5, 560));

  return (
    <div className="fixed inset-0 z-40 bg-bg flex flex-col safe-top">
      <div className="safe-x flex items-center gap-2 h-14 border-b border-line">
        <button className="btn-ghost !min-h-11" onClick={onCancel} aria-label="Annulla">✕</button>
        <div className="flex gap-1 flex-1 overflow-x-auto">
          {STEPS.map(([s, l], i) => <span key={s} className={`chip text-xs whitespace-nowrap ${i === idx ? '!bg-acc !text-black' : i < idx ? 'text-ok' : 'text-mute'}`}>{i + 1}. {l}</span>)}
        </div>
      </div>
      <div className="flex-1 overflow-y-auto safe-x py-3 flex flex-col gap-3">
        <ImageStage image={stageImg} tool={tool} height={stageH} />
        {busy && <p className="text-acc text-sm animate-pulse">{busy}</p>}
        {err && <p className="text-crit text-sm">{err}</p>}

        {step === 'crop' && (
          <div className="flex flex-col gap-2">
            <p className="text-sm text-mute">Trascina i 4 angoli sul bordo del foglio o della striscia (lente d’ingrandimento attiva durante il trascinamento). Pinch o doppio tap per zoom. Rilevamento angoli: {cornerMethod.startsWith('opencv') ? 'OpenCV.js' : 'fallback deterministico'} · OpenCV.js {cornerMethod.endsWith('|cv') ? 'attivo' : 'non disponibile'}.</p>
            <div className="grid grid-cols-2 gap-2">
              <button className="btn-ghost" onClick={async () => { setBusy('Rilevamento angoli…'); const r = await W<{ quad: Quad }>({ type: 'corners' }); setQuad(r.quad); setBusy(null); }}>Auto</button>
              <button className="btn-ghost" onClick={() => setQuad(fullQuad())}>Immagine intera</button>
            </div>
            <button className="btn-primary btn-big" disabled={!quad || !!busy} onClick={toClean}>Raddrizza e continua →</button>
          </div>
        )}

        {step === 'clean' && (
          <div className="flex flex-col gap-3">
            <div className="flex gap-2">
              <button className={`chip min-h-10 ${!showOrig ? '!bg-acc !text-black' : ''}`} onClick={() => setShowOrig(false)}>Pulita</button>
              <button className={`chip min-h-10 ${showOrig ? '!bg-acc !text-black' : ''}`} onClick={() => setShowOrig(true)}>Ombre rimosse</button>
            </div>
            <label className="flex flex-col gap-1">
              <span className="label">Soglia inchiostro {params.threshold === null ? `(auto ${autoThr.toFixed(2)})` : params.threshold.toFixed(2)}</span>
              <input type="range" min={0.15} max={0.9} step={0.01} value={params.threshold ?? autoThr} onChange={(e) => changeParams({ ...params, threshold: +e.target.value })} />
            </label>
            <div className="flex flex-wrap gap-2">
              <button className={`chip min-h-10 ${params.adaptive ? '!bg-acc !text-black' : ''}`} onClick={() => changeParams({ ...params, adaptive: !params.adaptive })}>Soglia adattiva (carta termica sbiadita)</button>
              <button className="chip min-h-10" onClick={() => changeParams({ ...params, threshold: null })}>Soglia auto</button>
              <button className={`chip min-h-10 ${params.chromaLo < 14 ? '!bg-acc !text-black' : ''}`} onClick={() => changeParams({ ...params, chromaLo: params.chromaLo < 14 ? 14 : 8, chromaHi: params.chromaLo < 14 ? 32 : 20 })}>Griglia tenue</button>
            </div>
            <button className="btn-primary btn-big" disabled={!!busy} onClick={() => setStep('calib')}>Continua →</button>
          </div>
        )}

        {step === 'calib' && (
          <div className="flex flex-col gap-3">
            <p className="text-sm">
              {pitch ? <>Griglia rilevata: <b>{pitch.pxPerMm.toFixed(2)} px/mm</b> (affidabilità {(pitch.confidence * 100).toFixed(0)}%, {pitch.method}).</> : <span className="text-warn">Griglia non rilevata automaticamente: usa la calibrazione a 2 tap.</span>}
              {' '}Le linee azzurre devono coincidere con i quadrati grandi (5 mm).
            </p>
            <div className="flex items-center gap-2">
              <button className={`btn-ghost flex-1 ${taps ? '!bg-warn !text-black' : ''}`} onClick={() => setTaps(taps ? null : [])}>{taps ? `Tocca ${2 - taps.length} punto/i a 5 mm` : '2 tap: due linee distanti 5 mm'}</button>
              <input aria-label="px per mm" className="w-24 rounded-xl bg-panel2 border border-line px-2 min-h-12 text-center" type="number" step="0.1" value={pxPerMm} onChange={(e) => setPxPerMm(+e.target.value || pxPerMm)} />
              <span className="text-mute text-sm">px/mm</span>
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
              <div className="flex flex-col gap-1"><span className="label">Velocità carta</span>
                <div className="flex gap-1">{[25, 50].map((s) => <button key={s} className={`chip flex-1 justify-center min-h-11 ${speed === s ? '!bg-acc !text-black' : ''}`} onClick={() => setSpeed(s)}>{s} mm/s</button>)}</div></div>
              <div className="flex flex-col gap-1"><span className="label">Guadagno</span>
                <div className="flex gap-1">{[5, 10, 20].map((g) => <button key={g} className={`chip flex-1 justify-center min-h-11 ${gain === g ? '!bg-acc !text-black' : ''}`} onClick={() => setGain(g)}>{g} mm/mV</button>)}</div></div>
            </div>
            <button className="btn-primary btn-big" disabled={!(pxPerMm > 1)} onClick={() => { setTrace(null); setStep('extract'); }}>Continua →</button>
          </div>
        )}

        {step === 'extract' && (
          <div className="flex flex-col gap-3">
            <p className="text-sm text-mute">Trascina le linee gialle per isolare una sola derivazione. La traccia verde è il percorso trovato dalla programmazione dinamica.</p>
            {trace && <>
              <MiniPlot signal={trace.signal} height={90} />
              <p className="text-xs text-mute">{(trace.signal.length / 250).toFixed(2)} s · copertura inchiostro {(trace.coverage * 100).toFixed(0)}%{trace.coverage < 0.8 ? ' — bassa: rivedere soglia/ritaglio' : ''}</p>
            </>}
            <div className="flex items-center gap-2">
              <span className="label">Derivazione</span>
              <select value={lead} onChange={(e) => setLead(e.target.value as Lead)}>
                {LEADS_ALL.map((l) => <option key={l} value={l}>{l}{existing.includes(l) ? ' (sostituisci)' : ''}</option>)}
              </select>
              <button className="btn-ghost ml-auto" onClick={() => setStep('calib')}>← Calibrazione</button>
            </div>
            <button className="btn-ok btn-big" disabled={!trace || !!busy}
              onClick={() => trace && onDone({ lead, signal: Array.from(trace.signal, (v) => Math.round(v * 1e4) / 1e4), source: source.kind, calib: { pxPerMm, speed, gain } })}>
              Aggiungi {lead} al caso ✓
            </button>
          </div>
        )}
      </div>
    </div>
  );
}

