import { useEffect, useMemo, useRef, useState } from 'react';
import type { AnalysisResult } from '../state';
import type { MatchResult } from '../lib/match/engine';
import type { EcgDb, Lead } from '../lib/types';
import { getDb } from '../db/loadDb';
import { setupHiDpi } from './canvas';

let dbCache: EcgDb | null = null;
const MS_PER_SAMPLE = 4; // 250 Hz
const PRE = 63;

/** Patient median beat over the database template, on a virtual mm grid with a digital caliper. */
export default function Overlay({ result, match, onClose }: { result: AnalysisResult; match: MatchResult; onClose: () => void }) {
  const [db, setDb] = useState<EcgDb | null>(dbCache);
  useEffect(() => { if (!dbCache) getDb().then((d) => { dbCache = d ?? null; setDb(dbCache); }); }, []);
  const tset = db && match.cls.template ? db.templates[match.cls.template] : null;
  const ectopic = match.cls.match_on === 'ectopic';
  const leads = useMemo(() => result.leads.filter((l) => (ectopic ? l.ectTemplate : l.template)).map((l) => l.lead), [result, ectopic]);
  const preferred = match.morph.find((m) => m.focus)?.lead ?? match.morph[0]?.lead ?? leads[0];
  const [lead, setLead] = useState<Lead | undefined>(preferred);
  const [opacity, setOpacity] = useState(0.8);
  const [showEnv, setShowEnv] = useState(true);
  const ref = useRef<HTMLCanvasElement>(null);
  const geo = useRef({ pxmm: 10, x0: 20, y0: 0 });
  const [cal, setCal] = useState<[{ t: number; v: number }, { t: number; v: number }]>([{ t: 0, v: 0 }, { t: 120, v: 0 }]);
  const dragging = useRef(-1);

  const pl = result.leads.find((l) => l.lead === lead);
  const patient = pl ? (ectopic ? pl.ectTemplate : pl.template) : null;
  const tpl = lead && tset ? tset.leads[lead] : undefined;
  const lag = match.morph.find((m) => m.lead === lead)?.lag ?? 0;

  useEffect(() => {
    const c = ref.current; if (!c) return;
    const w = c.parentElement!.clientWidth;
    const durMm = (189 * MS_PER_SAMPLE) / 40; // 18.9 mm at 25 mm/s
    let lo = -0.6, hi = 0.8;
    const scan = (a?: ArrayLike<number> | null, k = 1) => { if (a) for (let i = 0; i < a.length; i++) { lo = Math.min(lo, a[i] / k); hi = Math.max(hi, a[i] / k); } };
    scan(patient); scan(tpl?.p25, 1000); scan(tpl?.p75, 1000);
    lo -= 0.2; hi += 0.2;
    let pxmm = (w - 30) / durMm; let h = (hi - lo) * 10 * pxmm;
    if (h > 460) { pxmm *= 460 / h; h = 460; }
    const ctx = setupHiDpi(c, w, h);
    const x0 = (w - durMm * pxmm) / 2, y0 = hi * 10 * pxmm; geo.current = { pxmm, x0, y0 };
    const X = (i: number) => x0 + ((i * MS_PER_SAMPLE) / 40) * pxmm, Y = (mv: number) => y0 - mv * 10 * pxmm;
    ctx.fillStyle = '#0b0f14'; ctx.fillRect(0, 0, w, h);
    for (let mm = -Math.ceil(x0 / pxmm); x0 + mm * pxmm < w; mm++) { const x = x0 + mm * pxmm; ctx.strokeStyle = mm % 5 ? 'rgba(248,113,113,0.10)' : 'rgba(248,113,113,0.30)'; ctx.beginPath(); ctx.moveTo(x, 0); ctx.lineTo(x, h); ctx.stroke(); }
    for (let mm = -Math.floor(y0 / pxmm); y0 + mm * pxmm < h; mm++) { const y = y0 + mm * pxmm; ctx.strokeStyle = mm % 5 ? 'rgba(248,113,113,0.10)' : 'rgba(248,113,113,0.30)'; ctx.beginPath(); ctx.moveTo(0, y); ctx.lineTo(w, y); ctx.stroke(); }
    ctx.strokeStyle = 'rgba(255,255,255,0.25)'; ctx.setLineDash([4, 4]); ctx.beginPath(); ctx.moveTo(0, Y(0)); ctx.lineTo(w, Y(0)); ctx.moveTo(X(PRE), 0); ctx.lineTo(X(PRE), h); ctx.stroke(); ctx.setLineDash([]);
    if (tpl) {
      if (showEnv) {
        ctx.fillStyle = `rgba(230,237,243,${0.16 * opacity})`; ctx.beginPath();
        tpl.p75.forEach((v, i) => (i ? ctx.lineTo(X(i), Y(v / 1000)) : ctx.moveTo(X(i), Y(v / 1000))));
        for (let i = tpl.p25.length - 1; i >= 0; i--) ctx.lineTo(X(i), Y(tpl.p25[i] / 1000));
        ctx.closePath(); ctx.fill();
      }
      ctx.strokeStyle = `rgba(230,237,243,${opacity})`; ctx.lineWidth = 2; ctx.beginPath();
      tpl.med.forEach((v, i) => (i ? ctx.lineTo(X(i), Y(v / 1000)) : ctx.moveTo(X(i), Y(v / 1000)))); ctx.stroke();
    }
    if (patient) {
      ctx.strokeStyle = '#34d399'; ctx.lineWidth = 2.2; ctx.beginPath();
      for (let i = 0; i < patient.length; i++) { const k = Math.min(patient.length - 1, Math.max(0, i + lag)); const x = X(i), y = Y(patient[k]); i ? ctx.lineTo(x, y) : ctx.moveTo(x, y); }
      ctx.stroke();
      const mk = pl?.marks;
      if (mk && !ectopic) {
        ctx.fillStyle = '#fbbf24'; ctx.font = '11px system-ui';
        ([['P', mk.pOn], ['on', mk.on], ['J', mk.off], ['Tend', mk.tEnd]] as [string, number][]).forEach(([n, i]) => { if (i >= 0 && Number.isFinite(i)) { const x = X(i - lag); ctx.fillRect(x - 1, h - 14, 2, 10); ctx.fillText(n, x + 3, h - 4); } });
      }
    }
    // caliper
    const [a, b] = cal; const P = (q: { t: number; v: number }) => [x0 + (q.t / 40) * pxmm + ((PRE * MS_PER_SAMPLE) / 40) * pxmm, Y(q.v)] as const;
    const [ax, ay] = P(a), [bx, by] = P(b);
    ctx.strokeStyle = '#60a5fa'; ctx.lineWidth = 1.5; ctx.setLineDash([6, 4]);
    ctx.beginPath(); ctx.moveTo(ax, 0); ctx.lineTo(ax, h); ctx.moveTo(bx, 0); ctx.lineTo(bx, h); ctx.moveTo(0, ay); ctx.lineTo(w, ay); ctx.moveTo(0, by); ctx.lineTo(w, by); ctx.stroke(); ctx.setLineDash([]);
    for (const [x, y] of [[ax, ay], [bx, by]]) { ctx.fillStyle = '#60a5fa'; ctx.beginPath(); ctx.arc(x, y, 9, 0, Math.PI * 2); ctx.fill(); }
  }, [patient, tpl, opacity, showEnv, cal, lag, pl, ectopic]);

  const toPlot = (e: React.PointerEvent) => {
    const r = ref.current!.getBoundingClientRect(); const { pxmm, x0, y0 } = geo.current;
    const x = e.clientX - r.left, y = e.clientY - r.top;
    return { t: ((x - x0) / pxmm) * 40 - PRE * MS_PER_SAMPLE, v: (y0 - y) / (10 * pxmm) };
  };
  const onDown = (e: React.PointerEvent) => {
    ref.current!.setPointerCapture(e.pointerId); const p = toPlot(e); const { pxmm } = geo.current;
    const d = cal.map((q) => Math.hypot(((q.t - p.t) / 40) * pxmm, (q.v - p.v) * 10 * pxmm));
    dragging.current = d[0] <= d[1] ? 0 : 1;
    const c = [...cal] as typeof cal; c[dragging.current] = p; setCal(c);
  };
  const onMove = (e: React.PointerEvent) => { if (dragging.current < 0) return; const c = [...cal] as typeof cal; c[dragging.current] = toPlot(e); setCal(c); };
  const dt = Math.abs(cal[1].t - cal[0].t), dv = cal[1].v - cal[0].v;

  return (
    <div className="fixed inset-0 z-40 bg-bg flex flex-col safe-top">
      <div className="safe-x flex items-center gap-2 h-14 border-b border-line">
        <button className="btn-ghost !min-h-11" onClick={onClose} aria-label="Chiudi">✕</button>
        <h2 className="font-semibold truncate">{match.cls.name}</h2>
      </div>
      <div className="flex-1 overflow-y-auto safe-x py-3 flex flex-col gap-3">
        <div className="flex gap-1 flex-wrap">
          {leads.map((l) => <button key={l} onClick={() => setLead(l)} className={`chip min-h-10 ${l === lead ? '!bg-acc !text-black' : tset?.leads[l] ? '' : 'opacity-60'}`}>{l}</button>)}
        </div>
        <div className="w-full"><canvas ref={ref} onPointerDown={onDown} onPointerMove={onMove} onPointerUp={() => (dragging.current = -1)} className="block rounded-xl" /></div>
        <div className="flex gap-3 text-sm flex-wrap items-center">
          <span className="text-ok">━ paziente {ectopic ? '(battito ectopico)' : '(battito mediano)'}</span>
          {tpl ? <span>━ template {match.cls.template} (n={tpl.n})</span> : <span className="text-warn">Nessun template reale per {lead} in questa classe{match.cls.template ? '' : ' (classe solo-criteri)'}</span>}
        </div>
        <div className="card !p-3 grid grid-cols-3 text-center">
          <div><div className="label">Δt</div><div className="text-xl font-bold">{dt.toFixed(0)} ms</div></div>
          <div><div className="label">ΔV</div><div className="text-xl font-bold">{dv >= 0 ? '+' : ''}{dv.toFixed(2)} mV</div></div>
          <div><div className="label">ΔV (mm)</div><div className="text-xl font-bold">{(dv * 10).toFixed(1)}</div></div>
        </div>
        <p className="text-xs text-mute">Calibro: trascina i due punti blu. Griglia virtuale 25 mm/s · 10 mm/mV (1 quadratino = 40 ms / 0.1 mV).</p>
        <label className="flex flex-col gap-1"><span className="label">Opacità template</span>
          <input type="range" min={0} max={1} step={0.05} value={opacity} onChange={(e) => setOpacity(+e.target.value)} /></label>
        <button className={`chip min-h-10 self-start ${showEnv ? '!bg-acc !text-black' : ''}`} onClick={() => setShowEnv(!showEnv)}>Inviluppo 25°–75° percentile</button>
        {match.morph.length > 0 && (
          <div className="card !p-3 text-sm">
            <div className="label mb-1">Morfologia per derivazione</div>
            <table className="w-full"><thead><tr className="text-mute text-left"><th>Der.</th><th>DTW sim.</th><th>Pearson r</th><th>In inviluppo</th></tr></thead>
              <tbody>{match.morph.map((m) => <tr key={m.lead}><td>{m.lead}{m.focus ? ' ★' : ''}</td><td>{(m.dtwSim * 100).toFixed(0)}%</td><td>{m.r.toFixed(2)}</td><td>{(m.env * 100).toFixed(0)}%</td></tr>)}</tbody></table>
          </div>
        )}
        {tset && <p className="text-xs text-mute">Fonte template: {Object.entries(tset.sources).map(([s, n]) => `${s} (${n} record)`).join(', ')}.</p>}
      </div>
    </div>
  );
}
