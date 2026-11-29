import { useState } from 'react';
import type { AnalysisResult, CaseLead, SavedCase } from '../state';
import { uid } from '../state';
import type { MatchResult } from '../lib/match/engine';
import { featureName, fmtFeature } from '../lib/match/rules';
import type { Sex } from '../lib/types';
import { casePut } from '../db/idb';
import MiniPlot from './MiniPlot';
import Overlay from './Overlay';

const pct = (v: number | null) => (v === null ? '—' : `${(v * 100).toFixed(0)}%`);

function Bar({ v, color = 'bg-acc' }: { v: number; color?: string }) {
  return <div className="h-2 rounded-full bg-panel2 overflow-hidden"><div className={`h-full ${color}`} style={{ width: `${Math.max(2, Math.min(100, v * 100))}%` }} /></div>;
}

function MatchCard({ m, rank, onOverlay }: { m: MatchResult; rank: number; onOverlay: () => void }) {
  const [open, setOpen] = useState(rank === 1);
  return (
    <div className={`card flex flex-col gap-2 ${rank === 1 ? 'border-acc/60' : ''}`}>
      <div className="flex items-center gap-2">
        <span className="text-mute font-mono w-5">{rank}</span>
        <h3 className="font-semibold flex-1">{m.cls.name}</h3>
        {m.cls.critical && <span className="chip !bg-crit/15 !border-crit/40 text-crit text-xs">critico</span>}
        <span className="text-xl font-bold tabular-nums">{(m.score * 100).toFixed(0)}%</span>
      </div>
      <Bar v={m.score} color={m.cls.critical ? 'bg-crit' : 'bg-acc'} />
      <div className="grid grid-cols-3 gap-2 text-xs text-mute">
        <span>Morfologia {pct(m.components.morph)}</span><span>Regole {pct(m.components.rules)}</span><span>Statistiche {pct(m.components.stats)}</span>
      </div>
      <ul className="text-sm flex flex-col gap-1">
        {m.reasons.slice(0, open ? 99 : 3).map((r, i) => <li key={i} className={r.startsWith('✗') || r.startsWith('⚠') ? 'text-warn' : ''}>{r}</li>)}
      </ul>
      {open && (
        <div className="text-xs flex flex-col gap-1 border-t border-line pt-2">
          <div className="label">Tutti i criteri (copertura {(m.rules.coverage * 100).toFixed(0)}%)</div>
          {m.rules.results.map((r) => (
            <div key={r.rule.id} className="flex gap-2">
              <span className={r.value === true ? (r.rule.kind === 'exclude' ? 'text-warn' : 'text-ok') : r.value === false ? 'text-mute' : 'text-mute/50'}>{r.value === true ? '✓' : r.value === false ? '✗' : '–'}</span>
              <span className="flex-1">{r.rule.kind === 'gate' ? '[necessario] ' : r.rule.kind === 'exclude' ? '[esclusione] ' : r.rule.kind === 'bonus' ? '[aggiuntivo] ' : ''}{r.rule.it}{r.value === null ? ' (non valutabile: derivazione mancante)' : ''}</span>
              <span className="text-mute">w{r.rule.w}</span>
            </div>
          ))}
          {m.stats.length > 0 && <>
            <div className="label mt-2">Confronto con la distribuzione del dataset (p10–p90)</div>
            {[...m.stats].sort((a, b) => a.score - b.score).slice(0, 6).map((s) => (
              <div key={s.f} className="flex gap-2"><span className="flex-1">{featureName(s.f)}: {fmtFeature(s.f, s.value)}</span><span className="text-mute">[{fmtFeature(s.f, s.stat[0])} … {fmtFeature(s.f, s.stat[4])}]</span></div>
            ))}
          </>}
        </div>
      )}
      <div className="flex gap-2">
        <button className="btn-ghost flex-1" onClick={() => setOpen(!open)}>{open ? 'Meno' : 'Dettagli'}</button>
        <button className="btn-primary flex-1" onClick={onOverlay}>Sovrapponi</button>
      </div>
    </div>
  );
}

