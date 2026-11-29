"""Deterministic signal processing (mirror of app/src/lib/dsp/*.ts).

Conventions
-----------
* Every signal is processed at FS = 250 Hz, in mV.
* Stored templates span PRE samples before the R fiducial and POST after it
  (63 + 1 + 125 = 189 samples, i.e. -252 ms ... +500 ms; R at index 63).
* Delineation uses a wider window (PRE_EXT / POST_EXT) so that long PR and
  long QT can be measured; only the template window is stored.
"""
from __future__ import annotations

from fractions import Fraction

import numpy as np
from scipy import signal as sps
from scipy.ndimage import median_filter

FS = 250
PRE = 63
POST = 125
WIN = PRE + POST + 1
PRE_EXT = 100   # 400 ms
POST_EXT = 175  # 700 ms


def ms(v: float, fs: int = FS) -> int:
    """Milliseconds -> samples (JS Math.round semantics for .5)."""
    return int(np.floor(v * fs / 1000.0 + 0.5))


# ----------------------------------------------------------------- resampling
def resample(x: np.ndarray, fs_in: float, fs_out: int = FS) -> np.ndarray:
    x = np.asarray(x, dtype=np.float64)
    if abs(fs_in - fs_out) < 1e-9:
        return x.copy()
    fr = Fraction(fs_out / fs_in).limit_denominator(1000)
    return sps.resample_poly(x, fr.numerator, fr.denominator, axis=0)


# -------------------------------------------------------------------- filters
def biquad_hp(fc: float, fs: int = FS) -> np.ndarray:
    """2nd-order Butterworth high-pass (identical to the TS RBJ/bilinear one)."""
    return sps.butter(2, fc, btype="highpass", fs=fs, output="sos")


def biquad_lp(fc: float, fs: int = FS) -> np.ndarray:
    return sps.butter(2, fc, btype="lowpass", fs=fs, output="sos")


def remove_baseline(x: np.ndarray, fs: int = FS) -> np.ndarray:
    """Two-stage median filter (200 ms, 600 ms) baseline estimate, subtracted."""
    w1 = ms(200, fs) | 1
    w2 = ms(600, fs) | 1
    b = median_filter(x, size=w1, mode="nearest")
    b = median_filter(b, size=w2, mode="nearest")
    return x - b


def bandpass(x: np.ndarray, lo: float = 0.5, hi: float = 40.0, fs: int = FS) -> np.ndarray:
    if len(x) < 32:
        return np.asarray(x, dtype=np.float64).copy()
    y = sps.sosfiltfilt(biquad_hp(lo, fs), x)
    return sps.sosfiltfilt(biquad_lp(hi, fs), y)


def preprocess(x: np.ndarray, fs: int = FS) -> np.ndarray:
    """Baseline-wander removal + 0.5-40 Hz band-pass, zero-phase (forward-backward).

    The 0.5 Hz zero-phase high-pass IS the baseline removal (a zero-phase
    high-pass <= 0.67 Hz preserves the ST segment, AHA/ACCF/HRS 2007).
    The 200/600 ms median baseline is NOT used: it flattens ST plateaus.
    The odd-extension padding mirrors the TS port (padlen=9)."""
    x = np.asarray(x, dtype=np.float64)
    if len(x) < 32:
        return x.copy()
    pad = min(9, len(x) - 1)
    y = sps.sosfiltfilt(biquad_hp(0.5, fs), x, padlen=pad)
    return sps.sosfiltfilt(biquad_lp(40.0, fs), y, padlen=pad)


# ---------------------------------------------------------------- Pan-Tompkins
def _mwi(sq: np.ndarray, w: int) -> np.ndarray:
    h1 = w // 2
    h2 = w - h1 - 1
    c = np.concatenate([[0.0], np.cumsum(sq)])
    n = len(sq)
    idx = np.arange(n)
    lo = np.clip(idx - h1, 0, n)
    hi = np.clip(idx + h2 + 1, 0, n)
    return (c[hi] - c[lo]) / w


