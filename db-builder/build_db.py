#!/usr/bin/env python3
"""Build the offline reference database for ECG-Match from real PhysioNet data.

    python build_db.py                      # default: 300 records/class
    python build_db.py --max-per-class 200 --workers 8
    python build_db.py --ptbxl-dir D:/ptb-xl-1.0.3   # use a local PTB-XL copy

Output (default ../app/public/data):
    ecg_db.json.gz     templates + class statistics + deterministic criteria
    ecg_db.meta.json   version, sources, per-class coverage
"""
from __future__ import annotations

import argparse
import datetime as dt
import gzip
import hashlib
import json
import logging
import sys
from concurrent.futures import ProcessPoolExecutor
from pathlib import Path

import numpy as np
from tqdm import tqdm

from ecgdb import SCHEMA_VERSION
from ecgdb.atrial import ATRIAL_KEYS
from ecgdb.classes import CLASSES, LEADS12, TEMPLATE_SOURCES
from ecgdb.criteria import RULES
from ecgdb.delineate import STAT_GLOBAL, STAT_LEAD
from ecgdb.dsp import FS, POST, PRE, WIN, znorm
from ecgdb.sources import (ARRH, BRUGADA, MITDB, PTBXL, ArrhythmiaDb, PtbXl, brugada_contributions,
                           mitdb_contributions)

log = logging.getLogger("ecgdb")
HERE = Path(__file__).resolve().parent

_PTB: PtbXl | None = None
_ARR: ArrhythmiaDb | None = None


def _init_worker(root: str) -> None:
    global _PTB
    _PTB = PtbXl(Path(root))


def _work(ecg_id: int):
    assert _PTB is not None
    return ecg_id, _PTB.process(ecg_id)


def _init_arr(root: str) -> None:
    global _ARR
    _ARR = ArrhythmiaDb.__new__(ArrhythmiaDb)  # no index needed to process a record
    _ARR.root = Path(root)


def _work_arr(rec: str):
    assert _ARR is not None
    return rec, _ARR.process(rec)


def pct(v: list[float]) -> list[float] | None:
    v = [float(x) for x in v if x == x and np.isfinite(x)]
    if len(v) < 3:
        return None
    p = np.percentile(v, [10, 25, 50, 75, 90])
    return [round(float(x), 4) for x in p] + [len(v)]


def aggregate(contribs: list[dict]) -> dict:
    """Class template = median across record-level median beats; envelope =
    25th-75th percentile across records. Stored as integer microvolts."""
    leads = {}
    for L in LEADS12:
        arrs = [c["templates"][L] for c in contribs if L in c["templates"]]
        if len(arrs) < 2:
            continue
        S = np.vstack(arrs)
        med = np.median(S, axis=0)
        leads[L] = {
            "n": len(arrs),
            "med": np.round(med * 1000).astype(int).tolist(),
            "p25": np.round(np.percentile(S, 25, axis=0) * 1000).astype(int).tolist(),
            "p75": np.round(np.percentile(S, 75, axis=0) * 1000).astype(int).tolist(),
            "z": np.round(znorm(med) * 1000).astype(int).tolist(),
        }
    stats = {}
    for k in STAT_GLOBAL + ["p_present", "rr_pause", "sokolow", "cornell", "axis"] + ATRIAL_KEYS:
        s = pct([c["glob"].get(k, float("nan")) for c in contribs])
        if s:
            stats[k] = s
    for L in LEADS12:
        for k in STAT_LEAD:
            s = pct([c["feats"][L][k] for c in contribs if L in c["feats"]])
            if s:
                stats[f"{k}.{L}"] = s
    src: dict[str, int] = {}
    for c in contribs:
        src[c["source"]] = src.get(c["source"], 0) + 1
    return {
        "n_records": len(contribs),
        "n_beats": int(sum(c.get("n_beats", 0) for c in contribs)),
        "sources": src,
        "records": sorted(f'{c["source"]}:{c["record"]}' for c in contribs)[:2000],
        "leads": leads,
        "stats": stats,
    }


