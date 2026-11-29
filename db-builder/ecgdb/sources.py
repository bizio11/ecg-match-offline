"""Loaders for the real PhysioNet datasets (PTB-XL, MIT-BIH, Brugada-HUCA, ecg-arrhythmia).

Downloads go through `wfdb` (dl_files / dl_database); if that fails, the same
files are fetched from the version-pinned PhysioNet URL. Already present files
are never downloaded twice, so the build is resumable.
"""
from __future__ import annotations

import ast
import json
import time
from concurrent.futures import ThreadPoolExecutor
import logging
import urllib.request
from pathlib import Path

import numpy as np
import pandas as pd
import wfdb
from tqdm import tqdm

from .classes import LEADS12
from .atrial import rhythm_atrial
from .delineate import delineate, global_features
from .dsp import FS, median_beat, ms, pan_tompkins, preprocess, refine_peaks, resample, rr_stats, template_window

log = logging.getLogger("ecgdb")

PTBXL = ("ptb-xl", "1.0.3")
MITDB = ("mitdb", "1.0.0")
BRUGADA = ("brugada-huca", "2.0.0")  # version wfdb resolves and downloads (latest)

_LEAD_ALIASES = {L.upper(): L for L in LEADS12}
_LEAD_ALIASES.update({"MLII": "II", "ML2": "II", "D1": "I", "D2": "II", "D3": "III"})


def norm_lead(name: str) -> str | None:
    return _LEAD_ALIASES.get(str(name).strip().upper())


def to_mv(sig: np.ndarray, units: list[str]) -> np.ndarray:
    sig = np.array(sig, dtype=np.float64)
    for i, u in enumerate(units):
        u = (u or "mV").strip().lower()
        if u in ("uv", "µv", "μv", "microvolt"):
            sig[:, i] /= 1000.0
        elif u == "v":
            sig[:, i] *= 1000.0
    return sig


# --------------------------------------------------------------------- fetch
def fetch(db: tuple[str, str], rels: list[str], root: Path) -> None:
    """Make sure every relative file of `db` exists below `root`."""
    missing = [r for r in rels if not (root / r).exists() or (root / r).stat().st_size == 0]
    if not missing:
        return
    root.mkdir(parents=True, exist_ok=True)
    try:
        wfdb.dl_files(db[0], str(root), missing, keep_subdirs=True, overwrite=False)
    except Exception as e:  # pragma: no cover - network dependent
        log.warning("wfdb.dl_files failed (%s), falling back to pinned URLs", e)
    still = [r for r in missing if not (root / r).exists() or (root / r).stat().st_size == 0]
    for r in still:
        url = f"https://physionet.org/files/{db[0]}/{db[1]}/{r}"
        dest = root / r
        dest.parent.mkdir(parents=True, exist_ok=True)
        tmp = dest.with_suffix(dest.suffix + ".part")
        log.info("GET %s", url)
        urllib.request.urlretrieve(url, tmp)
        tmp.replace(dest)


def dl_database(db: tuple[str, str], root: Path, marker: str) -> None:
    if (root / marker).exists():
        return
    root.mkdir(parents=True, exist_ok=True)
    log.info("Downloading %s with wfdb.dl_database (one-off)…", db[0])
    wfdb.dl_database(db[0], str(root), keep_subdirs=True, overwrite=False)


# ----------------------------------------------------------- record process
def process_record(leads: dict[str, np.ndarray], peaks=None, rr_ms_hint=None,
                   min_corr: float = 0.8, min_beats: int = 2, atrial: bool = True) -> dict | None:
    """leads: lead -> preprocessed 250 Hz signal (mV). Returns per-lead
    templates (stored window, baseline-corrected), delineation and global
    features, computed exactly like the app does for a patient."""
    if peaks is None:
        order = ["II", "V5", "I", "V2", "V1"] + list(leads)
        pk = np.array([], dtype=int)
        for L in order:
            if L not in leads:
                continue
            pk = pan_tompkins(leads[L])
            st = rr_stats(pk)
            if len(pk) >= 4 and 30 <= st.get("hr", 0) <= 230:
                break
        if len(pk) < 3:
            return None
    else:
        pk = np.asarray(peaks, dtype=int)
    rr = rr_stats(pk)
    rr_ms = rr_ms_hint or rr.get("rr_mean", 800.0)
    templates, feats, nb = {}, {}, {}
    for L, x in leads.items():
        p = refine_peaks(x, pk, half=ms(60))
        med, kept, _ = median_beat(x, p, min_corr=min_corr)
        if med is None or len(kept) < min_beats:
            continue
        f = delineate(med, rr_ms)
        if f is None:
            continue
        templates[L] = template_window(med, f["_bl"])
        feats[L] = f
        nb[L] = len(kept)
    if not templates:
        return None
    g = global_features(feats, rr)
    if atrial:
        g.update(rhythm_atrial(leads))
    return {"templates": templates, "feats": feats, "glob": g, "n_beats": int(max(nb.values()))}


