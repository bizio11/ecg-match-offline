"""Diagnostic classes and their mapping onto real public datasets.

Template sources
----------------
* PTB-XL (SCP-ECG statements; diagnostic/form statements require
  likelihood == 100, see build_db.py --min-likelihood).
* MIT-BIH Arrhythmia DB (rhythm annotations + beat annotations, 2 leads).
* Brugada-HUCA (12-lead, `brugada == 1` and `basal_pattern == 1`).
* ecg-arrhythmia (Chapman-Shaoxing / Ningbo, 12-lead, SNOMED-CT diagnoses
  reviewed by two physicians): fills the rare classes up to --max-per-class
  after PTB-XL and MIT-BIH.

Classes whose pattern has NO public annotated dataset (Wellens, De Winter,
Sgarbossa, hyperkalaemia, pericarditis) are emitted as criteria-only classes:
they carry deterministic literature criteria and *no* waveform template.
Nothing is ever synthesised.
"""

LEADS12 = ["I", "II", "III", "aVR", "aVL", "aVF", "V1", "V2", "V3", "V4", "V5", "V6"]

ACUTE = ["Stadium I", "Stadium I-II"]

# SNOMED-CT codes of the ecg-arrhythmia database (ConditionNames_SNOMED-CT.csv).
# NB: 164909002 is used there for LBBB *and* left fascicular blocks -> only as exclusion.
SCT = {
    "AFIB": "164889003", "AFL": "164890007", "SVT": "426761007", "AT": "713422000",
    "AVNRT": "233896004", "AVRT": "233897008", "2AVB": "195042002", "2AVB1": "54016002",
    "2AVB2": "28189009", "3AVB": "27885002", "WPW": "74390002", "VPE": "195060002",
    "QTIE": "111975006", "LBBB_OR_FASC": "164909002", "RBBB": "59118001",
}
_AF = [SCT["AFIB"], SCT["AFL"]]

# template_key -> how to collect it
TEMPLATE_SOURCES = {
    "NORM":      {"ptbxl": ["NORM"], "require_rhythm": ["SR"]},
    "STACH":     {"ptbxl": ["STACH"]},
    "SBRAD":     {"ptbxl": ["SBRAD"]},
    # Acute STEMI = myocardial-infarction statements in the ACUTE stage (PTB-XL columns
    # infarction_stadium1/2 = "Stadium I" / "Stadium I-II"). NOT the SCP "INJ*" statements:
    # those are subendocardial injury (in PTB-XL they show T inversion, no more STE than NORM).
    "STEMI_ANT": {"ptbxl": ["ASMI", "AMI", "ALMI"], "stadium": ACUTE, "exclude": ["CLBBB", "PACE"]},
    "STEMI_INF": {"ptbxl": ["IMI", "ILMI", "IPMI", "IPLMI"], "stadium": ACUTE, "exclude": ["CLBBB", "PACE"]},
    "STEMI_LAT": {"ptbxl": ["LMI", "ALMI", "ILMI"], "stadium": ACUTE, "exclude": ["CLBBB", "PACE"]},
    "STEMI_POST": {"ptbxl": ["PMI", "IPMI", "IPLMI"], "exclude": ["CLBBB", "PACE"]},
    "LBBB":      {"ptbxl": ["CLBBB"], "exclude": ["PACE"], "mitdb_beats": ["L"]},
    "RBBB":      {"ptbxl": ["CRBBB"], "exclude": ["PACE"], "mitdb_beats": ["R"]},
    "LAFB":      {"ptbxl": ["LAFB"], "exclude": ["PACE", "CLBBB"]},
    "AFIB":      {"ptbxl": ["AFIB"], "mitdb_rhythm": "(AFIB", "mitdb_rhythm_beats": ["N"]},
    "AFLT":      {"ptbxl": ["AFLT"], "mitdb_rhythm": "(AFL", "mitdb_rhythm_beats": ["N"],
                  "arrh": {"any": [SCT["AFL"]], "exclude": [SCT["AFIB"]]}},
    "SVT":       {"ptbxl": ["PSVT", "SVTAC"], "mitdb_rhythm": "(SVTA",
                  "mitdb_rhythm_beats": ["N", "A", "S", "a", "J", "j"],
                  "arrh": {"any": [SCT[k] for k in ("SVT", "AT", "AVNRT", "AVRT")], "exclude": _AF}},
    "VT":        {"mitdb_rhythm": "(VT", "mitdb_rhythm_beats": ["V"]},
    "AVB1":      {"ptbxl": ["1AVB"], "exclude": ["PACE"]},
    "AVB2":      {"ptbxl": ["2AVB"], "mitdb_rhythm": "(BII", "mitdb_rhythm_beats": ["N"],
                  "arrh": {"any": [SCT[k] for k in ("2AVB", "2AVB1", "2AVB2")], "exclude": _AF + [SCT["3AVB"]]}},
    "AVB3":      {"ptbxl": ["3AVB"], "arrh": {"any": [SCT["3AVB"]], "exclude": _AF}},
    "LQT":       {"ptbxl": ["LNGQT"], "exclude": ["PACE"],
                  "arrh": {"any": [SCT["QTIE"]], "exclude": _AF + [SCT["LBBB_OR_FASC"], SCT["RBBB"]]}},
    "WPW":       {"ptbxl": ["WPW"], "arrh": {"any": [SCT["WPW"], SCT["VPE"]], "exclude": _AF}},
    "LVH":       {"ptbxl": ["LVH"], "exclude": ["PACE", "CLBBB"]},
    "PVC":       {"mitdb_beats": ["V"], "mitdb_exclude_rhythm": ["(VT", "(VFL"]},
    "BRUGADA":   {"brugada_huca": True},
}