def pan_tompkins(x: np.ndarray, fs: int = FS) -> np.ndarray:
    """Pan & Tompkins (1985) QRS detector with adaptive thresholds,
    search-back and T-wave discrimination. `x` is a preprocessed lead at FS.
    Returns R fiducial indices (max |x| near each detected QRS)."""
    x = np.asarray(x, dtype=np.float64)
    n = len(x)
    if n < fs:
        return np.array([], dtype=int)
    y = sps.sosfiltfilt(biquad_hp(5.0, fs), x)
    y = sps.sosfiltfilt(biquad_lp(15.0, fs), y)
    d = np.zeros(n)
    d[2:-2] = (-y[:-4] - 2 * y[1:-3] + 2 * y[3:-1] + y[4:]) / 8.0
    w = ms(150, fs)
    mwi = _mwi(d * d, w)

    cand = [k for k in range(1, n - 1) if mwi[k] > mwi[k - 1] and mwi[k] >= mwi[k + 1]]
    learn = mwi[: 2 * fs]
    spki = 0.25 * float(learn.max())
    npki = 0.5 * float(learn.mean())
    th1 = npki + 0.25 * (spki - npki)
    refr = ms(200, fs)
    twin = ms(360, fs)
    qrs: list[int] = []

    def slope(k: int) -> float:
        a = max(0, k - w)
        return float(np.max(np.abs(d[a : k + 1]))) if k >= a else 0.0

    for p in cand:
        # search-back for a missed beat
        if len(qrs) >= 2:
            rr = np.diff(qrs[-9:])
            rr_avg = float(np.mean(rr))
            if p - qrs[-1] > 1.66 * rr_avg:
                best = -1
                for q in cand:
                    if q <= qrs[-1] + refr:
                        continue
                    if q >= p - refr:
                        break
                    if mwi[q] > 0.5 * th1 and (best < 0 or mwi[q] > mwi[best]):
                        best = q
                if best >= 0:
                    qrs.append(best)
                    spki = 0.25 * mwi[best] + 0.75 * spki
                    th1 = npki + 0.25 * (spki - npki)
        if qrs and p - qrs[-1] < refr:
            if mwi[p] > mwi[qrs[-1]] and mwi[p] > th1:
                qrs[-1] = p
            continue
        if mwi[p] > th1:
            if qrs and p - qrs[-1] < twin and slope(p) < 0.5 * slope(qrs[-1]):
                npki = 0.125 * mwi[p] + 0.875 * npki
            else:
                qrs.append(p)
                spki = 0.125 * mwi[p] + 0.875 * spki
        else:
            npki = 0.125 * mwi[p] + 0.875 * npki
        th1 = npki + 0.25 * (spki - npki)

    half = ms(75, fs)
    out: list[int] = []
    for k in qrs:
        a, b = max(0, k - half), min(n, k + half + 1)
        r = a + int(np.argmax(np.abs(x[a:b])))
        if out and r - out[-1] < refr:
            if abs(x[r]) > abs(x[out[-1]]):
                out[-1] = r
            continue
        out.append(r)
    return np.array(out, dtype=int)


def refine_peaks(x: np.ndarray, peaks, half: int = 15) -> np.ndarray:
    """Move each fiducial to max |x| within +-half samples (per-lead fiducial)."""
    n = len(x)
    out = []
    for k in peaks:
        a, b = max(0, int(k) - half), min(n, int(k) + half + 1)
        if b <= a:
            continue
        out.append(a + int(np.argmax(np.abs(x[a:b]))))
    return np.array(out, dtype=int)


# ---------------------------------------------------------------- median beat
def _corr(a: np.ndarray, b: np.ndarray) -> float:
    a = a - a.mean()
    b = b - b.mean()
    den = np.sqrt((a * a).sum() * (b * b).sum())
    return float((a * b).sum() / den) if den > 0 else 0.0


def median_beat(x: np.ndarray, peaks, pre: int = PRE_EXT, post: int = POST_EXT,
                min_corr: float = 0.8, lag: int = 4):
    """Representative median beat.

    1. cut windows around each fiducial, 2. preliminary median,
    3. re-align each beat by +-lag samples maximising Pearson r,
    4. reject beats with r < min_corr (ectopics/artefacts), 5. final median.
    Returns (median, kept_peaks, all_beats_matrix) or (None, [], None)."""
    x = np.asarray(x, dtype=np.float64)
    n = len(x)
    pk = [int(k) for k in peaks if k - pre - lag >= 0 and k + post + lag < n]
    if not pk:
        return None, [], None
    S = np.array([x[k - pre : k + post + 1] for k in pk])
    med = np.median(S, axis=0)
    if len(pk) >= 3:
        new = []
        for k in pk:
            best, bc = k, -2.0
            for l in range(-lag, lag + 1):
                c = _corr(x[k + l - pre : k + l + post + 1], med)
                if c > bc + 1e-12:
                    bc, best = c, k + l
            new.append(best)
        pk = new
        S = np.array([x[k - pre : k + post + 1] for k in pk])
        med = np.median(S, axis=0)
        cs = np.array([_corr(s, med) for s in S])
        keep = cs >= min_corr
        if keep.sum() >= 2:
            S = S[keep]
            pk = [k for k, kk in zip(pk, keep) if kk]
            med = np.median(S, axis=0)
    return med, pk, S


def template_window(ext_beat: np.ndarray, baseline: float) -> np.ndarray:
    """Slice the stored template window out of an extended median beat."""
    a = PRE_EXT - PRE
    return ext_beat[a : a + WIN] - baseline


def znorm(v: np.ndarray) -> np.ndarray:
    s = v.std()
    return (v - v.mean()) / s if s > 1e-9 else v * 0.0


def rr_stats(peaks, fs: int = FS) -> dict:
    p = np.asarray(peaks, dtype=np.float64)
    if len(p) < 3:
        return {}
    rr = np.diff(p) * 1000.0 / fs
    m = float(rr.mean())
    out = {
        "rr_mean": m,
        "hr": 60000.0 / m,
        "sdnn": float(rr.std()),
        "rmssd": float(np.sqrt(np.mean(np.diff(rr) ** 2))) if len(rr) > 1 else 0.0,
        "rr_cv": float(rr.std() / m),
        "rr_irr": float(np.median(np.abs(np.diff(rr))) / m) if len(rr) > 1 else 0.0,
        "rr_pause": float(rr.max() / np.median(rr)),
    }
    return out