def _read_leads(path: Path) -> dict[str, np.ndarray]:
    sig, fields = wfdb.rdsamp(str(path))
    sig = to_mv(sig, fields.get("units") or ["mV"] * sig.shape[1])
    fs = float(fields["fs"])
    out = {}
    for i, name in enumerate(fields["sig_name"]):
        L = norm_lead(name)
        if L is None or L in out:
            continue
        x = np.nan_to_num(sig[:, i])
        out[L] = preprocess(resample(x, fs, FS))
    return out


# ------------------------------------------------------------------- PTB-XL
class PtbXl:
    def __init__(self, root: Path):
        self.root = root
        fetch(PTBXL, ["ptbxl_database.csv", "scp_statements.csv"], root)
        df = pd.read_csv(root / "ptbxl_database.csv", index_col="ecg_id")
        df["scp_codes"] = df["scp_codes"].apply(ast.literal_eval)
        self.df = df
        scp = pd.read_csv(root / "scp_statements.csv", index_col=0)
        self.rhythm_codes = set(scp.index[scp["rhythm"] == 1.0])

    def select(self, codes, exclude=(), require_rhythm=(), min_lik=100.0,
               rhythm_any_lik=True, max_n=100, stadium=()) -> list[int]:
        """Records with any of `codes` at likelihood >= min_lik.
        PTB-XL stores rhythm statements with likelihood 0 by design, so for
        rhythm codes the likelihood is ignored unless rhythm_any_lik=False."""
        codes, exclude, req = set(codes), set(exclude) | {"PACE"}, set(require_rhythm)

        def ok(d: dict) -> bool:
            if exclude & set(d):
                return False
            if req and not (req & set(d)):
                return False
            for c in codes & set(d):
                if c in self.rhythm_codes and rhythm_any_lik:
                    return True
                if float(d[c]) >= min_lik:
                    return True
            return False

        sel = self.df[self.df["scp_codes"].apply(ok)].copy()
        if stadium:  # infarction stage (acute = "Stadium I" / "Stadium I-II")
            st = set(stadium)
            sel = sel[sel["infarction_stadium1"].isin(st) | sel["infarction_stadium2"].isin(st)]
        # deterministic: human-validated reports first, then by ecg_id
        sel = sel.sort_index(kind="stable")
        sel["_v"] = sel["validated_by_human"].astype(bool)
        sel = sel.sort_values("_v", ascending=False, kind="stable")
        return [int(i) for i in sel.index[:max_n]]

    def files(self, ecg_id: int) -> list[str]:
        base = self.df.loc[ecg_id, "filename_hr"]
        return [base + ".hea", base + ".dat"]

    def download(self, ids: list[int]) -> None:
        rels = [f for i in ids for f in self.files(i)]
        for k in range(0, len(rels), 400):
            fetch(PTBXL, rels[k : k + 400], self.root)

    def process(self, ecg_id: int) -> dict | None:
        try:
            leads = _read_leads(self.root / self.df.loc[ecg_id, "filename_hr"])
            return process_record(leads)
        except Exception as e:
            log.warning("PTB-XL %s skipped: %s", ecg_id, e)
            return None


# ------------------------------------------------------------------ MIT-BIH
BEAT_SYMBOLS = set("NLRBAaJSVrFejnE/fQ?")


