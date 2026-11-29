// Shapes of the offline database produced by db-builder/build_db.py.
export type Lead = 'I' | 'II' | 'III' | 'aVR' | 'aVL' | 'aVF' | 'V1' | 'V2' | 'V3' | 'V4' | 'V5' | 'V6' | 'V7' | 'V8' | 'V9';
export const LEADS12: Lead[] = ['I', 'II', 'III', 'aVR', 'aVL', 'aVF', 'V1', 'V2', 'V3', 'V4', 'V5', 'V6'];
export const LEADS_ALL: Lead[] = [...LEADS12, 'V7', 'V8', 'V9'];

export type Cond =
  | { f: string; op: '>=' | '<=' | '>' | '<' | 'between' | 'true' | 'false'; v?: number | [number, number]; vf?: number }
  | { all: Cond[] } | { any: Cond[] } | { atleast: number; of: Cond[] } | { not: Cond };

export interface Rule { id: string; it: string; w: number; kind: 'support' | 'gate' | 'exclude' | 'bonus'; c: Cond }

export interface LeadTemplate { n: number; med: number[]; p25: number[]; p75: number[]; z: number[] } // µV / z×1000
/** [p10, p25, p50, p75, p90, n] */
export type Stat = [number, number, number, number, number, number];

export interface TemplateSet {
  n_records: number; n_beats: number; sources: Record<string, number>; records: string[];
  leads: Partial<Record<Lead, LeadTemplate>>; stats: Record<string, Stat>;
}

export interface DbClass {
  id: string; name: string; group: string; critical: boolean; template: string | null;
  focus: Lead[]; match_on: 'dominant' | 'ectopic'; rules: Rule[];
}

export interface EcgDb {
  schema: number; version: string; fs: number; pre: number; post: number; win: number; units: 'uV';
  leads: Lead[]; sources: Record<string, Record<string, unknown>>;
  templates: Record<string, TemplateSet>; classes: DbClass[];
}

export type Sex = 'M' | 'F' | 'U';
export type FeatureMap = Record<string, number>;
