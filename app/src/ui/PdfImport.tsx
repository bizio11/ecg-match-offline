import { useRef, useState } from 'react';
import * as pdfjs from 'pdfjs-dist/legacy/build/pdf.mjs';
import workerUrl from 'pdfjs-dist/legacy/build/pdf.worker.min.mjs?url';
import type { RGBA } from '../lib/image/core';
import { drawableToRGBA, MAX_DIM } from './canvas';

pdfjs.GlobalWorkerOptions.workerSrc = workerUrl;

export default function PdfImport({ onClose, onPage }: { onClose: () => void; onPage: (img: RGBA, name: string) => void }) {
  const input = useRef<HTMLInputElement>(null);
  const [doc, setDoc] = useState<any>(null);
  const [name, setName] = useState('');
  const [thumbs, setThumbs] = useState<string[]>([]);
  const [busy, setBusy] = useState<string | null>(null);
  const [dpi, setDpi] = useState(300);

  const open = async (f?: File) => {
    if (!f) return; setBusy('Apertura PDF…'); setName(f.name);
    try {
      const d = await pdfjs.getDocument({ data: new Uint8Array(await f.arrayBuffer()) }).promise;
      setDoc(d);
      const t: string[] = [];
      for (let i = 1; i <= Math.min(d.numPages, 30); i++) {
        const page = await d.getPage(i); const vp = page.getViewport({ scale: 0.25 });
        const c = document.createElement('canvas'); c.width = vp.width; c.height = vp.height;
        await page.render({ canvas: c, canvasContext: c.getContext('2d')!, viewport: vp } as any).promise;
        t.push(c.toDataURL('image/jpeg', 0.7));
      }
      setThumbs(t);
    } catch (e) { alert(`PDF non leggibile: ${(e as Error).message}`); } finally { setBusy(null); }
  };

  const render = async (i: number) => {
    setBusy(`Rendering pagina ${i} a ${dpi} DPI…`);
    try {
      const page = await doc.getPage(i);
      let scale = dpi / 72; const vp0 = page.getViewport({ scale: 1 });
      scale = Math.min(scale, MAX_DIM / Math.max(vp0.width, vp0.height)); // iOS canvas limit
      const vp = page.getViewport({ scale });
      const c = document.createElement('canvas'); c.width = Math.floor(vp.width); c.height = Math.floor(vp.height);
      const ctx = c.getContext('2d')!; ctx.fillStyle = '#fff'; ctx.fillRect(0, 0, c.width, c.height);
      await page.render({ canvas: c, canvasContext: ctx, viewport: vp } as any).promise;
      onPage(drawableToRGBA(c, c.width, c.height), `${name} p.${i}`);
    } finally { setBusy(null); }
  };

  return (
    <div className="fixed inset-0 z-50 bg-bg flex flex-col safe-top">
      <div className="safe-x flex items-center gap-2 h-14 border-b border-line">
        <button className="btn-ghost !min-h-11" onClick={onClose}>✕</button>
        <h2 className="font-semibold">Importa PDF</h2>
        <select className="ml-auto" value={dpi} onChange={(e) => setDpi(+e.target.value)}>
          <option value={150}>150 DPI</option><option value={200}>200 DPI</option><option value={300}>300 DPI</option>
        </select>
      </div>
      <div className="flex-1 overflow-y-auto safe-x py-3">
        {!doc && <button className="btn-primary btn-big w-full" onClick={() => input.current?.click()}>Scegli file PDF</button>}
        <input ref={input} type="file" accept="application/pdf" className="hidden" onChange={(e) => open(e.target.files?.[0])} />
        {busy && <p className="text-mute my-3">{busy}</p>}
        {doc && <p className="text-mute text-sm mb-2">{name} — {doc.numPages} pagine. Tocca la pagina; nel passo successivo ritaglierai la derivazione di interesse.</p>}
        <div className="grid grid-cols-2 sm:grid-cols-3 gap-3">
          {thumbs.map((t, i) => (
            <button key={i} className="card !p-2 flex flex-col gap-1 items-center" onClick={() => render(i + 1)} disabled={!!busy}>
              <img src={t} alt={`Pagina ${i + 1}`} className="w-full rounded bg-white" />
              <span className="text-sm">Pagina {i + 1}</span>
            </button>
          ))}
        </div>
      </div>
    </div>
  );
}
