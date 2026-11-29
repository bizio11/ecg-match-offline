/// <reference lib="webworker" />
// Analysis worker: Pan-Tompkins, delineation, DTW/Pearson matching and rules — never on the UI thread.
import { analyzePatient, type LeadInput } from '../lib/analysis/analyze';
import { matchPatient, type PatientBeats } from '../lib/match/engine';
import { kvGet } from '../db/idb';
import type { EcgDb, Lead, Sex } from '../lib/types';

declare const self: DedicatedWorkerGlobalScope;
let db: EcgDb | null = null;
let dbVersion: string | null = null;

async function getDb(): Promise<EcgDb | null> {
  const v = await kvGet<string>('dbVersion');
  if (!db || v !== dbVersion) { db = (await kvGet<EcgDb>('db')) ?? null; dbVersion = v ?? null; }
  return db;
}

self.onmessage = async (ev: MessageEvent<{ id: number; msg: { type: 'analyze'; leads: LeadInput[]; sex: Sex } }>) => {
  const { id, msg } = ev.data;
  try {
    const a = analyzePatient(msg.leads);
    const beats: PatientBeats = { dominant: {}, ectopic: {} };
    for (const l of a.leads) {
      if (l.template) beats.dominant[l.lead as Lead] = l.template;
      if (l.ectTemplate) beats.ectopic[l.lead as Lead] = l.ectTemplate;
    }
    const d = await getDb();
    const matches = d ? matchPatient(d, a.features, beats, msg.sex, 5) : [];
    const leads = a.leads.map((l) => ({
      lead: l.lead, x: Float32Array.from(l.x), peaks: l.peaks, kept: l.kept, ectopic: l.ectopic, rr: l.rr,
      template: l.template ? Array.from(l.template) : null, ectTemplate: l.ectTemplate ? Array.from(l.ectTemplate) : null,
      marks: l.marks, pPeaks: l.pPeaks,
    }));
    self.postMessage({ id, result: { features: a.features, rhythmLead: a.rhythmLead, leads, matches, dbVersion: d?.version ?? null } });
  } catch (e) {
    self.postMessage({ id, error: (e as Error).message ?? String(e) });
  }
};
