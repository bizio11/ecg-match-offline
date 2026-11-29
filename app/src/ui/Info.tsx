import { useEffect, useRef, useState } from 'react';
import { getDb, importDbFile, type DbInfo } from '../db/loadDb';
import type { EcgDb } from '../lib/types';

export default function Info({ db, setDb }: { db: DbInfo | null; setDb: (d: DbInfo) => void }) {
  const [full, setFull] = useState<EcgDb | null>(null);
  const [est, setEst] = useState<string>('');
  const file = useRef<HTMLInputElement>(null);
  useEffect(() => { if (db?.status === 'ready') getDb().then((d) => setFull(d ?? null)); }, [db]);
  useEffect(() => {
    navigator.storage?.estimate?.().then((e) => setEst(`${((e.usage ?? 0) / 1e6).toFixed(1)} MB usati su ${((e.quota ?? 0) / 1e6).toFixed(0)} MB`)).catch(() => {});
  }, [db]);
  const standalone = (navigator as any).standalone || matchMedia('(display-mode: standalone)').matches;

  return (
    <div className="flex flex-col gap-3 max-w-3xl mx-auto text-sm">
      <div className="card flex flex-col gap-2">
        <h2 className="font-semibold text-base">Database di riferimento</h2>
        {db?.status === 'ready' ? (
          <>
            <p>Versione <b>{db.version}</b> · {db.classes} classi · {db.templates} set di template reali.</p>
            {db.meta?.built_at && <p className="text-mute">Costruito il {new Date(db.meta.built_at).toLocaleString('it-IT')}</p>}
          </>
        ) : <p className="text-warn">{db?.message ?? 'Verifica in corso…'}</p>}
        <p className="text-mute">Archiviazione persistente: {db?.persisted ? 'concessa' : 'non concessa (iOS può liberare spazio se inutilizzata a lungo; l’app reinstalla il DB dalla cache al bisogno)'} {est && `· ${est}`}</p>
        <button className="btn-ghost" onClick={() => file.current?.click()}>Importa ecg_db.json.gz manualmente</button>
        <input ref={file} type="file" accept=".gz,.json,application/gzip,application/json" className="hidden"
          onChange={async (e) => { const f = e.target.files?.[0]; if (f) { try { setDb(await importDbFile(f)); } catch (er) { alert((er as Error).message); } } }} />
      </div>
      {full && (
        <div className="card overflow-x-auto">
          <h3 className="font-semibold mb-2">Copertura per classe</h3>
          <table className="w-full text-xs">
            <thead><tr className="text-left text-mute"><th>Classe</th><th>Template</th><th>Record</th><th>Derivazioni</th><th>Criteri</th></tr></thead>
            <tbody>
              {full.classes.map((c) => {
                const t = c.template ? full.templates[c.template] : null;
                return (
                  <tr key={c.id} className="border-t border-line">
                    <td className="py-1">{c.name}</td>
                    <td>{t ? Object.keys(t.sources).join('+') : <span className="text-warn">solo criteri</span>}</td>
                    <td>{t?.n_records ?? 0}</td><td>{t ? Object.keys(t.leads).length : 0}</td><td>{c.rules.length}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
          <p className="text-xs text-mute mt-2">Fonti: {Object.entries(full.sources).map(([k, v]) => `${k} ${String(v.version)}`).join(' · ')}. Le classi “solo criteri” non hanno un dataset pubblico annotato: vengono valutate solo con criteri clinici deterministici, mai con dati sintetici.</p>
        </div>
      )}
      <div className="card flex flex-col gap-1">
        <h3 className="font-semibold">Come funziona (zero AI)</h3>
        <p>Immagine → correzione prospettica (omografia) → rimozione ombre (closing morfologico + divisione) → rimozione griglia (CIELAB) → calibrazione (autocorrelazione / 2 tap) → estrazione traccia (programmazione dinamica) → 250 Hz → filtro 0.5–40 Hz → Pan-Tompkins → battito mediano → delineazione (PR, QRS, QT, ST J+60/J+80) → DTW (Sakoe-Chiba) + Pearson contro i template + criteri clinici + statistiche del dataset.</p>
        <p className="text-mute">Tutto gira sul dispositivo, in Web Worker, senza rete. {standalone ? 'App installata ✓' : 'Per installarla: Safari → Condividi → “Aggiungi alla schermata Home”.'}</p>
      </div>
      <div className="card text-warn">
        Strumento di supporto personale: non è un dispositivo medico certificato e non sostituisce il giudizio clinico. In caso di dubbio prevale sempre l’ECG originale letto dal medico.
      </div>
    </div>
  );
}