def main() -> int:
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--out", default=str(HERE.parent / "app" / "public" / "data"))
    ap.add_argument("--cache", default=str(HERE / "cache"))
    ap.add_argument("--ptbxl-dir", default=None, help="existing local PTB-XL 1.0.3 folder")
    ap.add_argument("--max-per-class", type=int, default=300)
    ap.add_argument("--min-likelihood", type=float, default=100.0)
    ap.add_argument("--strict-rhythm-likelihood", action="store_true",
                    help="also require likelihood>=min for rhythm statements (PTB-XL stores 0 for most)")
    ap.add_argument("--skip-mitdb", action="store_true")
    ap.add_argument("--skip-brugada", action="store_true")
    ap.add_argument("--skip-arrhythmia", action="store_true",
                    help="do not use the Chapman-Shaoxing/Ningbo ecg-arrhythmia database")
    ap.add_argument("--workers", type=int, default=4)
    args = ap.parse_args()
    logging.basicConfig(level=logging.INFO, format="%(levelname)s %(message)s")

    cache = Path(args.cache)
    out_dir = Path(args.out)
    out_dir.mkdir(parents=True, exist_ok=True)
    contribs: dict[str, list[dict]] = {k: [] for k in TEMPLATE_SOURCES}

    # ---------------------------------------------------------------- PTB-XL
    ptb_root = Path(args.ptbxl_dir) if args.ptbxl_dir else cache / "ptb-xl"
    ptb = PtbXl(ptb_root)
    selection: dict[str, list[int]] = {}
    for key, spec in TEMPLATE_SOURCES.items():
        if "ptbxl" not in spec:
            continue
        ids = ptb.select(spec["ptbxl"], spec.get("exclude", ()), spec.get("require_rhythm", ()),
                         args.min_likelihood, not args.strict_rhythm_likelihood, args.max_per_class,
                         spec.get("stadium", ()))
        selection[key] = ids
        log.info("PTB-XL %-10s %4d records (%s)", key, len(ids), ",".join(spec["ptbxl"]))
    all_ids = sorted({i for v in selection.values() for i in v})
    log.info("PTB-XL: %d unique records to download/process", len(all_ids))
    ptb.download(all_ids)
    results: dict[int, dict | None] = {}
    with ProcessPoolExecutor(max_workers=args.workers, initializer=_init_worker, initargs=(str(ptb_root),)) as ex:
        for ecg_id, res in tqdm(ex.map(_work, all_ids, chunksize=8), total=len(all_ids), desc="PTB-XL"):
            results[ecg_id] = res
    for key, ids in selection.items():
        for i in ids:
            r = results.get(i)
            if r:
                contribs[key].append({**r, "source": "ptb-xl", "record": str(i)})

    # --------------------------------------------------------------- MIT-BIH
    if not args.skip_mitdb:
        wanted = {k: s for k, s in TEMPLATE_SOURCES.items() if "mitdb_rhythm" in s or "mitdb_beats" in s}
        for key, lst in mitdb_contributions(cache / "mitdb", wanted).items():
            log.info("MIT-BIH %-10s %3d records", key, len(lst))
            contribs[key] += lst

    # ---------------------------------------------------------- Brugada-HUCA
    if not args.skip_brugada:
        try:
            b = brugada_contributions(cache / "brugada-huca", args.max_per_class)
            log.info("Brugada-HUCA: %d records", len(b))
            contribs["BRUGADA"] += b
        except Exception as e:
            log.error("Brugada-HUCA unavailable (%s): Brugada classes stay criteria-only", e)

    # ------------------------------------------ ecg-arrhythmia (rare classes)
    # Fills each class that has an "arrh" mapping up to --max-per-class, after PTB-XL/MIT-BIH.
    arrh_used = False
    if not args.skip_arrhythmia:
        arr = ArrhythmiaDb(cache / "ecg-arrhythmia")
        sel_arr: dict[str, list[str]] = {}
        for key, spec in TEMPLATE_SOURCES.items():
            need = args.max_per_class - len(contribs[key])
            if "arrh" in spec and need > 0:
                sel_arr[key] = arr.select(spec["arrh"]["any"], spec["arrh"].get("exclude", ()), need)
                log.info("ecg-arrhythmia %-10s %4d records (need %d)", key, len(sel_arr[key]), need)
        recs = sorted({r for v in sel_arr.values() for r in v})
        arr.download(recs)
        res_arr: dict[str, dict | None] = {}
        with ProcessPoolExecutor(max_workers=args.workers, initializer=_init_arr, initargs=(str(arr.root),)) as ex:
            for rec, res in tqdm(ex.map(_work_arr, recs, chunksize=8), total=len(recs), desc=ARRH[0]):
                res_arr[rec] = res
        for key, lst in sel_arr.items():
            for r in lst:
                if res_arr.get(r):
                    contribs[key].append({**res_arr[r], "source": ARRH[0], "record": r.rsplit("/", 1)[-1]})
        arrh_used = bool(recs)

    # ------------------------------------------- per-record dump (validation)
    # Not shipped with the app: used by app/scripts/validate-db.ts to measure how well
    # the criteria and the hybrid engine rank the true class on the real records.
    val = []
    for key, lst in contribs.items():
        for c in lst:
            clean = lambda d: {k: round(float(v), 5) for k, v in d.items() if not k.startswith("_") and v == v and np.isfinite(v)}
            val.append({
                "key": key, "source": c["source"], "record": c["record"], "glob": clean(c["glob"]),
                "feats": {L: clean(f) for L, f in c["feats"].items()},
                "templates": {L: np.round(t * 1000).astype(int).tolist() for L, t in c["templates"].items()},
            })
    with gzip.open(cache / "validation_records.json.gz", "wt", encoding="utf-8", compresslevel=6) as fh:
        json.dump(val, fh)
    log.info("validation dump: %d record-level entries -> %s", len(val), cache / "validation_records.json.gz")

    # -------------------------------------------------------------- assemble
    templates = {}
    for key, lst in contribs.items():
        if len(lst) >= 2:
            templates[key] = aggregate(lst)
        else:
            log.warning("template %s: %d records -> not emitted (criteria-only)", key, len(lst))
    classes = []
    for cid, name, group, critical, tkey, focus, match_on in CLASSES:
        classes.append({
            "id": cid, "name": name, "group": group, "critical": critical,
            "template": tkey if tkey in templates else None,
            "focus": focus, "match_on": match_on, "rules": RULES.get(cid, []),
        })
    db = {
        "schema": SCHEMA_VERSION, "fs": FS, "pre": PRE, "post": POST, "win": WIN, "units": "uV",
        "leads": LEADS12,
        "sources": {
            "ptb-xl": {"version": PTBXL[1], "min_likelihood": args.min_likelihood,
                       "rhythm_likelihood_ignored": not args.strict_rhythm_likelihood,
                       "url": f"https://physionet.org/content/ptb-xl/{PTBXL[1]}/"},
            "mitdb": {"version": MITDB[1], "used": not args.skip_mitdb,
                      "url": f"https://physionet.org/content/mitdb/{MITDB[1]}/"},
            "brugada-huca": {"version": BRUGADA[1], "used": "BRUGADA" in templates,
                             "url": f"https://physionet.org/content/brugada-huca/{BRUGADA[1]}/"},
            ARRH[0]: {"version": ARRH[1], "used": arrh_used, "license": "CC BY 4.0",
                      "url": f"https://physionet.org/content/{ARRH[0]}/{ARRH[1]}/"},
        },
        "templates": templates,
        "classes": classes,
    }
    body = json.dumps(db, separators=(",", ":"), sort_keys=True).encode()
    version = hashlib.sha256(body).hexdigest()[:12]
    db["version"] = version
    body = json.dumps(db, separators=(",", ":"), sort_keys=True).encode()
    with open(out_dir / "ecg_db.json.gz", "wb") as fh:
        with gzip.GzipFile(fileobj=fh, mode="wb", compresslevel=9, mtime=0) as gz:
            gz.write(body)
    meta = {
        "version": version, "schema": SCHEMA_VERSION,
        "built_at": dt.datetime.now(dt.timezone.utc).isoformat(timespec="seconds"),
        "bytes_gz": (out_dir / "ecg_db.json.gz").stat().st_size, "bytes_json": len(body),
        "args": {k: v for k, v in vars(args).items() if k not in ("out", "cache", "ptbxl_dir")},
        "coverage": {
            c["id"]: {
                "template": c["template"],
                "n_records": templates[c["template"]]["n_records"] if c["template"] else 0,
                "sources": templates[c["template"]]["sources"] if c["template"] else {},
                "leads": sorted(templates[c["template"]]["leads"]) if c["template"] else [],
                "n_rules": len(c["rules"]),
            } for c in classes
        },
    }
    (out_dir / "ecg_db.meta.json").write_text(json.dumps(meta, indent=2, ensure_ascii=False), encoding="utf-8")
    log.info("Wrote %s (%d KB gz), version %s", out_dir / "ecg_db.json.gz", meta["bytes_gz"] // 1024, version)
    for cid, cov in meta["coverage"].items():
        log.info("  %-11s %-10s n=%-4d leads=%d", cid, cov["template"] or "criteria", cov["n_records"], len(cov["leads"]))
    return 0


if __name__ == "__main__":
    sys.exit(main())
