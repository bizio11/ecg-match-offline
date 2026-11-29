// Minimal promise wrapper over IndexedDB (usable from window and workers).
const DB_NAME = 'ecg-match';
const DB_VER = 1;

function open(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, DB_VER);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains('kv')) db.createObjectStore('kv');
      if (!db.objectStoreNames.contains('cases')) db.createObjectStore('cases', { keyPath: 'id' });
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}
let dbp: Promise<IDBDatabase> | null = null;
const db = () => (dbp ??= open());

function tx<T>(store: string, mode: IDBTransactionMode, fn: (s: IDBObjectStore) => IDBRequest<T>): Promise<T> {
  return db().then((d) => new Promise<T>((resolve, reject) => {
    const t = d.transaction(store, mode); const r = fn(t.objectStore(store));
    t.oncomplete = () => resolve(r.result); t.onerror = () => reject(t.error); t.onabort = () => reject(t.error);
  }));
}

export const kvGet = <T = unknown>(k: string) => tx<T>('kv', 'readonly', (s) => s.get(k) as IDBRequest<T>);
export const kvSet = (k: string, v: unknown) => tx('kv', 'readwrite', (s) => s.put(v, k));
export const casesAll = <T = unknown>() => tx<T[]>('cases', 'readonly', (s) => s.getAll() as IDBRequest<T[]>);
export const casePut = (c: unknown) => tx('cases', 'readwrite', (s) => s.put(c));
export const caseDel = (id: string) => tx('cases', 'readwrite', (s) => s.delete(id));
