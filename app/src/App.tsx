import { useCallback, useEffect, useState } from 'react';
import { ensureDb, type DbInfo } from './db/loadDb';
import { analysisWorker } from './workers/client';
import type { AnalysisResult, CaseLead, SavedCase, SourceImage } from './state';
import type { Sex } from './lib/types';
import Acquire from './ui/Acquire';
import Wizard from './ui/Wizard';
import Results from './ui/Results';
import Archive from './ui/Archive';
import Info from './ui/Info';

type Tab = 'acq' | 'res' | 'arc' | 'info';

function Disclaimer() {
  const [open, setOpen] = useState(() => sessionStorage.getItem('disc') !== '1');
  if (!open) return (
    <button className="w-full text-[11px] text-warn/80 py-1 bg-warn/5" onClick={() => setOpen(true)}>
      ⚠︎ Strumento di supporto personale — non sostituisce il giudizio clinico
    </button>
  );
  return (
    <div className="mx-3 mt-2 rounded-xl border border-warn/40 bg-warn/10 p-3 text-sm text-warn flex gap-3 items-start">
      <span aria-hidden>⚠︎</span>
      <p className="flex-1">Strumento di <b>supporto personale</b> per il confronto con pattern di riferimento. <b>Non è un dispositivo medico</b> e non sostituisce il giudizio clinico, l’ECG a 12 derivazioni originale né i protocolli del reparto.</p>
      <button className="text-warn/80 px-2 min-h-8" aria-label="Riduci avviso" onClick={() => { sessionStorage.setItem('disc', '1'); setOpen(false); }}>✕</button>
    </div>
  );
}

export default function App() {
  const [tab, setTab] = useState<Tab>('acq');
  const [db, setDb] = useState<DbInfo | null>(null);
  const [leads, setLeads] = useState<CaseLead[]>([]);
  const [sex, setSex] = useState<Sex>('U');
  const [source, setSource] = useState<SourceImage | null>(null);
  const [lastSource, setLastSource] = useState<SourceImage | null>(null);
  const [result, setResult] = useState<AnalysisResult | null>(null);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [loaded, setLoaded] = useState<SavedCase | null>(null);

  useEffect(() => { ensureDb().then(setDb).catch((e) => setDb({ status: 'error', message: String(e) })); }, []);

  const analyze = useCallback(async (ls: CaseLead[] = leads, sx: Sex = sex) => {
    if (!ls.length) return;
    setBusy(true); setErr(null);
    try {
      const r = await analysisWorker()<AnalysisResult>({ type: 'analyze', sex: sx, leads: ls.map((l) => ({ lead: l.lead, signal: l.signal })) });
      setResult(r); setTab('res');
    } catch (e) { setErr((e as Error).message); } finally { setBusy(false); }
  }, [leads, sex]);

  const openCase = (c: SavedCase) => { setLeads(c.leads); setSex(c.sex); setLoaded(c); analyze(c.leads, c.sex); };

  return (
    <div className="h-full flex flex-col">
      <header className="safe-top bg-bg/95 border-b border-line">
        <div className="safe-x flex items-center gap-2 h-12">
          <svg width="22" height="22" viewBox="0 0 64 64" aria-hidden><polyline fill="none" stroke="#34d399" strokeWidth="6" strokeLinejoin="round" points="4,37 19,37 23,32 26,37 29,37 32,42 35,13 38,50 41,37 46,37 51,29 54,37 60,37" /></svg>
          <h1 className="font-bold text-lg">ECG-Match</h1>
          <span className="chip text-xs ml-auto">{db?.status === 'ready' ? `DB ${db.version}` : db?.status === 'missing' ? 'DB assente' : db ? 'DB errore' : '…'}</span>
        </div>
      </header>
      <Disclaimer />
      <main className="flex-1 overflow-y-auto safe-x py-3">
        {err && <div className="card border-crit/50 text-crit mb-3">{err}</div>}
        {tab === 'acq' && (
          <Acquire leads={leads} setLeads={setLeads} sex={sex} setSex={setSex} busy={busy} dbReady={db?.status === 'ready'}
            onSource={(s) => { setSource(s); setLastSource(s); }} lastSource={lastSource} onAnalyze={() => analyze()}
            onNewCase={() => { setLeads([]); setResult(null); setLoaded(null); setLastSource(null); }} />
        )}
        {tab === 'res' && <Results result={result} leads={leads} sex={sex} loaded={loaded} onSaved={setLoaded} />}
        {tab === 'arc' && <Archive onOpen={openCase} />}
        {tab === 'info' && <Info db={db} setDb={setDb} />}
      </main>
      <nav className="safe-bottom border-t border-line bg-panel/95">
        <div className="grid grid-cols-4 safe-x">
          {([['acq', 'Acquisisci', '◉'], ['res', 'Risultati', '≋'], ['arc', 'Archivio', '▤'], ['info', 'Info', 'ⓘ']] as [Tab, string, string][]).map(([k, l, i]) => (
            <button key={k} onClick={() => setTab(k)} className={`flex flex-col items-center justify-center min-h-14 text-xs ${tab === k ? 'text-acc' : 'text-mute'}`}>
              <span className="text-xl leading-none">{i}</span>{l}
            </button>
          ))}
        </div>
      </nav>
      {source && (
        <Wizard source={source} existing={leads.map((l) => l.lead)} onCancel={() => setSource(null)}
          onDone={(l) => { setLeads((prev) => [...prev.filter((p) => p.lead !== l.lead), l]); setSource(null); }} />
      )}
    </div>
  );
}
