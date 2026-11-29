"""Deterministic clinical criteria (literature based) encoded in a tiny DSL.

The app (app/src/lib/match/rules.ts) evaluates these with three-valued logic:
true / false / not-evaluable (feature missing, e.g. lead not acquired).

Condition  := {"f": feature, "op": op, "v": value, "vf": value_for_female?}
            | {"all": [...]} | {"any": [...]} | {"atleast": n, "of": [...]} | {"not": cond}
op         := ">=", "<=", ">", "<", "between" (v=[lo,hi]), "true", "false"
Rule       := {"id", "it" (label), "w" (weight), "kind": support|gate|exclude|bonus, "c": condition}
              bonus = counts only when satisfied (severity/specificity markers that many true cases lack)

Feature keys: global (hr, pr, qrs, qt, qtc_b, qtc_f, rr_cv, rr_irr, rr_pause,
p_present, p_rate, pr_sd, p_drop, p_lock, f_peak, f_conc, f_ac, f_cl, sokolow, cornell, axis,
ect_frac, ect_qrs) or per-lead "<feat>.<lead>" (j, st60, st80, stslope, r, s,
q, t, tpos, tneg, tbiph, tw, p, prd, term, delta, qrsnet, stS, stT).
Amplitudes mV (1 mm = 0.1 mV at 10 mm/mV), times ms.

References: 4th Universal Definition of MI (2018); ESC 2023 ACS; AHA/ACC/HRS
2009 ECG standardisation; Sgarbossa NEJM 1996; Smith 2012; Wellens/de Zwaan
1982; de Winter NEJM 2008; Brugada consensus 2002/2016 (J-wave); Spodick;
Sokolow-Lyon 1949; Cornell 1985.
"""
from __future__ import annotations

INF = ["II", "III", "aVF"]
LAT = ["I", "aVL", "V5", "V6"]
ANT = ["V1", "V2", "V3", "V4"]
PREC = ["V1", "V2", "V3", "V4", "V5", "V6"]
LIMB = ["I", "II", "III", "aVR", "aVL", "aVF"]
ALL12 = LIMB + PREC


def C(f, op, v=None, vf=None):
    d = {"f": f, "op": op}
    if v is not None:
        d["v"] = v
    if vf is not None:
        d["vf"] = vf
    return d


def ALL(*c):
    return {"all": list(c)}


def ANY(*c):
    return {"any": list(c)}


def ATLEAST(n, cs):
    return {"atleast": n, "of": list(cs)}


def NOT(c):
    return {"not": c}


def R(id_, it, c, w=1.0, kind="support"):
    return {"id": id_, "it": it, "w": w, "kind": kind, "c": c}


# Atrial fibrillation (irregular without P) or flutter (periodic F waves): sinus-rhythm classes
# measured on such a tracing are artefacts (PR measured to an f/F wave, "sinus" rate = ventricular rate)
AF_OR_FLUTTER = ANY(ALL(C("rr_irr", ">=", 0.08), C("p_present", "false")), C("f_ac", ">=", 0.8))


def ste(L):
    """ST elevation at J (or J+60) per 4th UDMI thresholds."""
    if L in ("V2", "V3"):
        return ANY(C(f"j.{L}", ">=", 0.2, 0.15), C(f"st60.{L}", ">=", 0.2, 0.15))
    return ANY(C(f"j.{L}", ">=", 0.1), C(f"st60.{L}", ">=", 0.1))


def std(L, thr=-0.05):
    return C(f"st60.{L}", "<=", thr)


# LBBB: the QRS is wide also in the LATERAL leads (>=2 of I, aVL, V5, V6: 94% of PTB-XL LBBB vs
# 22-24% of acute STEMI, whose global QRS is lengthened by the ST elevation merging with the QRS end)
LAT_WIDE = ATLEAST(2, [C(f"qrs.{L}", ">=", 120) for L in ["I", "aVL", "V5", "V6"]])
LBBB_MORPH = ALL(C("qrs", ">=", 120), C("qrsnet.V1", "<", 0), ANY(C("qrsnet.V6", ">", 0), C("qrsnet.I", ">", 0)), LAT_WIDE)
NO_STE_2 = NOT(ATLEAST(2, [ste(L) for L in ALL12]))

