"""Atrial activity on the QRS-T-cancelled residual (1:1 port of app/src/lib/dsp/atrial.ts).

* f-wave spectrum (AF / flutter): dominant frequency 3-10 Hz and its concentration
* P-wave train (AV blocks): atrial rate, beat-to-beat PR variability, non-conducted P
* flutter periodicity (f_ac, f_cl): autocorrelation contrast c(cycle) - c(cycle/2) of the residual
* P-QRS locking (p_lock): beat-to-beat similarity of the 300 ms before QRS onset (AV dissociation)

Used by build_db.py so that the class statistics and the validation on real
records include the same atrial features the app measures on a patient.
"""
from __future__ import annotations

import math

import numpy as np

from .delineate import delineate
from .dsp import FS, PRE_EXT, median_beat, ms, pan_tompkins, rr_stats

ATRIAL_KEYS = ["f_peak", "f_conc", "f_rms", "p_rate", "p_ratio", "pr_sd", "p_drop", "f_ac", "f_cl", "p_lock"]
FLUTTER_LEADS = ["II", "III", "aVF", "V1"]
P_LEADS = ["II", "III", "aVF", "V1", "I"]
RHYTHM_PREF = ["II", "V1", "I", "aVF", "III", "V2", "V5"]


def _jsround(v: float) -> int:
    return int(math.floor(v + 0.5))


def _jssign(v: float) -> float:
    return 1.0 if v > 0 else (-1.0 if v < 0 else 0.0)


def atrial_analysis(x: np.ndarray, peaks, ext: np.ndarray, f: dict, hr: float, fs: int = FS) -> dict:
    x = np.asarray(x, dtype=np.float64)
    n = len(x)
    res = x.copy()
    valid = np.ones(n, dtype=bool)
    a0 = max(0, f["_on"] - ms(8, fs))
    t_end = f["_t_end"]
    a1 = min(len(ext) - 1, _jsround(t_end if np.isfinite(t_end) else f["_off"] + ms(250, fs)) + ms(20, fs))
    tmpl = np.zeros(len(ext))
    taper = ms(16, fs)
    for i in range(a0, a1 + 1):
        w = 1.0
        if i - a0 < taper:
            w = (i - a0) / taper
        elif a1 - i < taper:
            w = (a1 - i) / taper
        tmpl[i] = (ext[i] - f["_bl"]) * w
    for r in peaks:
        for i in range(len(tmpl)):
            k = r - PRE_EXT + i
            if 0 <= k < n:
                res[k] -= tmpl[i]
        for k in range(r - ms(60, fs), r + ms(80, fs) + 1):
            if 0 <= k < n:
                valid[k] = False
    for k in range(min(n, ms(200, fs))):
        valid[k] = False
        valid[n - 1 - k] = False
    out: dict = {}
    vals = res[valid]
    if len(vals) < fs:
        return out
    out["f_rms"] = float(math.sqrt(float(np.mean(vals * vals))))

    # spectrum of the residual (blanked samples zeroed, Hann window)
    N = 1
    while N < n:
        N <<= 1
    N = max(N, 4096)
    buf = np.zeros(N)
    mv = float(np.mean(vals))
    i = np.arange(n)
    hann = 0.5 - 0.5 * np.cos((2 * math.pi * i) / (n - 1))
    buf[:n] = np.where(valid, (res - mv) * hann, 0.0)
    P = np.abs(np.fft.rfft(buf)) ** 2
    df = fs / N
    k3, k10 = math.ceil(3 / df), math.floor(10 / df)
    band = P[k3 : k10 + 1]
    kp = k3 + int(np.argmax(band))
    tot = float(band.sum())
    kw = _jsround(0.5 / df)
    pk = float(P[max(k3, kp - kw) : min(k10, kp + kw) + 1].sum())
    out["f_peak"] = kp * df
    out["f_conc"] = pk / tot if tot > 0 else 0.0

    # P-wave train on the residual
    med_v = float(np.median(vals))
    mad = float(np.median(np.abs(vals - med_v)))
    if np.isfinite(f["p"]) and f["p_present"] == 1:
        polarity = _jssign(f["p"]) or 1.0
        p_amp = abs(f["p"])
    else:
        polarity = 1.0 if float(vals.max()) >= -float(vals.min()) else -1.0
        p_amp = 0.08
    thr = max(0.04, 0.5 * p_amp, 4 * 1.4826 * mad)
    refr = ms(200, fs)
    cands: list[int] = []
    for i in range(1, n - 1):
        if not valid[i]:
            continue
        v = polarity * res[i]
        if v > thr and v >= polarity * res[i - 1] and v > polarity * res[i + 1]:
            if cands and i - cands[-1] < refr:
                if v > polarity * res[cands[-1]]:
                    cands[-1] = i
            else:
                cands.append(i)
    valid_sec = len(vals) / fs
    out["p_rate"] = (len(cands) / valid_sec) * 60
    if hr > 0:
        out["p_ratio"] = out["p_rate"] / hr
    on_off = PRE_EXT - f["_on"]
    prs = []
    for r in peaks:
        onset = r - on_off
        best = -1
        for c in cands:
            if onset - ms(450, fs) < c < onset - ms(60, fs):
                best = c
        if best >= 0:
            prs.append(((onset - best) * 1000) / fs)
    if len(prs) >= 3:
        out["pr_sd"] = float(np.std(prs))
    intervals = dropped = 0
    for i in range(1, len(peaks)):
        a, b = peaks[i - 1] + ms(100, fs), peaks[i] - ms(60, fs)
        if b - a < ms(100, fs):
            continue
        intervals += 1
        if sum(1 for c in cands if a < c < b) >= 2:
            dropped += 1
    if intervals >= 2:
        out["p_drop"] = dropped / intervals
    return out