# Every class shown to the user. template = key in TEMPLATE_SOURCES or None.
CLASSES = [
    # id,           Italian name,                                          group,     critical, template,    focus leads,            match_on
    ("NORM",        "ECG normale (ritmo sinusale)",                        "base",    False, "NORM",      ["II", "V5"],            "dominant"),
    ("STACH",       "Tachicardia sinusale",                                "ritmo",   False, "STACH",     ["II"],                  "dominant"),
    ("SBRAD",       "Bradicardia sinusale",                                "ritmo",   False, "SBRAD",     ["II"],                  "dominant"),
    ("STEMI_ANT",   "STEMI anteriore / anterosettale",                     "ischemia", True, "STEMI_ANT", ["V1", "V2", "V3", "V4"], "dominant"),
    ("STEMI_INF",   "STEMI inferiore",                                     "ischemia", True, "STEMI_INF", ["II", "III", "aVF"],     "dominant"),
    ("STEMI_LAT",   "STEMI laterale",                                      "ischemia", True, "STEMI_LAT", ["I", "aVL", "V5", "V6"], "dominant"),
    ("STEMI_POST",  "IMA posteriore (inferoposteriore)",                   "ischemia", True, "STEMI_POST", ["V1", "V2", "V3"],      "dominant"),
    ("WELLENS_A",   "Sindrome di Wellens tipo A (T bifasiche V2-V3)",       "ischemia", True, None,        ["V2", "V3"],            "dominant"),
    ("WELLENS_B",   "Sindrome di Wellens tipo B (T negative profonde V2-V3)", "ischemia", True, None,      ["V2", "V3"],            "dominant"),
    ("DE_WINTER",   "Pattern di De Winter",                                "ischemia", True, None,        ["V2", "V3", "V4"],      "dominant"),
    ("SGARBOSSA",   "IMA su BBS (Sgarbossa / Smith-Sgarbossa)",           "ischemia", True, None,        ["V1", "V2", "V3", "V5", "V6"], "dominant"),
    ("BRUGADA_1",   "Brugada tipo 1 (coved)",                              "canalopatie", True, "BRUGADA", ["V1", "V2"],          "dominant"),
    ("BRUGADA_2",   "Brugada tipo 2 (saddleback)",                         "canalopatie", True, "BRUGADA", ["V1", "V2"],          "dominant"),
    ("LQT",         "QT lungo",                                            "canalopatie", True, "LQT",     ["II", "V5"],            "dominant"),
    ("WPW",         "Preeccitazione (WPW)",                                "conduzione", True, "WPW",     ["II", "V1", "V5"],      "dominant"),
    ("LBBB",        "Blocco di branca sinistra (BBS)",                     "conduzione", False, "LBBB",   ["V1", "V6", "I"],       "dominant"),
    ("RBBB",        "Blocco di branca destra (BBDX)",                      "conduzione", False, "RBBB",   ["V1", "I", "V6"],       "dominant"),
    ("LAFB",        "Emiblocco anteriore sinistro",                        "conduzione", False, "LAFB",   ["I", "aVF", "aVL"],     "dominant"),
    ("AVB1",        "BAV 1° grado",                                        "conduzione", False, "AVB1",   ["II"],                  "dominant"),
    ("AVB2",        "BAV 2° grado",                                        "conduzione", True, "AVB2",    ["II"],                  "dominant"),
    ("AVB3",        "BAV 3° grado (completo)",                             "conduzione", True, "AVB3",    ["II"],                  "dominant"),
    ("AFIB",        "Fibrillazione atriale (FA)",                          "ritmo",   True, "AFIB",      ["II", "V1"],            "dominant"),
    ("AFLT",        "Flutter atriale",                                     "ritmo",   True, "AFLT",      ["II", "V1"],            "dominant"),
    ("SVT",         "Tachicardia parossistica sopraventricolare (TPSV)",   "ritmo",   True, "SVT",       ["II"],                  "dominant"),
    ("VT",          "Tachicardia ventricolare (TV)",                       "ritmo",   True, "VT",        ["II", "V1"],            "dominant"),
    ("PVC",         "Extrasistoli ventricolari (BEV)",                     "ritmo",   False, "PVC",      ["II", "V1"],            "ectopic"),
    ("HYPERK",      "Iperkaliemia",                                        "metabolico", True, None,     ["V2", "V3", "V4", "II"], "dominant"),
    ("PERICARD",    "Pericardite acuta",                                   "altro",   True, None,        ["II", "V5", "V6", "aVR"], "dominant"),
    ("LVH",         "Ipertrofia ventricolare sinistra (IVS)",              "altro",   False, "LVH",      ["V1", "V5", "V6", "aVL"], "dominant"),
]
