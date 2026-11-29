import { useEffect, useRef, useState } from 'react';
import type { RGBA } from '../lib/image/core';
import { drawableToRGBA, MAX_DIM } from './canvas';

type Guide = 'a4' | 'strip';
const ASPECT: Record<Guide, number> = { a4: 297 / 210, strip: 5 };

export default function Camera({ onClose, onCapture }: { onClose: () => void; onCapture: (img: RGBA) => void }) {
  const video = useRef<HTMLVideoElement>(null);
  const [stream, setStream] = useState<MediaStream | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [guide, setGuide] = useState<Guide>('a4');
  const [caps, setCaps] = useState<{ torch: boolean; focus: boolean }>({ torch: false, focus: false });
  const [torch, setTorch] = useState(false);
  const [afLock, setAfLock] = useState(false);
  const [tilt, setTilt] = useState<{ b: number; g: number } | null>(null);
  const [res, setRes] = useState('');

  useEffect(() => {
    let s: MediaStream | null = null; let stop = false;
    (async () => {
      try {
        s = await navigator.mediaDevices.getUserMedia({
          audio: false,
          video: { facingMode: { ideal: 'environment' }, width: { ideal: 4032 }, height: { ideal: 3024 } },
        });
        if (stop) { s.getTracks().forEach((t) => t.stop()); return; }
        setStream(s);
        const track = s.getVideoTracks()[0];
        const c: any = track.getCapabilities?.() ?? {};
        setCaps({ torch: !!c.torch, focus: Array.isArray(c.focusMode) && c.focusMode.includes('manual') });
        if (video.current) { video.current.srcObject = s; await video.current.play().catch(() => {}); }
        const st = track.getSettings(); setRes(`${st.width}×${st.height}`);
      } catch (e) {
        setErr(location.protocol !== 'https:' && location.hostname !== 'localhost'
          ? 'La fotocamera richiede HTTPS (Safari iOS). Usa “Foto” o pubblica l’app su HTTPS.'
          : `Fotocamera non disponibile: ${(e as Error).message}`);
      }
    })();
    return () => { stop = true; s?.getTracks().forEach((t) => t.stop()); };
  }, []);

  useEffect(() => {
    const h = (e: DeviceOrientationEvent) => { if (e.beta !== null && e.gamma !== null) setTilt({ b: e.beta, g: e.gamma }); };
    window.addEventListener('deviceorientation', h);
    return () => window.removeEventListener('deviceorientation', h);
  }, []);

  const enableTilt = async () => {
    const D: any = DeviceOrientationEvent;
    if (typeof D?.requestPermission === 'function') { try { await D.requestPermission(); } catch { /* denied */ } }
  };
  const track = () => stream?.getVideoTracks()[0];
  const toggleTorch = async () => { const t = track(); if (!t) return; try { await t.applyConstraints({ advanced: [{ torch: !torch } as any] }); setTorch(!torch); } catch { /* unsupported */ } };
  const toggleAf = async () => {
    const t = track(); if (!t) return;
    try { await t.applyConstraints({ advanced: [{ focusMode: afLock ? 'continuous' : 'manual' } as any] }); setAfLock(!afLock); } catch { /* unsupported */ }
  };
  const shoot = () => {
    const v = video.current; if (!v || !v.videoWidth) return;
    const s = Math.min(1, MAX_DIM / Math.max(v.videoWidth, v.videoHeight));
    onCapture(drawableToRGBA(v, Math.round(v.videoWidth * s), Math.round(v.videoHeight * s)));
  };

  const level = tilt ? Math.hypot(tilt.b, tilt.g) : null;
  const flat = level !== null && level < 4;
  return (
    <div className="fixed inset-0 z-50 bg-black flex flex-col">
      <div className="relative flex-1 overflow-hidden">
        <video ref={video} playsInline muted autoPlay className="absolute inset-0 w-full h-full object-contain" />
        {/* guide overlay */}
        <div className="absolute inset-0 flex items-center justify-center pointer-events-none">
          <div className={`border-2 rounded-md ${flat ? 'border-ok' : 'border-white/80'} shadow-[0_0_0_9999px_rgba(0,0,0,0.35)]`}
            style={{ width: `min(90%, calc(78vh * ${ASPECT[guide]}))`, aspectRatio: String(ASPECT[guide]) }}>
            <div className="w-full h-full" style={{ backgroundImage: 'linear-gradient(rgba(255,255,255,.15) 1px, transparent 1px), linear-gradient(90deg, rgba(255,255,255,.15) 1px, transparent 1px)', backgroundSize: `${100 / (guide === 'a4' ? 11.88 : 10)}% ${100 / (guide === 'a4' ? 8.4 : 2)}%` }} />
          </div>
        </div>
        {/* level */}
        {tilt && (
          <div className="absolute right-4 top-1/2 -translate-y-1/2 w-20 h-20 rounded-full border-2 border-white/50 safe-top">
            <div className={`absolute w-5 h-5 rounded-full ${flat ? 'bg-ok' : 'bg-warn'}`}
              style={{ left: `${50 + Math.max(-45, Math.min(45, tilt.g * 2))}%`, top: `${50 + Math.max(-45, Math.min(45, tilt.b * 2))}%`, transform: 'translate(-50%,-50%)' }} />
            <span className="absolute -bottom-6 w-full text-center text-xs text-white">{level!.toFixed(0)}°</span>
          </div>
        )}
        <div className="absolute top-0 inset-x-0 safe-top">
          <div className="safe-x flex items-center gap-2 pt-2">
            <button className="btn-ghost !min-h-11 !bg-black/50" onClick={onClose}>✕</button>
            <button className="btn-ghost !min-h-11 !bg-black/50" onClick={() => setGuide(guide === 'a4' ? 'strip' : 'a4')}>{guide === 'a4' ? 'A4 12 deriv.' : 'Striscia'}</button>
            {!tilt && <button className="btn-ghost !min-h-11 !bg-black/50" onClick={enableTilt}>Livella</button>}
            {caps.torch && <button className={`btn-ghost !min-h-11 ${torch ? '!bg-warn !text-black' : '!bg-black/50'}`} onClick={toggleTorch}>Torcia</button>}
            {caps.focus && <button className={`btn-ghost !min-h-11 ${afLock ? '!bg-acc !text-black' : '!bg-black/50'}`} onClick={toggleAf}>AF {afLock ? 'bloccato' : 'auto'}</button>}
            <span className="ml-auto text-xs text-white/70">{res}</span>
          </div>
        </div>
        {err && <div className="absolute inset-x-4 top-24 card text-crit">{err}</div>}
      </div>
      <div className="safe-bottom bg-black flex items-center justify-center py-3">
        <p className="absolute left-4 text-xs text-white/60 max-w-[35%]">Tieni il telefono parallelo al foglio; evita riflessi.</p>
        <button aria-label="Scatta" onClick={shoot} disabled={!stream} className="w-20 h-20 rounded-full border-4 border-white bg-white/20 active:bg-white/60 disabled:opacity-30" />
      </div>
    </div>
  );
}
