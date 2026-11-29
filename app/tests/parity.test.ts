// Python ↔ TypeScript parity: the database statistics are only meaningful if the app measures
// the patient exactly like db-builder measured the dataset. Fixture: db-builder/tests/make_parity_fixture.py
import { existsSync, readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { preprocess } from '../src/lib/dsp/filters';
import { panTompkins } from '../src/lib/dsp/panTompkins';
import { analyzePatient } from '../src/lib/analysis/analyze';

const path = new URL('./fixtures/parity.json', import.meta.url);
const cases: any[] = existsSync(path) ? JSON.parse(readFileSync(path, 'utf8')) : [];

describe.skipIf(!cases.length)('Python ↔ TypeScript parity', () => {
  for (const c of cases) {
    it(`${c.name}: same filtering, R peaks, template and measurements`, () => {
      const y = preprocess(c.x);
      c.pre.forEach((v: number, i: number) => expect(y[i * 50]).toBeCloseTo(v, 6));
      expect(panTompkins(y)).toEqual(c.peaks);
      const a = analyzePatient([{ lead: 'II', signal: c.x }]);
      const L = a.leads[0];
      for (let i = 0; i < c.template.length; i++) expect(L.template![i]).toBeCloseTo(c.template[i], 6);
      for (const [k, v] of Object.entries(c.feats)) {
        if (k.startsWith('_')) continue;
        const t = (L.feats as any)[k];
        if (v === null) expect(Number.isFinite(t)).toBe(false);
        else expect(t, `${c.name} ${k}`).toBeCloseTo(v as number, 6);
      }
      for (const [k, v] of Object.entries(c.glob)) {
        if (v === null) continue;
        expect(a.features[k], `${c.name} ${k}`).toBeCloseTo(v as number, 6);
      }
    });
  }
});
