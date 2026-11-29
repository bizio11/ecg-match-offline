// App-level data types shared by the UI.
import type { Lead, Sex } from './lib/types';
import type { MatchResult } from './lib/match/engine';
import type { RGBA } from './lib/image/core';

export type SourceKind = 'camera' | 'photo' | 'pdf';

export interface CaseLead {
  lead: Lead;
  signal: number[]; // extracted signal, mV @ 250 Hz (not yet filtered)
  source: SourceKind;
  calib: { pxPerMm: number; speed: number; gain: number };
}

export interface LeadView {
  lead: Lead; x: Float32Array; peaks: number[]; kept: number[]; ectopic: number[];
  rr: { hr: number; rr_mean: number } | null; template: number[] | null; ectTemplate: number[] | null;
  marks: { on: number; off: number; tEnd: number; pOn: number } | null; pPeaks: number[];
}

export interface AnalysisResult {
  features: Record<string, number>; rhythmLead: Lead | null; leads: LeadView[]; matches: MatchResult[]; dbVersion: string | null;
}

export interface SavedCase {
  id: string; createdAt: string; label: string; notes: string; sex: Sex;
  leads: CaseLead[];
  summary: { id: string; name: string; score: number }[];
  dbVersion: string | null;
}

export interface SourceImage { img: RGBA; kind: SourceKind; name: string }

export const uid = () => `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