def flutter_ac(x, peaks, ext: np.ndarray, f: dict, rr_ms: float, fs: int = FS):
    """Organised atrial activity (flutter waves): QRS-T cancelled with the median beat scaled
    per beat (least squares, clipped to 0.6-1.4), then the normalised autocorrelation of the
    residual outside the QRS windows. Periodicity index = max over the local maxima of the
    autocorrelation at lags L of 160-350 ms (atrial cycle 170-375/min) of c(L) - c(L/2): a
    periodic F wave correlates at one cycle and anti-correlates at half a cycle. Lags within
    ±12% of the RR are skipped (residual T waves repeat at the RR). Returns (index, cycle ms)."""
    x = np.asarray(x, dtype=np.float64)
    n = len(x)
    res = x.copy()
    valid = np.ones(n, dtype=bool)
    a0 = max(0, f["_on"] - ms(8, fs))
    t_end = f["_t_end"]
    a1 = min(len(ext) - 1, _jsround(t_end if np.isfinite(t_end) else f["_off"] + ms(250, fs)) + ms(20, fs))
    tmpl = np.zeros(len(ext))
    taper = ms(16, fs)
    for i in range(a0, a1 + 1):
        w = 1.0
        if i - a0 < taper:
            w = (i - a0) / taper
        elif a1 - i < taper:
            w = (a1 - i) / taper
        tmpl[i] = (ext[i] - f["_bl"]) * w
    for r in peaks:
        k0 = r - PRE_EXT
        i0, i1 = max(0, -k0), min(len(tmpl), n - k0)
        if i1 > i0:
            t = tmpl[i0:i1]
            d = float(np.dot(t, t))
            al = min(1.4, max(0.6, float(np.dot(x[k0 + i0 : k0 + i1], t)) / d)) if d > 0 else 1.0
            res[k0 + i0 : k0 + i1] -= al * t
        valid[max(0, r - ms(60, fs)) : min(n, r + ms(80, fs) + 1)] = False
    e = min(n, ms(200, fs))
    valid[:e] = False
    valid[n - e :] = False
    if int(valid.sum()) < fs:
        return None
    m = float(res[valid].mean())
    z = np.where(valid, res - m, 0.0)
    v = valid.astype(np.float64)
    lo, hi = ms(160, fs), ms(350, fs)
    c: dict[int, float] = {}
    for L in range(max(1, _jsround(lo / 2)), hi + 2):
        mm = v[:-L] * v[L:]
        if mm.sum() < fs:
            continue
        a, b = z[:-L] * mm, z[L:] * mm
        den = math.sqrt(float(np.dot(a, a)) * float(np.dot(b, b)))
        c[L] = float(np.dot(a, b)) / den if den > 0 else 0.0
    best, best_l = -math.inf, 0
    for L in range(lo, hi + 1):
        if rr_ms > 0 and abs(L * 1000 / fs - rr_ms) < 0.12 * rr_ms:
            continue
        h = _jsround(L / 2)
        if L not in c or (L - 1) not in c or (L + 1) not in c or h not in c:
            continue
        if c[L] < c[L - 1] or c[L] < c[L + 1]:
            continue  # only true periodicity peaks, not the edge of a slow trend
        d = c[L] - c[h]
        if d > best:
            best, best_l = d, L
    if best_l == 0:
        return None
    return best, best_l * 1000 / fs


