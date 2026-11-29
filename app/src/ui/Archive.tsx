import { useEffect, useRef, useState } from 'react';
import { caseDel, casePut, casesAll } from '../db/idb';
import type { SavedCase } from '../state';

export default function Archive({ onOpen }: { onOpen: (c: SavedCase) => void }) {
  const [cases, setCases] = useState<SavedCase[]>([]);
  const [msg, setMsg] = useState<string | null>(null);
  const file = useRef<HTMLInputElement>(null);
  const reload = () => casesAll<SavedCase>().then((c) => setCases(c.sort((a, b) => b.createdAt.localeCompare(a.createdAt))));
  useEffect(() => { reload(); }, []);

  const exportAll = () => {
    const blob = new Blob([JSON.stringify({ app: 'ecg-match-offline', format: 1, exportedAt: new Date().toISOString(), cases }, null, 0)], { type: 'application/json' });
    const a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = `ecg-match-backup-${new Date().toISOString().slice(0, 10)}.json`; a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 5000);
  };
  const importFile = async (f?: File) => {
    if (!f) return;
    try {
      const j = JSON.parse(await f.text());
      if (j.app !== 'ecg-match-offline' || !Array.isArray(j.cases)) throw new Error('formato non riconosciuto');
      let n = 0; for (const c of j.cases) if (c && typeof c.id === 'string' && Array.isArray(c.leads)) { await casePut(c); n++; }
      setMsg(`${n} casi importati`); reload();
    } catch (e) { setMsg(`Import fallito: ${(e as Error).message}`); }
    if (file.current) file.current.value = '';
  };

  return (
    <div className="flex flex-col gap-3 max-w-3xl mx-auto">
      <div className="grid grid-cols-2 gap-2">
        <button className="btn-ghost" onClick={exportAll} disabled={!cases.length}>Esporta backup JSON</button>
        <button className="btn-ghost" onClick={() => file.current?.click()}>Importa backup</button>
        <input ref={file} type="file" accept="application/json,.json" className="hidden" onChange={(e) => importFile(e.target.files?.[0])} />
      </div>
      {msg && <p className="text-sm text-acc">{msg}</p>}
      <p className="text-xs text-mute">I casi restano solo su questo dispositivo (IndexedDB). Salvano i segnali estratti, non le foto.</p>
      {!cases.length && <p className="text-mute text-center mt-6">Archivio vuoto.</p>}
      {cases.map((c) => (
        <div key={c.id} className="card flex flex-col gap-2">
          <div className="flex items-center gap-2">
            <h3 className="font-semibold flex-1">{c.label}</h3>
            <span className="text-xs text-mute">{new Date(c.createdAt).toLocaleString('it-IT')}</span>
          </div>
          <div className="text-sm text-mute">{c.leads.map((l) => l.lead).join(' · ')}</div>
          {c.summary[0] && <div className="text-sm">1° {c.summary[0].name} ({(c.summary[0].score * 100).toFixed(0)}%){c.summary[1] ? ` · 2° ${c.summary[1].name}` : ''}</div>}
          {c.notes && <p className="text-sm whitespace-pre-wrap">{c.notes}</p>}
          <div className="flex gap-2">
            <button className="btn-primary flex-1" onClick={() => onOpen(c)}>Apri e rianalizza</button>
            <button className="btn-ghost" onClick={async () => { if (confirm('Eliminare definitivamente questo caso?')) { await caseDel(c.id); reload(); } }}>Elimina</button>
          </div>
        </div>
      ))}
    </div>
  );
}
