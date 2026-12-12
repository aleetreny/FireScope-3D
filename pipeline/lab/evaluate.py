"""Paired evaluation, verification bounds and activation-level split calibration."""

import math
from collections import defaultdict

import numpy as np

from .common import SITE, digest, dump, read
from .models import GRID, NAMES, PRED, fingerprint, grid


def paired(a, b, y, known):
    a, b = a.astype(float), b.astype(float)
    delta0 = a * a - b * b
    delta1 = delta0 - 2 * (a - b)
    delta = np.where(y, delta1, delta0)
    lo = np.where(known, delta, np.minimum(delta0, delta1))
    hi = np.where(known, delta, np.maximum(delta0, delta1))
    return dict(observed=float(delta[known].mean()), lower=float(lo.mean()), upper=float(hi.mean()))


def brier(p, y, valid):
    if not np.any(valid):
        return None
    return float(np.mean((p[valid].astype(float) - y[valid]) ** 2))


def evaluate(row):
    if row["status"] != "issued":
        return row
    with np.load(PRED / row["file"]) as data:
        if fingerprint(data) != row["sha256"]:
            raise ValueError("Modified prediction")
        domain = data["domain"]
        probabilities = data["probabilities"]
        distance = data["distance"]
        late = data.get("delayed")
    seen, scar, _ = grid(row["origin"], row["target"])
    mask, y = seen[domain], scar[domain]
    if not mask.any():
        return dict(row, status="no common support")
    fresh = mask & ~probabilities[0].astype(bool)
    scores = {}
    for name, p in zip(NAMES, probabilities):
        pred = p >= 0.5
        union = int(((pred | y) & mask).sum())
        scores[name] = dict(
            brier=brier(p, y, mask),
            growthBrier=brier(p, y, fresh),
            iou=int((pred & y & mask).sum()) / union if union else None,
        )
    comparisons = {
        k: paired(p, probabilities[0], y, mask) for k, p in zip(NAMES[1:], probabilities[1:])
    }
    delay = dict(status="no earlier map" if not row["prior"] else "no earlier mapped cells")
    if late is not None:
        both = late[0] >= 0
        if np.any(both & mask):
            contrast = paired(late[1, both], probabilities[0, both], y[both], mask[both])
            delay = dict(
                status="scored",
                shared=float(both.mean()),
                visible=float(mask[both].mean()),
                timelyPersistence=brier(probabilities[0], y, both & mask),
                timelyTrees=brier(probabilities[2], y, both & mask),
                latePersistence=brier(late[0], y, both & mask),
                lateTrees=brier(late[1], y, both & mask),
                **contrast,
            )
        else:
            delay = dict(status="no common observed area")
    return dict(
        row,
        status="scored",
        visible=float(mask.mean()),
        cells=len(mask),
        known=int(mask.sum()),
        observedBurnOutsideDomain=int((scar & ~domain).sum()),
        newCells=int((y & fresh).sum()),
        outerM=float(distance[mask & y].max(initial=0)),
        scores=scores,
        versusPersistence=comparisons,
        delay=delay,
    )


def units(rows):
    return len({r["activation"] for r in rows})


def mean(rows, *fields):
    groups = defaultdict(list)
    for row in rows:
        obj = row
        for field in fields:
            obj = obj[field]
        if obj is not None:
            groups[row["activation"]].append(obj)
    return float(np.mean([np.mean(v) for v in groups.values()])) if groups else None


def maxima(rows):
    by_event = defaultdict(float)
    for r in rows:
        by_event[r["activation"]] = max(by_event[r["activation"]], r["outerM"])
    return sorted(by_event.values())


def envelope(calibration, test, level):
    rank = math.ceil((len(calibration) + 1) * level)
    if rank > len(calibration) or not test:
        return dict(level=level, rank=rank, status="insufficient activations")
    radius = sorted(calibration)[rank - 1]
    return dict(
        level=level,
        rank=rank,
        status="truncated at 5 km",
        radiusM=radius,
        covered=sum(x <= radius for x in test),
        total=len(test),
    )


def summary(rows, horizon):
    valid = [r for r in rows if r["horizon"] == horizon]
    fit = [r for r in valid if r["status"] == "fit"]
    cal = [r for r in valid if r["status"] == "scored" and r["split"] == "calibrate"]
    test = [r for r in valid if r["status"] == "scored" and r["split"] == "test"]
    delay = [r for r in test if r["delay"]["status"] == "scored"]
    values = lambda name: {
        field: mean(test, "scores", name, field) for field in ["brier", "growthBrier", "iou"]
    }
    bound = lambda name: {
        field: mean(test, "versusPersistence", name, field) for field in ["observed", "lower", "upper"]
    }
    return dict(
        horizon=horizon,
        candidates=len(valid),
        trainPairs=len(fit),
        trainingActivations=units(fit),
        calibrationPairs=len(cal),
        calibrationActivations=units(cal),
        testPairs=len(test),
        testActivations=units(test),
        visible=mean(test, "visible"),
        scores={k: values(k) for k in NAMES},
        versusPersistence={k: bound(k) for k in NAMES[1:]},
        envelopes=[envelope(maxima(cal), maxima(test), a) for a in [0.8, 0.9]],
        delay=dict(
            pairs=len(delay),
            activations=units(delay),
            **{
                k: mean(delay, "delay", k)
                for k in [
                    "shared",
                    "visible",
                    "timelyPersistence",
                    "timelyTrees",
                    "latePersistence",
                    "lateTrees",
                    "observed",
                    "lower",
                    "upper",
                ]
            },
        ),
    )


def main():
    records = [evaluate(r) for r in read(PRED / "manifest.json")]
    result = dict(
        status="Historical evaluation only",
        scope="Mapped change on partially observed CEMS v1 AOIs",
        protocol="docs/LAB_PROTOCOL.md",
        manifestSHA256=digest(PRED / "manifest.json"),
        inventorySHA256=digest(GRID / "inventory.json"),
        summary=[summary(records, h) for h in (12, 24)],
        records=records,
    )
    SITE.mkdir(parents=True, exist_ok=True)
    dump(SITE / "benchmark.json", result)
    for out in result["summary"]:
        print(out)


if __name__ == "__main__":
    main()