RULES: dict[str, list[dict]] = {
    "NORM": [
        R("hr", "FC 50-100 bpm", C("hr", "between", [50, 100])),
        R("p", "Onda P presente", C("p_present", "true")),
        R("pr", "PR 120-200 ms", C("pr", "between", [120, 200])),
        R("qrs", "QRS < 110 ms", C("qrs", "<", 110)),
        R("qtc", "QTc (Bazett) < 450 ms ♂ / < 460 ♀", C("qtc_b", "<", 450, 460)),
        R("reg", "RR regolare (CV < 10%)", C("rr_cv", "<", 0.10), 0.5),
        R("nost", "Assenza di sopraslivellamento ST in ≥2 derivazioni", NO_STE_2),
    ],
    "STACH": [
        R("hr", "FC ≥ 100 bpm", C("hr", ">=", 100), 3, "gate"),
        R("p", "Onda P presente (origine sinusale)", C("p_present", "true"), 2),
        R("qrs", "QRS stretto < 120 ms", C("qrs", "<", 120)),
        R("lt", "FC < 160 bpm (oltre: considerare TPSV/flutter)", C("hr", "<", 160), 0.5),
        R("afl", "Attività atriale da FA/flutter", AF_OR_FLUTTER, 1, "exclude"),
    ],
    "SBRAD": [
        R("hr", "FC < 60 bpm", C("hr", "<", 60), 3, "gate"),
        R("p", "Onda P presente", C("p_present", "true"), 2),
        R("pr", "PR ≤ 200 ms", C("pr", "<=", 200), 0.5),
        R("reg", "RR regolare", C("rr_cv", "<", 0.12), 0.5),
        R("qtc", "QTc Fridericia nei limiti (< 450 ms ♂ / < 460 ♀)", C("qtc_f", "<", 450, 460), 1),
        R("afl", "Attività atriale da FA/flutter", AF_OR_FLUTTER, 1, "exclude"),
    ],
    "STEMI_ANT": [
        R("ste", "Sopraslivellamento ST in ≥2 contigue V1-V4 (V2-V3 ≥2 mm ♂ / ≥1.5 mm ♀, altre ≥1 mm)",
          ATLEAST(2, [ste(L) for L in ANT]), 4),
        R("recip", "Sottoslivellamento reciproco ≥0.5 mm in II/III/aVF", ATLEAST(1, [std(L) for L in INF]), 1),
        R("hyperT", "T ampie (≥ 0.6 mV) in V2-V4", ATLEAST(1, [C(f"tpos.{L}", ">=", 0.6) for L in ["V2", "V3", "V4"]]), 0.5),
        R("narrow", "QRS < 120 ms", C("qrs", "<", 120), 0.5),
        R("lbbb", "Morfologia BBS: STE V1-V3 può essere discordante (usare Sgarbossa)", LBBB_MORPH, 1, "exclude"),
    ],
    "STEMI_INF": [
        R("ste", "Sopraslivellamento ST ≥1 mm in ≥2 tra II, III, aVF", ATLEAST(2, [ste(L) for L in INF]), 4),
        R("recip", "Sottoslivellamento reciproco in aVL/I", ATLEAST(1, [std(L) for L in ["aVL", "I"]]), 2),
        R("narrow", "QRS < 120 ms", C("qrs", "<", 120), 0.5),
        R("lbbb", "Morfologia BBS (usare Sgarbossa)", LBBB_MORPH, 1, "exclude"),
    ],
    "STEMI_LAT": [
        R("ste", "Sopraslivellamento ST ≥1 mm in ≥2 tra I, aVL, V5, V6", ATLEAST(2, [ste(L) for L in LAT]), 4),
        R("recip", "Sottoslivellamento reciproco in II/III/aVF", ATLEAST(1, [std(L) for L in INF]), 2),
        R("narrow", "QRS < 120 ms", C("qrs", "<", 120), 0.5),
        R("lbbb", "Morfologia BBS (usare Sgarbossa)", LBBB_MORPH, 1, "exclude"),
    ],
    "STEMI_POST": [
        R("std", "Sottoslivellamento ST orizzontale ≥0.5 mm in ≥2 tra V1-V3", ATLEAST(2, [std(L) for L in ["V1", "V2", "V3"]]), 3),
        R("rv2", "R dominante in V2 (R/S > 1)", C("qrsnet.V2", ">", 0), 1),
        R("tup", "T positive in V1-V3", ATLEAST(1, [C(f"t.{L}", ">", 0.1) for L in ["V1", "V2", "V3"]]), 1),
        R("v79", "STE ≥0.5 mm in V7-V9 (se acquisite)", ATLEAST(1, [C(f"st60.{L}", ">=", 0.05) for L in ["V7", "V8", "V9"]]), 3),
        R("inf", "Associato STE inferiore", ATLEAST(2, [ste(L) for L in INF]), 1),
        R("antste", "STE in V1-V3 (non posteriore isolato)", ATLEAST(2, [ste(L) for L in ["V1", "V2", "V3"]]), 1, "exclude"),
    ],
    "WELLENS_A": [
        R("biph", "T bifasiche (+/−) in V2 e/o V3", ANY(C("tbiph.V2", "true"), C("tbiph.V3", "true")), 4, "gate"),
        R("st", "ST isoelettrico o < 1 mm in V2-V3", ALL(C("st60.V2", "<", 0.1), C("st60.V3", "<", 0.1)), 1),
        R("rprog", "R conservate in V2-V3 (no onde Q)", ALL(C("r.V2", ">=", 0.1), C("r.V3", ">=", 0.15)), 1),
        R("wide", "QRS ≥ 120 ms (alterazioni secondarie)", C("qrs", ">=", 120), 1, "exclude"),
    ],
    "WELLENS_B": [
        R("tinv", "T negative profonde e simmetriche (≤ −2 mm) in ≥2 tra V2-V4",
          ATLEAST(2, [C(f"t.{L}", "<=", -0.2) for L in ["V2", "V3", "V4"]]), 4, "gate"),
        R("st", "ST isoelettrico o < 1 mm in V2-V3", ALL(C("st60.V2", "<", 0.1), C("st60.V3", "<", 0.1)), 1),
        R("rprog", "R conservate in V2-V3 (no onde Q)", ALL(C("r.V2", ">=", 0.1), C("r.V3", ">=", 0.15)), 1),
        R("wide", "QRS ≥ 120 ms (alterazioni secondarie)", C("qrs", ">=", 120), 1, "exclude"),
        R("lvh", "Sokolow ≥ 3.5 mV (strain da IVS)", C("sokolow", ">=", 3.5), 1, "exclude"),
    ],
    "DE_WINTER": [
        R("upst", "Sottoslivellamento ascendente ≥1 mm al punto J con T alte e simmetriche (≥2 tra V1-V6)",
          ATLEAST(2, [ALL(C(f"j.{L}", "<=", -0.1), C(f"stslope.{L}", ">", 0), C(f"tpos.{L}", ">=", 0.5)) for L in PREC]), 4, "gate"),
        R("avr", "STE 0.5-2 mm in aVR", C("st60.aVR", "between", [0.05, 0.2]), 1),
        R("noste", "Assenza di STE nelle precordiali", NOT(ATLEAST(2, [ste(L) for L in PREC])), 1),
        R("wide", "QRS ≥ 120 ms", C("qrs", ">=", 120), 1, "exclude"),
    ],
    "SGARBOSSA": [
        R("lbbb", "Morfologia BBS: QRS ≥120 ms, V1 negativo, I/V6 positivi", LBBB_MORPH, 2, "gate"),
        R("conc_ste", "STE concordante ≥1 mm in derivazione con QRS positivo (5 punti)",
          ANY(*[ALL(C(f"qrsnet.{L}", ">", 0), C(f"st60.{L}", ">=", 0.1)) for L in ALL12]), 5),
        R("conc_std", "ST sottoslivellato concordante ≥1 mm in V1-V3 (3 punti)",
          ANY(*[ALL(C(f"qrsnet.{L}", "<", 0), C(f"st60.{L}", "<=", -0.1)) for L in ["V1", "V2", "V3"]]), 3),
        R("smith", "Smith: STE discordante con rapporto ST/S ≤ −0.25",
          ANY(*[C(f"stS.{L}", "<=", -0.25) for L in ALL12]), 3),
        R("disc5", "STE discordante ≥5 mm (Sgarbossa originale, 2 punti)",
          ANY(*[ALL(C(f"qrsnet.{L}", "<", 0), C(f"st60.{L}", ">=", 0.5)) for L in ALL12]), 1),
    ],
    "BRUGADA_1": [
        # Consensus: J >= 2 mm. Validated on Brugada-HUCA (standard V1/V2 position, 0.5-40 Hz):
        # J >= 1.5 mm + descending ST in V1/V2 in 31/34 records vs 2/100 NORM, 3/106 RBBB.
        R("coved", "V1/V2: J ≥1.5 mm, ST discendente (coved) e T negativa",
          ANY(*[ALL(C(f"j.{L}", ">=", 0.15), C(f"stslope.{L}", "<", 0), C(f"t.{L}", "<", 0)) for L in ["V1", "V2"]]), 4, "gate"),
        R("j2", "J ≥ 2 mm in V1/V2 (soglia di consenso)", ANY(C("j.V1", ">=", 0.2), C("j.V2", ">=", 0.2)), 1),
        R("rprime", "Deflessione terminale positiva in V1 (pseudo-r')", C("term.V1", ">", 0), 1),
        R("qrsn", "QRS < 120 ms (assenza di BBDX completo)", C("qrs", "<", 120), 0.5),
    ],
    "BRUGADA_2": [
        R("saddle", "V1/V2: J ≥1.5 mm, ST ≥0.5 mm a sella e T positiva",
          ANY(*[ALL(C(f"j.{L}", ">=", 0.15), C(f"st80.{L}", ">=", 0.05), C(f"stslope.{L}", "<", 0), C(f"tpos.{L}", ">=", 0.1))
                for L in ["V1", "V2"]]), 4, "gate"),
        R("j2", "J ≥ 2 mm in V1/V2 (soglia di consenso)", ANY(C("j.V1", ">=", 0.2), C("j.V2", ">=", 0.2)), 1),
        R("rprime", "Deflessione terminale positiva in V1", C("term.V1", ">", 0), 1),
        R("qrsn", "QRS < 120 ms", C("qrs", "<", 120), 0.5),
    ],
    "LQT": [
        # Fridericia: less rate-dependent than Bazett (on PTB-XL/Chapman LQT 76% vs 68% pass,
        # sinus tachycardia 17% vs 33% false positives)
        R("qtcf", "QTc Fridericia ≥ 450 ms ♂ / ≥ 460 ms ♀", C("qtc_f", ">=", 450, 460), 3, "gate"),
        R("qtcb", "QTc Bazett ≥ 470 ms ♂ / ≥ 480 ms ♀", C("qtc_b", ">=", 470, 480), 2, "bonus"),
        R("qtc500", "QTc ≥ 500 ms (alto rischio torsione di punta)", C("qtc_b", ">=", 500), 2, "bonus"),
        # QTc is not interpretable when QRS is wide, in AF/flutter (T end hidden by f/F waves)
        # or at high rates; on real records these were the main sources of false long-QT matches
        R("wide", "QRS ≥ 120 ms (QT allungato dal QRS largo: valutare JT)", C("qrs", ">=", 120), 1, "exclude"),
        R("afl", "FA/flutter (fine T mascherata dalle onde f/F)", AF_OR_FLUTTER, 1, "exclude"),
        R("tachy", "FC ≥ 110 bpm (QTc poco affidabile)", C("hr", ">=", 110), 1, "exclude"),
    ],
    # PR is often not short on the median beat (P merges with the delta wave): the slow QRS
    # upstroke (delta index <= 0.2 in >= 3 leads: 57% of PTB-XL WPW vs 0-17% of other classes) also counts.
    "WPW": [
        R("pre", "Preeccitazione: PR < 120 ms oppure onda delta in ≥3 derivazioni",
          ANY(C("pr", "<", 120), ATLEAST(3, [C(f"delta.{L}", "<=", 0.2) for L in ALL12])), 3, "gate"),
        R("delta", "Onda delta (impennata iniziale lenta) in ≥3 derivazioni",
          ATLEAST(3, [C(f"delta.{L}", "<=", 0.2) for L in ALL12]), 3),
        R("pr", "PR corto < 120 ms", C("pr", "<", 120), 2),
        R("qrs", "QRS ≥ 110 ms", C("qrs", ">=", 110), 1),
        R("p", "Ritmo sinusale (P presente)", C("p_present", "true"), 0.5),
    ],
    "LBBB": [
        R("qrs", "QRS ≥ 120 ms", C("qrs", ">=", 120), 3, "gate"),
        R("v1", "V1 QS/rS (prevalentemente negativo)", ALL(C("qrsnet.V1", "<", 0), C("term.V1", "<", 0)), 2),
        R("lat", "R ampia in I/V6", ANY(C("qrsnet.I", ">", 0), C("qrsnet.V6", ">", 0)), 2),
        R("latw", "QRS largo (≥120 ms) anche in ≥2 tra I, aVL, V5, V6", LAT_WIDE, 2),
        R("noq", "Assenza di q in I e V6", ALL(C("q.I", "<", 0.05), C("q.V6", "<", 0.05)), 1),
        R("disc", "ST-T discordante in V6", C("t.V6", "<", 0), 1),
    ],
    "RBBB": [
        R("qrs", "QRS ≥ 120 ms", C("qrs", ">=", 120), 3, "gate"),
        R("rsr", "R' terminale in V1 (rsR')", C("term.V1", ">", 0), 3),
        R("s", "S terminale larga in I/V6", ANY(C("term.I", "<", 0), C("term.V6", "<", 0)), 2),
        R("tv1", "T negativa in V1 (secondaria)", C("t.V1", "<", 0), 0.5),
    ],
    "LAFB": [
        # axis from the net QRS area of I/aVF: in [-90,-30] for 82% of PTB-XL LAFB, 2% of NORM
        R("lad", "Deviazione assiale sinistra (asse tra −30° e −90°)", C("axis", "between", [-90, -30]), 3, "gate"),
        R("axis", "Asse QRS tra −45° e −90° (criterio classico)", C("axis", "between", [-90, -45]), 2),
        R("qrs", "QRS < 120 ms", C("qrs", "<", 120), 1),
        R("qr", "qR in aVL", ALL(C("q.aVL", ">", 0.02), C("qrsnet.aVL", ">", 0)), 1),
        R("rs", "rS in II/III/aVF", ATLEAST(2, [C(f"qrsnet.{L}", "<", 0) for L in INF]), 1),
    ],
    "AVB1": [
        R("pr", "PR > 200 ms", C("pr", ">", 200), 4, "gate"),
        R("p", "Ogni P condotta (nessuna P bloccata)", C("p_drop", "<", 0.05), 1),
        R("hr", "FC 40-100 bpm", C("hr", "between", [40, 100]), 0.5),
        R("afl", "Attività atriale da FA/flutter (PR misurato su onde f/F)", AF_OR_FLUTTER, 1, "exclude"),
    ],
    # p_lock = beat-to-beat similarity of the 300 ms before QRS onset: 0.9-1.0 in sinus rhythm
    # (also with long PR), < 0.8 when P waves are not tied to the QRS. On real records:
    # < 0.8 in 52% of 2nd and 70% of 3rd degree AV block vs 1-3% of NORM/SBRAD/STACH/AVB1.
    "AVB2": [
        R("drop", "Onde P non agganciate al QRS (aggancio P–QRS < 0.8), non da FA/flutter",
          ALL(C("p_lock", "<", 0.8), NOT(AF_OR_FLUTTER)), 3, "gate"),
        R("irr", "RR irregolare o pausa ≥ 1.5× (battiti non condotti)",
          ANY(C("rr_irr", ">=", 0.08), C("rr_pause", ">=", 1.5)), 2),
        R("p", "Onde P presenti", C("p_present", "true"), 1),
        R("hr", "FC < 100 bpm", C("hr", "<", 100), 1),
        R("pd", "P bloccate visibili nelle pause", C("p_drop", ">=", 0.05), 1, "bonus"),
        R("pause", "Pausa RR ≥ 1.6× l'RR mediano", C("rr_pause", ">=", 1.6), 1, "bonus"),
        R("narrow", "QRS < 120 ms (Mobitz I più probabile)", C("qrs", "<", 120), 0.5),
        R("tachy", "FC ≥ 130 bpm (più probabile tachicardia atriale/flutter)", C("hr", ">=", 130), 1, "exclude"),
    ],
    "AVB3": [
        R("diss", "Dissociazione AV: P non agganciate al QRS (aggancio < 0.8) con ritmo ventricolare regolare",
          ALL(C("p_lock", "<", 0.8), C("rr_irr", "<", 0.08)), 3, "gate"),
        R("hr", "FC ventricolare < 60 bpm (ritmo di scappamento)", C("hr", "<", 60), 2),
        R("hr45", "FC ventricolare < 45 bpm", C("hr", "<", 45), 1, "bonus"),
        R("prsd", "PR molto variabile (DS ≥ 40 ms)", C("pr_sd", ">=", 40), 2, "bonus"),
        R("afl", "FA/flutter (attività atriale non organizzata in onde P)", AF_OR_FLUTTER, 1, "exclude"),
    ],
    "AFIB": [
        R("irr", "RR irregolarmente irregolare (ΔRR mediano ≥ 8%)", C("rr_irr", ">=", 0.08), 3, "gate"),
        R("cv", "CV RR ≥ 10%", C("rr_cv", ">=", 0.10), 1),
        R("nop", "Assenza di onde P organizzate", C("p_present", "false"), 3),
        R("fw", "Attività atriale residua 4-9 Hz, spettro disperso",
          ALL(C("f_peak", "between", [4, 9]), C("f_conc", "<", 0.35)), 1),
    ],
    "AFLT": [
        # periodicity of the QRS-T-cancelled residual: c(cycle) - c(cycle/2), cycle 160-350 ms.
        # >= 0.6 in 70% of real flutter vs 19-21% of AF/PSVT and <= 15% of the other rhythms
        R("fac", "Onde F periodiche (ciclo atriale 160-350 ms): indice di periodicità ≥ 0.6",
          C("f_ac", ">=", 0.6), 3, "gate"),
        R("fac8", "Periodicità atriale marcata (indice ≥ 0.8)", C("f_ac", ">=", 0.8), 2, "bonus"),
        R("fw", "Picco spettrale atriale 3.5-6 Hz concentrato",
          ALL(C("f_peak", "between", [3.5, 6]), C("f_conc", ">=", 0.35)), 0.5, "bonus"),
        R("nop", "Assenza di P sinusali", C("p_present", "false"), 1),
        R("hr", "FC 130-160 bpm (conduzione 2:1) o regolare", ANY(C("hr", "between", [130, 160]), C("rr_cv", "<", 0.08)), 1),
        R("narrow", "QRS < 120 ms", C("qrs", "<", 120), 0.5),
    ],
    "SVT": [
        R("hr", "FC ≥ 150 bpm", C("hr", ">=", 150), 3, "gate"),
        R("narrow", "QRS stretto < 120 ms", C("qrs", "<", 120), 2),
        R("reg", "RR molto regolare (CV < 5%)", C("rr_cv", "<", 0.05), 2),
        R("nop", "P non visibile (retrograda/nascosta)", C("p_present", "false"), 1),
    ],
    "VT": [
        R("wide", "QRS largo ≥ 120 ms", C("qrs", ">=", 120), 3, "gate"),
        R("hr", "FC ≥ 120 bpm", C("hr", ">=", 120), 3),
        R("reg", "RR regolare (CV < 10%)", C("rr_cv", "<", 0.10), 1),
        R("nop", "Assenza di P associate", C("p_present", "false"), 1),
        R("vw", "QRS ≥ 140 ms", C("qrs", ">=", 140), 1),
    ],
    "PVC": [
        R("ect", "Battiti ectopici presenti (morfologia diversa dal dominante)", C("ect_frac", ">", 0), 3, "gate"),
        R("wide", "Ectopico a QRS largo ≥ 120 ms", C("ect_qrs", ">=", 120), 2),
    ],
    "HYPERK": [
        R("peakAny", "T appuntite e strette (precordiali ≥10 mm o periferiche ≥5 mm, semiampiezza ≤140 ms)",
          ANY(*[ALL(C(f"tpos.{L}", ">=", 1.0), C(f"tw.{L}", "<=", 140)) for L in ["V2", "V3", "V4"]],
              *[ALL(C(f"tpos.{L}", ">=", 0.5), C(f"tw.{L}", "<=", 140)) for L in ["I", "II", "aVF"]]), 3, "gate"),
        R("peakT", "T alte, appuntite e strette (≥10 mm, semiampiezza ≤140 ms) in V2-V4",
          ATLEAST(1, [ALL(C(f"tpos.{L}", ">=", 1.0), C(f"tw.{L}", "<=", 140)) for L in ["V2", "V3", "V4"]]), 2),
        R("peakTl", "T appuntite (≥5 mm) nelle periferiche",
          ATLEAST(1, [ALL(C(f"tpos.{L}", ">=", 0.5), C(f"tw.{L}", "<=", 140)) for L in ["I", "II", "aVF"]]), 1),
        R("qrs", "QRS allargato ≥ 110 ms", C("qrs", ">=", 110), 1),
        R("p", "P appiattite/assenti", C("p_present", "false"), 1),
        R("pr", "PR > 200 ms", C("pr", ">", 200), 0.5),
        R("brady", "FC < 60 bpm", C("hr", "<", 60), 0.5),
    ],
    "PERICARD": [
        R("diff", "STE concavo diffuso ≥1 mm in ≥4 derivazioni",
          ATLEAST(4, [C(f"st60.{L}", ">=", 0.1) for L in ["I", "II", "aVF", "aVL", "V2", "V3", "V4", "V5", "V6"]]), 3, "gate"),
        R("prd", "Sottoslivellamento del PR in ≥2 tra II, aVF, V5, V6",
          ATLEAST(2, [C(f"prd.{L}", "<=", -0.05) for L in ["II", "aVF", "V5", "V6"]]), 2),
        R("avr", "aVR: ST sottoslivellato / PR sopraslivellato",
          ANY(C("st60.aVR", "<=", -0.05), C("prd.aVR", ">=", 0.05)), 1),
        R("stt", "Rapporto ST/T in V6 ≥ 0.25", C("stT.V6", ">=", 0.25), 1),
        R("recip", "Sottoslivellamenti reciproci (esclusi aVR, V1) → più probabile STEMI",
          ATLEAST(2, [C(f"st60.{L}", "<=", -0.1) for L in ["I", "II", "III", "aVL", "aVF", "V2", "V3", "V4", "V5", "V6"]]), 1, "exclude"),
        R("tachy", "FC > 90 bpm", C("hr", ">", 90), 0.5),
    ],
    "LVH": [
        R("sok", "Sokolow-Lyon SV1 + RV5/V6 ≥ 3.5 mV", C("sokolow", ">=", 3.5), 3),
        R("corn", "Cornell RaVL + SV3 > 2.8 mV ♂ / > 2.0 mV ♀", C("cornell", ">", 2.8, 2.0), 3),
        R("ravl", "R in aVL ≥ 1.1 mV", C("r.aVL", ">=", 1.1), 1),
        R("strain", "Strain: ST sottoslivellato + T negativa in V5/V6",
          ANY(*[ALL(C(f"st60.{L}", "<=", -0.05), C(f"t.{L}", "<", 0)) for L in ["V5", "V6"]]), 1),
    ],
}
