// Promise RPC over Web Workers.
type Pending = { resolve: (v: any) => void; reject: (e: Error) => void };

function rpc(worker: Worker) {
  let seq = 0; const pending = new Map<number, Pending>();
  worker.onmessage = (ev) => {
    const { id, result, error } = ev.data; const p = pending.get(id); if (!p) return; pending.delete(id);
    if (error) p.reject(new Error(error)); else p.resolve(result);
  };
  return <T = any>(msg: unknown, transfer: Transferable[] = []) => new Promise<T>((resolve, reject) => {
    const id = ++seq; pending.set(id, { resolve, reject }); worker.postMessage({ id, msg }, transfer);
  });
}

let img: ReturnType<typeof rpc> | null = null;
let ana: ReturnType<typeof rpc> | null = null;

export function imageWorker() {
  if (!img) {
    img = rpc(new Worker(new URL('./image.worker.ts', import.meta.url), { type: 'classic' }));
    img({ type: 'init', base: new URL('./', document.baseURI).href });
  }
  return img;
}
export function analysisWorker() {
  if (!ana) ana = rpc(new Worker(new URL('./analysis.worker.ts', import.meta.url), { type: 'classic' }));
  return ana;
}
