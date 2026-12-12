"""Origin-only predictors. The only function that reads a target is training()."""

import json
import math
from collections import Counter
from hashlib import sha256

import numpy as np
from affine import Affine
from rasterio.warp import reproject
from scipy.ndimage import distance_transform_edt, uniform_filter
from sklearn.ensemble import HistGradientBoostingClassifier
from sklearn.isotonic import IsotonicRegression

from .common import stamp
from .grids import CELL, GRID
from .inventory import delayed

BINS = [0, 120, 240, 480, 1000, 2000, 5000]
NAMES = ["persistence", "radial", "trees"]
PRED = GRID.parent / "issued"


def grid(origin, rid):
    with np.load(GRID / (origin + "__" + rid + ".npz")) as data:
        return data["observed"], data["burn"], json.loads(str(data["layout"]))


def split(row):
    return {"2023": "train", "2024": "train", "2025": "calibrate", "2026": "test"}[
        row["activation"][:4]
    ]


def partition(inv, horizon):
    records = {r["id"]: r for r in inv["records"]}
    inputs = {}
    episodes = {}
    result = []
    for p in inv["pairs"]:
        if p["horizon"] != horizon:
            continue
        o, t = [records[p[k]] for k in ("origin", "target")]
        group = split(o)
        prev = delayed(o, records.values())
        for item in (o, t, prev):
            if item is None:
                continue
            assert not item["excluded"] and item["group"] == p["group"]
            assert split(item) == group == episodes.setdefault(item["code"], group)
            assert split(dict(activation=item["delivered"])) == group
            for image in filter(None, item["inputs"]):
                assert inputs.setdefault(image, group) == group
        assert stamp(o["acquiredEnd"]) <= stamp(o["delivered"]) < stamp(t["acquiredStart"])
        result.append(dict(p, activation=o["code"], split=group, prior=prev["id"] if prev else None))
    return records, result


def features(seen, scar, acquired, issue):
    if not np.any(scar):
        return None
    distance = distance_transform_edt(~scar) * CELL
    domain = seen & (distance <= 5000)
    rr, cc = np.where(domain)
    yr, xr = np.where(scar)
    edges = sum(np.count_nonzero(np.diff(np.pad(scar, 1), axis=d)) for d in (0, 1))
    age = (stamp(issue) - stamp(acquired)).total_seconds() / 3600
    if age < 0:
        raise ValueError("Future observation")
    phase = stamp(issue).hour * math.pi / 12
    fields = [distance[domain], (rr - yr.mean()) * CELL, (cc - xr.mean()) * CELL]
    for window in [5, 21]:
        visible = uniform_filter(seen.astype(float), window, mode="constant")[domain]
        fields.append(uniform_filter(scar.astype(float), window, mode="constant")[domain] / visible)
    for value in [
        math.log1p(len(yr) * CELL**2 / 10000),
        4 * math.pi * len(yr) / edges**2,
        age,
        math.sin(phase),
        math.cos(phase),
    ]:
        fields.append(np.full(len(rr), value))
    return domain, np.column_stack(fields)


def training(pairs, records):
    rng = np.random.default_rng(73)
    samples = []
    diagnostics = []
    for p in pairs:
        if p["split"] != "train":
            continue
        oid = p["origin"]
        o = records[oid]
        seen, scar, _ = grid(oid, oid)
        obs = features(seen, scar, o["acquiredEnd"], o["delivered"])
        if obs is None:
            diagnostics.append(dict(p, status="empty origin"))
            continue
        domain, x = obs
        visible, truth, _ = grid(oid, p["target"])
        eligible = np.flatnonzero(visible[domain])
        if not len(eligible):
            diagnostics.append(dict(p, status="no common support"))
            continue
        use = rng.choice(eligible, min(2000, len(eligible)), replace=False)
        samples.append((p["activation"], x[use], truth[domain][use]))
        diagnostics.append(dict(p, status="fit", cells=len(use)))
    freq = Counter(k for k, x, y in samples)
    X = np.concatenate([x for k, x, y in samples])
    Y = np.concatenate([y for k, x, y in samples])
    weights = np.concatenate([np.full(len(x), 1 / (freq[k] * len(x))) for k, x, y in samples])
    weights /= weights.mean()
    radial = IsotonicRegression(increasing=False, out_of_bounds="clip").fit(
        np.searchsorted(BINS, X[:, 0]), Y.astype(float), sample_weight=weights
    )
    trees = HistGradientBoostingClassifier(
        max_iter=60,
        max_depth=3,
        learning_rate=0.08,
        min_samples_leaf=20,
        early_stopping=False,
        random_state=73,
    ).fit(X, Y, sample_weight=weights)
    return (radial, trees), diagnostics


def prediction(record, issue, models):
    if stamp(record["delivered"]) > stamp(issue):
        raise ValueError("Undelivered origin")
    seen, scar, layout = grid(record["id"], record["id"])
    input_data = features(seen, scar, record["acquiredEnd"], issue)
    if input_data is None:
        return None
    domain, x = input_data
    radial, trees = models
    scores = np.stack(
        [scar[domain], radial.predict(np.searchsorted(BINS, x[:, 0])), trees.predict_proba(x)[:, 1]]
    )
    return domain, x[:, 0].astype("<f4"), scores.astype("<f4"), layout


def align(prior, domain, layout):
    old, _, score, source = prior

    def transform(t):
        return Affine(CELL, 0, t["left"], 0, -CELL, t["top"])

    layers = []
    for field in score[[0, 2]]:
        a = np.full_like(old, -1, dtype="<f4")
        a[old] = field
        out = np.full_like(domain, -1, dtype="<f4")
        reproject(
            a,
            out,
            src_transform=transform(source),
            src_crs=source["crs"],
            src_nodata=-1,
            dst_transform=transform(layout),
            dst_crs=layout["crs"],
            dst_nodata=-1,
        )
        layers.append(out[domain])
    return np.stack(layers)


def fingerprint(arrays):
    h = sha256()
    for key, value in sorted(arrays.items()):
        h.update(str((key, value.dtype.str, value.shape)).encode())
        h.update(value.tobytes())
    return h.hexdigest()


def issue_forecast(o, prior, models):
    pred = prediction(o, o["delivered"], models)
    if pred is None:
        return None
    domain, dist, probs, layout = pred
    arrays = dict(domain=domain, distance=dist, probabilities=probs)
    if prior:
        assert (stamp(o["delivered"]) - stamp(prior["delivered"])).total_seconds() >= 21600
        late = prediction(prior, o["delivered"], models)
        if late is not None:
            arrays["delayed"] = align(late, domain, layout)
    return arrays
