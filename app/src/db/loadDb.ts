// First-run DB installation: precached public/data/ecg_db.json.gz → gunzip → IndexedDB.
import { gunzipSync, strFromU8 } from 'fflate';
import { kvGet, kvSet } from './idb';
import type { EcgDb } from '../lib/types';

export interface DbInfo { status: 'ready' | 'missing' | 'error'; version?: string; classes?: number; templates?: number; message?: string; persisted?: boolean; meta?: any }

function parseDb(buf: Uint8Array): EcgDb {
  const raw = buf[0] === 0x1f && buf[1] === 0x8b ? gunzipSync(buf) : buf;
  const db = JSON.parse(strFromU8(raw)) as EcgDb;
  if (!db || db.schema !== 1 || !Array.isArray(db.classes)) throw new Error('File non valido: schema DB non riconosciuto');
  return db;
}

async function persist(): Promise<boolean> {
  try { return (await navigator.storage?.persisted?.()) || (await navigator.storage?.persist?.()) || false; } catch { return false; }
}

const info = (db: EcgDb, persisted: boolean, meta?: any): DbInfo => ({
  status: 'ready', version: db.version, classes: db.classes.length, templates: Object.keys(db.templates).length, persisted, meta,
});

export async function ensureDb(): Promise<DbInfo> {
  const persisted = await persist();
  const current = await kvGet<string>('dbVersion').catch(() => undefined);
  let meta: any = null;
  try {
    const r = await fetch('./data/ecg_db.meta.json', { cache: 'no-cache' });
    if (r.ok && (r.headers.get('content-type') ?? '').includes('json')) meta = await r.json();
  } catch { /* offline & not cached */ }
  if (current && (!meta || meta.version === current)) {
    const db = await kvGet<EcgDb>('db');
    if (db) return info(db, persisted, (await kvGet('dbMeta')) ?? meta);
  }
  if (!meta) {
    return { status: 'missing', persisted, message: 'Database non presente. Eseguire db-builder/build_db.py e ricostruire l’app, oppure importare ecg_db.json.gz.' };
  }
  try {
    const r = await fetch('./data/ecg_db.json.gz');
    if (!r.ok) throw new Error(`HTTP ${r.status}`);
    const db = parseDb(new Uint8Array(await r.arrayBuffer()));
    await kvSet('db', db); await kvSet('dbVersion', db.version); await kvSet('dbMeta', meta);
    return info(db, persisted, meta);
  } catch (e) {
    return { status: 'error', persisted, message: `Installazione DB fallita: ${(e as Error).message}` };
  }
}

export async function importDbFile(file: File): Promise<DbInfo> {
  const db = parseDb(new Uint8Array(await file.arrayBuffer()));
  await kvSet('db', db); await kvSet('dbVersion', db.version); await kvSet('dbMeta', { version: db.version, imported: new Date().toISOString() });
  return info(db, await persist(), { version: db.version });
}

export const getDb = () => kvGet<EcgDb>('db');
