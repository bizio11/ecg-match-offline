"""Deterministic delineation of a median beat (mirror of app/src/lib/dsp/delineate.ts).

All amplitudes are in mV relative to the PR isoelectric baseline,
all durations in ms.
"""
from __future__ import annotations

import math

import numpy as np

from .dsp import FS, PRE_EXT, ms

NAN = float("nan")

# Features stored as class statistics (must match app/src/lib/match/features.ts)
STAT_GLOBAL = ["hr", "rr_cv", "rr_irr", "sdnn", "rmssd", "pr", "qrs", "qt", "qtc_b", "qtc_f"]
STAT_LEAD = ["j", "st60", "st80", "r", "s", "q", "t", "tpos", "tneg", "p", "qrsnet", "term", "delta", "tw"]


def delineate(b: np.ndarray, rr_ms: float, r: int = PRE_EXT, fs: int = FS) -> dict | None:
    b = np.asarray(b, dtype=np.float64)
    n = len(b)
    if n < r + ms(200, fs):
        return None
    d = np.gradient(b)
    ad = np.abs(d)
    lo = max(1, r - ms(120, fs))
    hi = min(n - 2, r + ms(180, fs))
    m = float(ad[lo : hi + 1].max())
    if m <= 1e-9:
        return None
    sig = np.where(ad[lo : hi + 1] > 0.3 * m)[0] + lo
    first, last = int(sig[0]), int(sig[-1])
    # boundaries need a SUSTAINED low slope (16 ms) so q/s nadirs are crossed
    thr = 0.1 * m
    S = ms(16, fs)

    def quiet_back(i: int) -> bool:
        return all(i - k >= 0 and ad[i - k] < thr for k in range(S))

    def quiet_fwd(i: int) -> bool:
        return all(i + k < n and ad[i + k] < thr for k in range(S))

    on = first
    while on > lo and not quiet_back(on):
        on -= 1
    off = last
    while off < hi and not quiet_fwd(off):
        off += 1

    # isoelectric baseline: flattest 20 ms window within 80 ms before QRS onset
    L = ms(20, fs)
    s0 = max(0, on - ms(80, fs))
    best_s, best_c = -1, math.inf
    for s in range(s0, on - L):
        c = float(ad[s : s + L].sum())
        if c < best_c - 1e-12:
            best_c, best_s = c, s
    bl = float(b[best_s : best_s + L].mean()) if best_s >= 0 else float(b[max(0, on - 2)])

    def at(i: int) -> float:
        return float(b[min(n - 1, max(0, i))] - bl)

    j = at(off)
    st60 = at(off + ms(60, fs))
    st80 = at(off + ms(80, fs))
    seg = b[on : off + 1] - bl
    ir = int(np.argmax(seg))
    r_amp = max(float(seg[ir]), 0.0)
    q_amp = max(float(-seg[:ir].min()), 0.0) if ir > 0 else 0.0
    s_amp = max(float(-seg[ir:].min()), 0.0)
    nt = min(len(seg), ms(40, fs))
    term = float(seg[-nt:].mean())
    nd = min(ms(40, fs), off - on + 1)
    delta = float(ad[on : on + nd].mean() / m)
    qrsnet = r_amp - max(q_amp, s_amp)
    qarea = float(seg.sum()) * 1000.0 / fs  # net QRS area, mV*ms (frontal axis)
    qrs_ms = (off - on) * 1000.0 / fs

    # T wave
    t_lo = off + ms(60, fs)
    t_hi = min(n - 1, r + int(min(0.65 * rr_ms, 600.0) * fs / 1000.0))
    if t_hi <= t_lo + 5:
        t_hi = min(n - 1, t_lo + ms(200, fs))
    t = tpos = tneg = tw = NAN
    tbiph = 0.0
    t_end = NAN
    qt = NAN
    if t_hi > t_lo + 2:
        tseg = b[t_lo : t_hi + 1] - bl
        it = int(np.argmax(np.abs(tseg)))
        t = float(tseg[it])
        tpos = max(float(tseg.max()), 0.0)
        tneg = min(float(tseg.min()), 0.0)
        # Wellens A: +/- T, both lobes >= 1 mm, the negative one terminal and >= 1/3 of the positive
        tbiph = 1.0 if (tpos >= 0.1 and tneg <= -0.1 and -tneg >= tpos / 3
                        and int(np.argmax(tseg)) < int(np.argmin(tseg))) else 0.0
        ip = t_lo + it
        if ip < t_hi:
            dd = d[ip : t_hi + 1]
            k = ip + (int(np.argmin(dd)) if t > 0 else int(np.argmax(dd)))
            sl = float(d[k])
            v = float(b[k] - bl)
            te = k - v / sl if abs(sl) > 1e-9 else float(t_hi)
            t_end = float(min(max(te, ip), t_hi))
        else:
            t_end = float(t_hi)
        qt = (t_end - on) * 1000.0 / fs
        half = abs(t) / 2.0
        a = it
        while a > 0 and abs(tseg[a - 1]) >= half and np.sign(tseg[a - 1]) == np.sign(t):
            a -= 1
        z = it
        while z < len(tseg) - 1 and abs(tseg[z + 1]) >= half and np.sign(tseg[z + 1]) == np.sign(t):
            z += 1
        tw = (z - a + 1) * 1000.0 / fs

    # P wave
    p = pr = prd = NAN
    p_present = NAN
    p_on = -1
    p_hi = on - ms(30, fs)
    p_lo = max(0, on - ms(300, fs), r - int(0.45 * rr_ms * fs / 1000.0))
    if p_hi - p_lo >= ms(40, fs):
        pseg = b[p_lo : p_hi + 1] - bl
        ip = int(np.argmax(np.abs(pseg)))
        p = float(pseg[ip])
        boundary = ip <= 1 or ip >= len(pseg) - 2
        p_present = 1.0 if (abs(p) >= 0.05 and not boundary) else 0.0
        if p_present > 0:
            # onset = where the upslope towards the P peak becomes flat (sustained 12 ms),
            # searched at most 100 ms before the peak: robust to a TP/PR level offset
            pd = np.gradient(pseg) * (1.0 if p > 0 else -1.0)
            a0 = max(0, ip - ms(100, fs))
            k = a0 + int(np.argmax(pd[a0 : ip + 1]))
            pthr = 0.15 * max(float(pd[k]), 1e-9)
            Q = ms(12, fs)
            while k > a0 and not all(k - i >= 0 and pd[k - i] < pthr for i in range(Q)):
                k -= 1
            p_on = p_lo + k
            pr = (on - p_on) * 1000.0 / fs
            if k > ms(20, fs):
                tp = float(pseg[: ms(20, fs)].mean())
                prd = -tp  # PR level (0) minus TP level
    st_s = NAN
    if qrsnet < 0 and s_amp > 0.1:
        st_s = -st60 / s_amp
    st_t = st60 / tpos if (tpos == tpos and tpos > 0.05) else NAN

    return {
        "j": j, "st60": st60, "st80": st80, "r": r_amp, "s": s_amp, "q": q_amp,
        "t": t, "tpos": tpos, "tneg": tneg, "tbiph": tbiph, "tw": tw,
        "p": p, "p_present": p_present, "pr": pr, "prd": prd, "term": term,
        "delta": delta, "qrsnet": qrsnet, "qarea": qarea, "qrs": qrs_ms, "qt": qt,
        "stS": st_s, "stT": st_t, "stslope": st80 - j,
        "_on": on, "_off": off, "_bl": bl, "_t_end": t_end, "_p_on": p_on,
    }


