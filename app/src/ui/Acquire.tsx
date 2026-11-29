import { useRef, useState } from 'react';
import type { CaseLead, SourceImage } from '../state';
import type { Sex } from '../lib/types';
import { fileToRGBA } from './canvas';
import Camera from './Camera';
import PdfImport from './PdfImport';
import MiniPlot from './MiniPlot';

interface Props {
  leads: CaseLead[]; setLeads: (f: (l: CaseLead[]) => CaseLead[]) => void; sex: Sex; setSex: (s: Sex) => void;
  busy: boolean; dbReady: boolean; onSource: (s: SourceImage) => void; lastSource: SourceImage | null;
  onAnalyze: () => void; onNewCase: () => void;
}

export default function Acquire(p: Props) {
  const [cam, setCam] = useState(false);
  const [pdf, setPdf] = useState(false);
  const [loading, setLoading] = useState(false);
  const photoRef = useRef<HTMLInputElement>(null);

  const onPhoto = async (f?: File) => {
    if (!f) return; setLoading(true);
    try { p.onSource({ img: await fileToRGBA(f), kind: 'photo', name: f.name }); } finally { setLoading(false); if (photoRef.current) photoRef.current.value = ''; }
  };

  return (
    <div className="flex flex-col gap-3 max-w-3xl mx-auto">
      <div className="grid grid-cols-3 gap-2">
        <button className="btn-primary btn-big flex-col !gap-1 py-3" onClick={() => setCam(true)}><span className="text-2xl">📷</span>Fotocamera</button>
        <button className="btn-ghost btn-big flex-col !gap-1 py-3" onClick={() => photoRef.current?.click()}><span className="text-2xl">🖼</span>Foto</button>
        <button className="btn-ghost btn-big flex-col !gap-1 py-3" onClick={() => setPdf(true)}><span className="text-2xl">📄</span>PDF</button>
      </div>
      <input ref={photoRef} type="file" accept="image/*" className="hidden" onChange={(e) => onPhoto(e.target.files?.[0])} />
      {loading && <p className="text-mute text-sm">Caricamento immagine…</p>}
      {p.lastSource && (
        <button className="btn-ghost" onClick={() => p.onSource(p.lastSource!)}>↻ Estrai un’altra derivazione dalla stessa immagine</button>
      )}

      <div className="card flex flex-col gap-3">
        <div className="flex items-center gap-2">
          <h2 className="font-semibold">Caso corrente</h2>
          <span className="chip text-xs">{p.leads.length} derivazioni</span>
          {p.leads.length > 0 && <button className="ml-auto text-sm text-mute underline min-h-10" onClick={p.onNewCase}>Nuovo caso</button>}
        </div>
        {!p.leads.length && <p className="text-mute text-sm">Acquisisci una striscia (es. DII lunga per il ritmo) e, se disponibili, le derivazioni rilevanti (V1-V6, DIII, aVF, aVL…). Ogni derivazione viene estratta e calibrata separatamente.</p>}
        {p.leads.map((l) => (
          <div key={l.lead} className="flex flex-col gap-1">
            <div className="flex items-center gap-2 text-sm">
              <b className="w-10">{l.lead}</b>
              <span className="text-mute">{(l.signal.length / 250).toFixed(1)} s · {l.calib.speed} mm/s · {l.calib.gain} mm/mV · {l.calib.pxPerMm.toFixed(1)} px/mm</span>
              <button className="ml-auto text-crit min-h-10 px-2" aria-label={`Rimuovi ${l.lead}`} onClick={() => p.setLeads((ls) => ls.filter((x) => x.lead !== l.lead))}>✕</button>
            </div>
            <MiniPlot signal={l.signal} height={64} />
          </div>
        ))}
        <div className="flex items-center gap-2">
          <span className="label">Sesso (soglie)</span>
          {(['U', 'M', 'F'] as Sex[]).map((s) => (
            <button key={s} onClick={() => p.setSex(s)} className={`chip min-h-10 ${p.sex === s ? '!bg-acc !text-black' : ''}`}>{s === 'U' ? 'n.d.' : s === 'M' ? '♂' : '♀'}</button>
          ))}
        </div>
        <button className="btn-ok btn-big" disabled={!p.leads.length || p.busy} onClick={p.onAnalyze}>
          {p.busy ? 'Analisi in corso…' : p.dbReady ? 'Analizza e confronta' : 'Analizza (solo parametri)'}
        </button>
        {!p.dbReady && <p className="text-warn text-sm">Database di riferimento non installato (vedi Info): verranno calcolati solo i parametri, senza confronto con i pattern.</p>}
      </div>
      {cam && <Camera onClose={() => setCam(false)} onCapture={(img) => { setCam(false); p.onSource({ img, kind: 'camera', name: 'foto' }); }} />}
      {pdf && <PdfImport onClose={() => setPdf(false)} onPage={(img, name) => { setPdf(false); p.onSource({ img, kind: 'pdf', name }); }} />}
    </div>
  );
}