def p_lock(x, peaks, ext: np.ndarray, f: dict, fs: int = FS):
    """P-QRS locking: median Pearson correlation between each beat's window of the 300 ms
    before QRS onset (P wave + PR segment) and the same window of the median beat. In sinus
    rhythm (any PR) the P wave repeats at a fixed distance from the QRS (0.9-1.0); with AV
    dissociation / non-conducted P waves (2nd-3rd degree AV block) or fibrillation it does not.
    Beats whose window would reach into the previous QRS are skipped."""
    x = np.asarray(x, dtype=np.float64)
    n = len(x)
    w0, w1 = f["_on"] - ms(300, fs), f["_on"] - ms(20, fs)
    if w0 < 0:
        return None
    mw = ext[w0:w1]
    cs = []
    for i, r in enumerate(peaks):
        k0 = r - PRE_EXT
        if k0 + w0 < 0 or k0 + w1 > n:
            continue
        if i > 0 and r - peaks[i - 1] < (PRE_EXT - w0) + ms(60, fs):
            continue
        a = x[k0 + w0 : k0 + w1] - x[k0 + w0 : k0 + w1].mean()
        b = mw - mw.mean()
        den = math.sqrt(float(np.dot(a, a)) * float(np.dot(b, b)))
        cs.append(float(np.dot(a, b)) / den if den > 0 else 0.0)
    if len(cs) < 3:
        return None
    return float(np.percentile(cs, 50))


def _lead_beat(x):
    """Own Pan-Tompkins peaks, RR statistics, median beat and delineation of one lead (as analyzeLead)."""
    pk = pan_tompkins(x)
    rr = rr_stats(pk)
    if not rr:
        return None
    med, _, _ = median_beat(x, pk, min_corr=0.8)
    if med is None:
        return None
    f = delineate(med, rr.get("rr_mean", 800.0))
    if f is None:
        return None
    return [int(p) for p in pk], rr, med, f


def rhythm_atrial(leads: dict[str, np.ndarray]) -> dict:
    """Atrial features on the rhythm lead, exactly as the app computes them
    (own Pan-Tompkins peaks, median beat, delineation). The rhythm lead is the one
    with most R peaks, ties broken by RHYTHM_PREF (same rule as analyze.ts)."""
    best = None
    for L in list(leads):
        pk = pan_tompkins(leads[L])
        if not rr_stats(pk):  # < 3 beats: no RR statistics, not a rhythm lead (as in TS)
            continue
        cand = (L, pk)
        if best is None or len(pk) > len(best[1]) or (
            len(pk) == len(best[1]) and L in RHYTHM_PREF
            and (best[0] not in RHYTHM_PREF or RHYTHM_PREF.index(L) < RHYTHM_PREF.index(best[0]))):
            best = cand
    if best is None:
        return {}
    L, pk = best
    x = leads[L]
    rr = rr_stats(pk)
    med, _, _ = median_beat(x, pk, min_corr=0.8)
    if med is None:
        return {}
    f = delineate(med, rr.get("rr_mean", 800.0))
    if f is None:
        return {}
    a = atrial_analysis(x, [int(p) for p in pk], med, f, rr.get("hr", 0.0))
    # flutter periodicity and P-QRS locking: best over the leads where atrial waves are largest
    # (same rule as analyze.ts)
    fl, pl = None, None
    for Lf in P_LEADS:
        if Lf not in leads:
            continue
        lb = _lead_beat(leads[Lf])
        if lb is None:
            continue
        pf, rf, mf, ff = lb
        if Lf in FLUTTER_LEADS:
            r = flutter_ac(leads[Lf], pf, mf, ff, rf.get("rr_mean", 0.0))
            if r is not None and (fl is None or r[0] > fl[0]):
                fl = r
        v = p_lock(leads[Lf], pf, mf, ff)
        if v is not None and (pl is None or v > pl):
            pl = v
    if fl is not None:
        a["f_ac"], a["f_cl"] = fl
    if pl is not None:
        a["p_lock"] = pl
    return {k: float(v) for k, v in a.items() if k in ATRIAL_KEYS and np.isfinite(v)}
