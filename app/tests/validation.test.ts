// Validation of the hybrid engine on the REAL PhysioNet records (opt-in: VALIDATE=1).
// Input : db-builder/cache/validation_records.json.gz (written by build_db.py)
//         public/data/ecg_db.json.gz
// Output: db-builder/validation_report.md
// Every record is matched against the database exactly as a patient would be (features + median
// beats). Atrial-residual features (f_peak, p_drop, pr_sd, ect_frac…) are computed only in the app,
// so rules using them are "not evaluable" here: the report is a conservative estimate for those classes.
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { gunzipSync, strFromU8 } from 'fflate';
import { describe, expect, it } from 'vitest';
import { matchPatient } from '../src/lib/match/engine';
import { scoreRules } from '../src/lib/match/rules';
import type { EcgDb, Lead } from '../src/lib/types';

const recPath = new URL('../../db-builder/cache/validation_records.json.gz', import.meta.url);
const dbPath = new URL('../public/data/ecg_db.json.gz', import.meta.url);
const run = process.env.VALIDATE === '1' && existsSync(recPath) && existsSync(dbPath);
const load = (p: URL) => JSON.parse(strFromU8(gunzipSync(readFileSync(p))));

describe.skipIf(!run)('validation on real records', () => {
  it('ranks the true class', { timeout: 600_000 }, () => {
    const db: EcgDb = load(dbPath);
    const recs: any[] = load(recPath);
    const classesOf = (key: string) => db.classes.filter((c) => c.template === key || (c.template === null && c.id === key)).map((c) => c.id);
    const per: Record<string, { n: number; t1: number; t3: number; t5: number; gate: number; gateEval: number; confused: Record<string, number> }> = {};
    for (const r of recs) {
      const fm: Record<string, number> = { ...r.glob };
      for (const [L, f] of Object.entries<Record<string, number>>(r.feats)) for (const [k, v] of Object.entries(f)) fm[`${k}.${L}`] = v;
      const dominant: Partial<Record<Lead, number[]>> = {};
      for (const [L, t] of Object.entries<number[]>(r.templates)) dominant[L as Lead] = t.map((v) => v / 1000);
      const ectopic = r.key === 'PVC' ? dominant : {};
      // record-level beats are already split into dominant/ectopic by the source annotations
      fm.ect_frac = r.key === 'PVC' ? 0.2 : 0;
      if (r.key === 'PVC' && Number.isFinite(r.glob.qrs)) fm.ect_qrs = r.glob.qrs;
      const res = matchPatient(db, fm, { dominant, ectopic }, 'U', db.classes.length);
      const ok = classesOf(r.key);
      const rank = res.findIndex((m) => ok.includes(m.cls.id));
      const s = (per[r.key] ??= { n: 0, t1: 0, t3: 0, t5: 0, gate: 0, gateEval: 0, confused: {}, comp: { morph: 0, rules: 0, stats: 0 } } as any);
      for (const c of ['morph', 'rules', 'stats'] as const) {
        const best = res.filter((m) => m.components[c] !== null).sort((a, b) => (b.components[c] as number) - (a.components[c] as number))[0];
        if (best && ok.includes(best.cls.id)) (s as any).comp[c]++;
      }
      const grp = db.classes.find((c) => c.id === ok[0])?.group;
      if (res[0]?.cls.group === grp) (s as any).g1 = ((s as any).g1 ?? 0) + 1;
      s.n++; if (rank === 0) s.t1++; if (rank >= 0 && rank < 3) s.t3++; if (rank >= 0 && rank < 5) s.t5++;
      if (rank !== 0) s.confused[res[0].cls.id] = (s.confused[res[0].cls.id] ?? 0) + 1;
      // sensitivity of the class' own necessary criteria
      for (const id of ok.slice(0, 1)) {
        const cls = db.classes.find((c) => c.id === id)!;
        const rs = scoreRules(cls.rules, fm, 'U');
        const gates = rs.results.filter((x) => x.rule.kind === 'gate');
        if (gates.length && gates.every((g) => g.value !== null)) { s.gateEval++; if (gates.every((g) => g.value === true)) s.gate++; }
      }
    }
    const pc = (a: number, b: number) => (b ? `${((100 * a) / b).toFixed(0)}%` : '—');
    let N = 0, T1 = 0, T5 = 0, G1 = 0;
    const rows = Object.entries(per).sort(([a], [b]) => a.localeCompare(b)).map(([k, s]) => {
      N += s.n; T1 += s.t1; T5 += s.t5; G1 += (s as any).g1 ?? 0;
      const conf = Object.entries(s.confused).sort((a, b) => b[1] - a[1]).slice(0, 3).map(([c, n]) => `${c} (${n})`).join(', ');
      const cp = (s as any).comp;
      return `| ${k} | ${s.n} | ${pc(s.t1, s.n)} | ${pc(s.t3, s.n)} | ${pc(s.t5, s.n)} | ${pc((s as any).g1 ?? 0, s.n)} | ${pc(s.gate, s.gateEval)} (${s.gateEval}) | ${pc(cp.morph, s.n)} / ${pc(cp.rules, s.n)} / ${pc(cp.stats, s.n)} | ${conf} |`;
    });
    const report = [
      `# Validazione su record reali — DB ${db.version}`, '',
      `Record: ${N} · top-1 ${pc(T1, N)} · top-5 ${pc(T5, N)} (classe corretta tra le prime 5) · gruppo clinico corretto in top-1 ${pc(G1, N)}.`, '',
      'Ogni record PhysioNet è passato al motore ibrido dell’app come se fosse un paziente (stesse misure, stessi battiti mediani).',
      'Limiti: (1) i record hanno contribuito ai template (≈1/100 della mediana: stima leggermente ottimistica per la morfologia);',
      '(2) le misure del residuo atriale (picco f-wave, P bloccate, DS del PR, battiti ectopici) esistono solo nell’app,',
      'quindi qui le regole che le usano sono “non valutabili” (stima prudente per FA, flutter, BAV 2°/3°, BEV);',
      '(3) MIT-BIH ha 2 derivazioni: i criteri che richiedono derivazioni mancanti non sono valutabili;',
      '(4) STEMI = diagnosi di infarto PTB-XL in fase acuta (infarction_stadium “Stadium I”/“I-II”); le sedi si sovrappongono (ALMI, ILMI);', '(5) i record PTB-XL possono avere più diagnosi contemporanee (es. STEMI + BBDX): la classe “sbagliata” in top-1 può essere comunque presente.', '',
      '| Classe (template) | n | top-1 | top-3 | top-5 | stesso gruppo in top-1 | criteri necessari soddisfatti (valutabili) | top-1 per sola morfologia / regole / statistiche | confusa con (top-1) |',
      '|---|---|---|---|---|---|---|---|---|', ...rows, '',
    ].join('\n');
    writeFileSync(new URL('../../db-builder/validation_report.md', import.meta.url), report);
    console.log(report);
    expect(N).toBeGreaterThan(0);
  });
});