def mitdb_contributions(root: Path, wanted: dict[str, dict]) -> dict[str, list[dict]]:
    """For every MIT-BIH record and every template key that uses MIT-BIH,
    build one record-level contribution from annotated beats."""
    dl_database(MITDB, root, "100.hea")
    # wfdb.dl_database does not save the RECORDS index: list the downloaded headers instead
    recs = sorted(p.stem for p in root.glob("*.hea") if p.stem.isdigit())
    out: dict[str, list[dict]] = {k: [] for k in wanted}
    for rec in recs:
        try:
            sig, fields = wfdb.rdsamp(str(root / rec))
            ann = wfdb.rdann(str(root / rec), "atr")
        except Exception as e:
            log.warning("mitdb %s skipped: %s", rec, e)
            continue
        fs = float(fields["fs"])
        sig = to_mv(sig, fields.get("units") or ["mV"] * sig.shape[1])
        leads = {}
        for i, name in enumerate(fields["sig_name"]):
            L = norm_lead(name)
            if L and L not in leads:
                leads[L] = preprocess(resample(np.nan_to_num(sig[:, i]), fs, FS))
        scale = FS / fs
        samples = np.round(ann.sample * scale).astype(int)
        symbols = list(ann.symbol)
        aux = [a.strip("\x00 ").strip() if a else "" for a in ann.aux_note]
        n = len(next(iter(leads.values())))
        # rhythm intervals
        intervals, cur, start = [], None, 0
        for s, sym, a in zip(samples, symbols, aux):
            if sym == "+" and a.startswith("("):
                if cur is not None:
                    intervals.append((cur, start, s))
                cur, start = a, s
        if cur is not None:
            intervals.append((cur, start, n))
        beats = [(s, sym) for s, sym in zip(samples, symbols) if sym in BEAT_SYMBOLS]
        all_beats = np.array([s for s, _ in beats])
        rec_rr = rr_stats(all_beats)
        for key, spec in wanted.items():
            if "mitdb_rhythm" in spec:
                rname = spec["mitdb_rhythm"]
                syms = set(spec["mitdb_rhythm_beats"])
                pk, rr_parts = [], []
                for (r, a, b) in intervals:
                    if r != rname or b - a < 2 * FS:
                        continue
                    seg = [s for s, sym in beats if a <= s < b]
                    if len(seg) >= 3:
                        rr_parts.append(np.diff(seg))
                    pk += [s for s, sym in beats if a <= s < b and sym in syms]
                if len(pk) < 3 or not rr_parts:
                    continue
                rr = np.concatenate(rr_parts) * 1000.0 / FS
                res = process_record(leads, peaks=pk, rr_ms_hint=float(rr.mean()), min_corr=0.7, min_beats=3,
                                     atrial=False)  # 30-min record: mixed rhythms
                if res:
                    m = float(rr.mean())
                    res["glob"].update({
                        "hr": 60000.0 / m, "rr_mean": m, "sdnn": float(rr.std()),
                        "rmssd": float(np.sqrt(np.mean(np.diff(rr) ** 2))) if len(rr) > 1 else 0.0,
                        "rr_cv": float(rr.std() / m),
                        "rr_irr": float(np.median(np.abs(np.diff(rr))) / m) if len(rr) > 1 else 0.0,
                    })
                    res["source"], res["record"] = "mitdb", rec
                    out[key].append(res)
            elif "mitdb_beats" in spec:
                syms = set(spec["mitdb_beats"])
                excl = [(a, b) for (r, a, b) in intervals if r in spec.get("mitdb_exclude_rhythm", [])]
                pk = [s for s, sym in beats if sym in syms and not any(a <= s < b for a, b in excl)]
                if len(pk) < 5:
                    continue
                res = process_record(leads, peaks=pk[:600], rr_ms_hint=rec_rr.get("rr_mean", 800.0),
                                     min_corr=0.7, min_beats=3, atrial=False)
                if res:
                    # global rhythm stats of an ectopic subset are meaningless
                    res["glob"] = {k: v for k, v in res["glob"].items() if k in ("qrs", "qt")}
                    res["source"], res["record"] = "mitdb", rec
                    out[key].append(res)
    return out


# ------------------------------------------------------------- Brugada-HUCA
def brugada_contributions(root: Path, max_n: int) -> list[dict]:
    fetch(BRUGADA, ["metadata.csv"], root)
    meta = pd.read_csv(root / "metadata.csv")
    sel = meta[(meta["brugada"] > 0) & (meta.get("basal_pattern", 1) > 0)]
    ids = sorted(int(i) for i in sel["patient_id"])[:max_n]
    rels = []
    for i in ids:
        rels += [f"files/{i}/{i}.hea", f"files/{i}/{i}.dat"]
    try:
        fetch(BRUGADA, rels, root)
    except Exception as e:  # layout differs -> full download
        log.warning("Brugada-HUCA per-file fetch failed (%s); downloading whole DB", e)
        dl_database(BRUGADA, root, "RECORDS")
    out = []
    heas = {p.stem: p for p in root.rglob("*.hea")}
    for i in ids:
        p = heas.get(str(i))
        if p is None:
            continue
        try:
            res = process_record(_read_leads(p.with_suffix("")))
        except Exception as e:
            log.warning("brugada %s skipped: %s", i, e)
            continue
        if res:
            res["source"], res["record"] = "brugada-huca", str(i)
            out.append(res)
    return out