def _nanpct(v, q):
    v = [x for x in v if x == x]
    return float(np.percentile(v, q)) if v else NAN


def global_features(lead_feats: dict[str, dict], rr: dict) -> dict:
    """Combine per-lead delineation into global intervals (mirror of TS)."""
    g: dict[str, float] = {}
    for k in ("hr", "rr_cv", "rr_irr", "sdnn", "rmssd", "rr_pause"):
        if k in rr:
            g[k] = rr[k]
    lf = [f for f in lead_feats.values() if f]
    if not lf:
        return g
    # global QRS: from the early onsets to the late offsets across leads (20th/80th percentile,
    # robust to one noisy lead) - closer to the clinical "earliest onset to latest offset"
    g["qrs"] = (_nanpct([f["_off"] for f in lf], 80) - _nanpct([f["_on"] for f in lf], 20)) * 1000.0 / FS
    g["qt"] = _nanpct([f["qt"] for f in lf], 75)
    pres = [f["p_present"] for f in lf if f["p_present"] == f["p_present"]]
    if pres:
        g["p_present"] = 1.0 if sum(pres) / len(pres) >= 0.5 else 0.0
        prs = [f["pr"] for f in lf if f["p_present"] == 1.0]
        g["pr"] = float(np.median(prs)) if prs else NAN
    rr_mean = rr.get("rr_mean")
    if rr_mean and g["qt"] == g["qt"]:
        s = rr_mean / 1000.0
        g["qtc_b"] = g["qt"] / math.sqrt(s)
        g["qtc_f"] = g["qt"] / s ** (1.0 / 3.0)
    get = lambda L, k: lead_feats.get(L, {}).get(k, NAN) if lead_feats.get(L) else NAN
    s_v1, r_v5, r_v6 = get("V1", "s"), get("V5", "r"), get("V6", "r")
    if s_v1 == s_v1 and (r_v5 == r_v5 or r_v6 == r_v6):
        g["sokolow"] = s_v1 + max(x for x in (r_v5, r_v6) if x == x)
    r_avl, s_v3 = get("aVL", "r"), get("V3", "s")
    if r_avl == r_avl and s_v3 == s_v3:
        g["cornell"] = r_avl + s_v3
    n_i, n_avf = get("I", "qarea"), get("aVF", "qarea")
    if n_i == n_i and n_avf == n_avf:
        g["axis"] = math.degrees(math.atan2(n_avf, n_i))
    return g