export default function Results({ result, leads, sex, loaded, onSaved }: { result: AnalysisResult | null; leads: CaseLead[]; sex: Sex; loaded: SavedCase | null; onSaved: (c: SavedCase) => void }) {
  const [ov, setOv] = useState<MatchResult | null>(null);
  const [label, setLabel] = useState(loaded?.label ?? '');
  const [notes, setNotes] = useState(loaded?.notes ?? '');
  const [saved, setSaved] = useState(false);
  const [showFeat, setShowFeat] = useState(false);
  if (!result) return <p className="text-mute text-center mt-10">Nessuna analisi. Acquisisci almeno una derivazione e premi “Analizza”.</p>;
  const f = result.features;
  const rl = result.leads.find((l) => l.lead === result.rhythmLead);
  const chips: [string, string][] = [
    ['FC', Number.isFinite(f.hr) ? fmtFeature('hr', f.hr) : '—'], ['PR', Number.isFinite(f.pr) ? fmtFeature('pr', f.pr) : '—'],
    ['QRS', Number.isFinite(f.qrs) ? fmtFeature('qrs', f.qrs) : '—'], ['QTc B', Number.isFinite(f.qtc_b) ? fmtFeature('qtc_b', f.qtc_b) : '—'],
    ['QTc F', Number.isFinite(f.qtc_f) ? fmtFeature('qtc_f', f.qtc_f) : '—'], ['CV RR', Number.isFinite(f.rr_cv) ? fmtFeature('rr_cv', f.rr_cv) : '—'],
    ['SDNN', Number.isFinite(f.sdnn) ? fmtFeature('sdnn', f.sdnn) : '—'], ['RMSSD', Number.isFinite(f.rmssd) ? fmtFeature('rmssd', f.rmssd) : '—'],
  ];
  const save = async () => {
    const c: SavedCase = {
      id: loaded?.id ?? uid(), createdAt: loaded?.createdAt ?? new Date().toISOString(), label: label || `Caso ${new Date().toLocaleString('it-IT')}`,
      notes, sex, leads, dbVersion: result.dbVersion, summary: result.matches.map((m) => ({ id: m.cls.id, name: m.cls.name, score: +m.score.toFixed(3) })),
    };
    await casePut(c); onSaved(c); setSaved(true); setTimeout(() => setSaved(false), 2000);
  };
  return (
    <div className="flex flex-col gap-3 max-w-3xl mx-auto">
      <div className="grid grid-cols-4 gap-2">
        {chips.map(([k, v]) => <div key={k} className="card !p-2 text-center"><div className="label">{k}</div><div className="font-semibold text-sm">{v}</div></div>)}
      </div>
      {rl && <div className="card !p-3 flex flex-col gap-1">
        <div className="label">Ritmo ({rl.lead}) — picchi R Pan-Tompkins</div>
        <MiniPlot signal={rl.x} marks={rl.peaks} height={80} />
      </div>}
      {!result.matches.length && <p className="text-warn">Nessun risultato: database non disponibile.</p>}
      <h2 className="font-semibold">Top {result.matches.length} pattern corrispondenti</h2>
      {result.matches.map((m, i) => <MatchCard key={m.cls.id} m={m} rank={i + 1} onOverlay={() => setOv(m)} />)}

      <button className="btn-ghost" onClick={() => setShowFeat(!showFeat)}>{showFeat ? 'Nascondi' : 'Mostra'} tutti i parametri misurati</button>
      {showFeat && (
        <div className="card text-xs grid grid-cols-2 gap-x-4 gap-y-1">
          {Object.entries(f).sort(([a], [b]) => a.localeCompare(b)).map(([k, v]) => <div key={k} className="flex justify-between gap-2"><span className="text-mute">{featureName(k)}</span><span className="tabular-nums">{fmtFeature(k, v)}</span></div>)}
        </div>
      )}

      <div className="card flex flex-col gap-2">
        <h3 className="font-semibold">Salva caso (anonimo)</h3>
        <input className="rounded-xl bg-panel2 border border-line px-3 min-h-12" placeholder="Etichetta (senza dati identificativi)" value={label} onChange={(e) => setLabel(e.target.value)} />
        <textarea className="rounded-xl bg-panel2 border border-line px-3 py-2 min-h-24" placeholder="Note personali (non inserire nome, data di nascita o altri dati del paziente)" value={notes} onChange={(e) => setNotes(e.target.value)} />
        <button className="btn-ok" onClick={save}>{saved ? 'Salvato ✓' : loaded ? 'Aggiorna caso' : 'Salva nell’archivio locale'}</button>
      </div>
      <p className="text-xs text-mute text-center">Risultato deterministico: stesso input → stesso output. DB {result.dbVersion ?? '—'}. Non sostituisce il giudizio clinico.</p>
      {ov && <Overlay result={result} match={ov} onClose={() => setOv(null)} />}
    </div>
  );
}
