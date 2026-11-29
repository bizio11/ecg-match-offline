"""Writes app/tests/fixtures/parity.json: synthetic TEST-ONLY signals plus the
Python measurements, so app/tests/parity.test.ts can check that the TypeScript
port measures exactly the same things (R peaks, intervals, ST, amplitudes)."""
import json
import sys
from pathlib import Path

import numpy as np

HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE.parent))
sys.path.insert(0, str(HERE))

from ecgdb.sources import process_record  # noqa: E402
from ecgdb.dsp import preprocess  # noqa: E402
from test_dsp import synth  # noqa: E402

CASES = [
    ("normal", dict(hr=72, seed=1)),
    ("ste", dict(hr=64, st=0.3, seed=2)),
    ("tachy", dict(hr=128, seed=3)),
    ("brady_noisy", dict(hr=48, noise=0.05, seed=4)),
]


def clean(v):
    if isinstance(v, float):
        return None if not np.isfinite(v) else v
    return v


out = []
for name, kw in CASES:
    x, _ = synth(**kw)
    x = np.round(x, 6)  # both languages measure exactly the stored input
    y = preprocess(x)
    res = process_record({"II": y})
    f = {k: clean(float(v)) for k, v in res["feats"]["II"].items()}
    g = {k: clean(float(v)) for k, v in res["glob"].items()}
    from ecgdb.dsp import pan_tompkins
    out.append({
        "name": name, "x": [round(float(v), 6) for v in x],
        "pre": [float(v) for v in y[::50]],
        "peaks": [int(p) for p in pan_tompkins(y)],
        "feats": f, "glob": g,
        "template": [float(v) for v in res["templates"]["II"]],
    })
dest = HERE.parents[1] / "app" / "tests" / "fixtures" / "parity.json"
dest.parent.mkdir(parents=True, exist_ok=True)
dest.write_text(json.dumps(out))
print("written", dest)
