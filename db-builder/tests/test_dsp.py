"""Algorithm unit tests. The synthetic beats here exist ONLY to test the DSP
code against known ground truth; they never enter the database."""
import sys
from pathlib import Path

import numpy as np

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

from ecgdb.delineate import delineate  # noqa: E402
from ecgdb.dsp import FS, PRE_EXT, median_beat, pan_tompkins, preprocess  # noqa: E402


def g(t, mu, sig, a):
    return a * np.exp(-0.5 * ((t - mu) / sig) ** 2)


def beat(t, st=0.0):
    # P, Q, R, S, T as gaussians (seconds); ST plateau via smooth step
    y = g(t, -0.18, 0.025, 0.15) + g(t, -0.03, 0.008, -0.1) + g(t, 0, 0.01, 1.2) + g(t, 0.03, 0.008, -0.25)
    y += g(t, 0.28, 0.05, 0.3)
    y += st / (1 + np.exp(-(t - 0.045) / 0.004)) * (1 / (1 + np.exp((t - 0.3) / 0.03)))
    return y


def synth(hr=72, dur=10, st=0.0, noise=0.02, seed=1):
    rng = np.random.default_rng(seed)
    n = int(dur * FS)
    t = np.arange(n) / FS
    rr = 60 / hr
    r_times = np.arange(0.6, dur - 0.6, rr)
    x = np.zeros(n)
    for rt in r_times:
        x += beat(t - rt, st)
    x += 0.3 * np.sin(2 * np.pi * 0.2 * t) + noise * rng.standard_normal(n)
    return x, np.round(r_times * FS).astype(int)


def test_pan_tompkins_detects_all_beats():
    x, truth = synth(hr=75)
    pk = pan_tompkins(preprocess(x))
    assert len(pk) == len(truth)
    assert np.max(np.abs(pk - truth)) <= 3


def test_median_and_st_measure():
    x, truth = synth(hr=60, st=0.25)
    y = preprocess(x)
    pk = pan_tompkins(y)
    med, kept, _ = median_beat(y, pk)
    f = delineate(med, 1000.0, PRE_EXT)
    assert f is not None
    assert 60 <= f["qrs"] <= 130
    assert f["st60"] > 0.12
    assert f["p_present"] == 1.0