# ------------------------------------------------- Chapman-Shaoxing / Ningbo
ARRH = ("ecg-arrhythmia", "1.0.0")
_ARRH_URLS = ("https://physionet-open.s3.amazonaws.com/{db}/{ver}/{rel}",
              "https://physionet.org/files/{db}/{ver}/{rel}")


def _arrh_get(rel: str, dest: Path | None = None, tries: int = 3) -> bytes:
    last: Exception | None = None
    for t in range(tries):
        for u in _ARRH_URLS:
            try:
                with urllib.request.urlopen(u.format(db=ARRH[0], ver=ARRH[1], rel=rel), timeout=60) as r:
                    data = r.read()
                if dest is not None:
                    dest.parent.mkdir(parents=True, exist_ok=True)
                    tmp = dest.with_suffix(dest.suffix + ".part")
                    tmp.write_bytes(data)
                    tmp.replace(dest)
                return data
            except Exception as e:  # pragma: no cover - network dependent
                last = e
        time.sleep(1 + 2 * t)
    raise RuntimeError(f"{ARRH[0]}: cannot fetch {rel}: {last}")


def _arrh_dx(rel: str) -> list[str] | None:
    try:
        txt = _arrh_get(rel).decode("utf-8", "replace")
    except Exception:
        return None
    for line in txt.splitlines():
        if line.startswith("#Dx:"):
            return sorted({c.strip() for c in line[4:].split(",") if c.strip()})
    return []


class ArrhythmiaDb:
    """PhysioNet "A large scale 12-lead electrocardiogram database for arrhythmia study"
    (Chapman University, Shaoxing People's Hospital, Ningbo First Hospital), v1.0.0,
    CC BY 4.0. 45,152 ECGs, 12 leads, 500 Hz, 10 s; diagnoses = SNOMED-CT codes in the
    '#Dx:' header line, labelled by a physician and reviewed by a second one.

    Only the headers are read to build a diagnosis index (cached in dx_index.json);
    afterwards only the selected records are downloaded."""

    def __init__(self, root: Path, workers: int = 32):
        self.root = root
        self.workers = workers
        self.index = self._load_index()

    def _load_index(self) -> dict[str, list[str]]:
        p = self.root / "dx_index.json"
        if p.exists():
            return json.loads(p.read_text(encoding="utf-8"))
        self.root.mkdir(parents=True, exist_ok=True)
        sums = _arrh_get("SHA256SUMS.txt").decode()
        heas = sorted(ln.split()[1] for ln in sums.splitlines() if ln.strip().endswith(".hea"))
        log.info("%s: reading %d headers (diagnosis index, one-off)…", ARRH[0], len(heas))
        with ThreadPoolExecutor(self.workers) as ex:
            dx = list(tqdm(ex.map(_arrh_dx, heas), total=len(heas), desc="headers"))
        failed = [h for h, d in zip(heas, dx) if d is None]
        for h in failed:  # deterministic index: every header must be read
            d = _arrh_dx(h)
            if d is None:
                raise RuntimeError(f"{ARRH[0]}: header {h} unavailable, retry later")
            dx[heas.index(h)] = d
        idx = {h[: -len(".hea")]: d for h, d in zip(heas, dx)}
        p.write_text(json.dumps(idx, separators=(",", ":"), sort_keys=True), encoding="utf-8")
        return idx

    def select(self, codes, exclude=(), max_n: int = 100) -> list[str]:
        want, ex = {str(c) for c in codes}, {str(c) for c in exclude}
        return [r for r in sorted(self.index) if want & set(self.index[r]) and not ex & set(self.index[r])][:max_n]

    def download(self, recs: list[str]) -> None:
        rels = [r + e for r in recs for e in (".hea", ".mat") if not (self.root / (r + e)).exists()]
        if rels:
            with ThreadPoolExecutor(min(16, self.workers)) as ex:
                list(tqdm(ex.map(lambda rel: _arrh_get(rel, self.root / rel), rels), total=len(rels), desc=ARRH[0]))

    def process(self, rec: str) -> dict | None:
        try:
            return process_record(_read_leads(self.root / rec))
        except Exception as e:
            log.warning("%s %s skipped: %s", ARRH[0], rec, e)
            return None
