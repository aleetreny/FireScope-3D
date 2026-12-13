"""Measure complementary clear pixels in the unresolved strict footprint pairs.

Freeze eligibility before inspecting the third pass. Composites use a single
spectral family and keep the contributing scene index for both sides of each
valid cell. Negative, partial and unmeasurable results all remain in the audit.
"""

from __future__ import annotations

import argparse
import hashlib
import json
import math
from collections import Counter
from concurrent.futures import ThreadPoolExecutor
from datetime import date

import numpy as np
import rasterio
import shapely as sh
from rasterio.features import rasterize
from rasterio.transform import from_bounds
from scipy.ndimage import distance_transform_edt

from . import optical, revisit
from .overlap import sha
from .strict import COLLECTION, DESIGN, PIN, key_for

PREVIOUS = revisit.OUT / "measurements.json"
PREVIOUS_HASH = "f979dd4ce1fd927208e0b7d3958c06d69f1013be8d2c25f438b5d72ff4189c9e"
OUT = revisit.OUT.parent / "evidence-v5"
LIMIT = 8
FAMILIES = {
    "OLI": ("LC08_", "LC09_"),
    "TM": ("LT05_", "LE07_"),
    "MSI": ("S2A_", "S2B_", "S2C_", "S2D_"),
}


def frame():
    if (
        sha(DESIGN) != PIN
        or sha(revisit.REPORT) != revisit.HASH
        or sha(PREVIOUS) != PREVIOUS_HASH
    ):
        raise ValueError("Unexpected baseline edition")
    first = json.loads(revisit.REPORT.read_text())
    second = json.loads(PREVIOUS.read_text())
    out = []
    for row in json.loads(DESIGN.read_text()):
        key = row["record"]
        a = first[key]
        if a["status"] == "measured" or second[key]["status"] == "measured":
            continue
        out.append(
            {
                **row,
                "first": a["first"],
                "last": a["last"],
                "prior": [a["status"], second[key]["status"]],
            }
        )
    if len(out) != 258 or len({t["record"] for t in out}) != 258:
        raise ValueError("Changed unresolved roster")
    return out


def geometry(tasks):
    keys = {r["record"] for r in tasks}
    rows = {r[0]: r[-2:] for r in optical.load_geometries(DESIGN) if r[0] in keys}
    if set(rows) != keys:
        raise ValueError("Incomplete original geometry join")
    return rows


def grid(wkb, *, enlarge=True):
    g, r = map(sh.from_wkb, wkb)
    box, w, h = optical.bounds(g, r)
    width = (box[2] - box[0]) * 111320 * math.cos(math.radians((box[1] + box[3]) / 2))
    height = (box[3] - box[1]) * 111132
    # Keep a complete 1.5 km exterior ring. Increase the samples for large
    # footprints instead of shrinking the bounds or relaxing the 300 m limit.
    if enlarge:
        w = max(w, math.ceil(width / 250))
        h = max(h, math.ceil(height / 250))
    if max(w, h) > 1024:
        raise ValueError("Grid requires tiling")
    dx, dy = width / w, height / h
    transform = from_bounds(*box, w, h)
    a, b = [
        rasterize(
            [(p, 1)], out_shape=(h, w), transform=transform, dtype="uint8"
        ).astype(bool)
        for p in (g, r)
    ]
    distance = distance_transform_edt(~(a | b), sampling=(dy, dx))
    masks = {
        "common": a & b,
        "control": (distance >= 300) & (distance <= 1500),
        "only_world": a & ~b,
        "only_regional": b & ~a,
    }
    return {
        "box": list(box),
        "width": w,
        "height": h,
        "spacing_m": round(max(dx, dy), 1),
    }, masks


def minimum(valid, masks):
    return min(valid[masks[k]].mean() for k in ("common", "control"))


def eligible_families(year):
    if year < 2013:
        return ["TM"]
    if year == 2013:
        return ["TM", "OLI"]
    return (
        ["OLI"] + (["MSI"] if year >= 2016 else []) + (["TM"] if year <= 2023 else [])
    )


def locations(key, sensor):
    token = key_for(key)
    path = OUT / "crops" / token / sensor
    reused = (
        [revisit.OUT / "crops" / token]
        if sensor == "MSI"
        else [COLLECTION / token, optical.OBS / token, revisit.OUT / "crops" / token]
    )
    return path, reused


def search(task, spec, family, offline):
    path, reused = locations(task["record"], family)
    first, last = map(date.fromisoformat, (task["first"], task["last"]))
    # The V3 and V4 catalogues used the same extent and date interval.
    # A cached V4 catalogue for a recent record is Sentinel-only.
    source = next(
        (
            p
            for p in (reused if family == "MSI" else reused[:2])
            if (p / "items.json").exists()
        ),
        path,
    )
    if not offline and source == path:
        path.mkdir(exist_ok=True, parents=True)
    if family == "MSI":
        return revisit.sentinel_scenes(
            source,
            spec["box"],
            first,
            last,
            offline or source != path,
            min_fraction=0.02,
        )
    items, info = optical.scenes(
        source,
        spec["box"],
        first,
        last,
        offline or source != path,
        FAMILIES[family],
        min_fraction=0.02,
    )
    if any(
        link["rel"] == "next"
        for link in json.loads((source / "items.json").read_text())["links"]
    ):
        raise ValueError("Incomplete Landsat search")
    return items, info


def locate(key, family, name, shape):
    folder, prev = locations(key, family)
    for p in prev:
        if (p / (name + ".tif")).exists() and (
            family != "MSI" or (p / (name + ".xml")).exists()
        ):
            # A previous grid can be coarser for the same footprint and scene.
            # Do not place new samples on an older crop or overwrite the baseline.
            with rasterio.open(p / (name + ".tif")) as src:
                if src.shape == shape:
                    return p, True
    return folder, False


def read(task, spec, family, item, offline):
    folder, existing = locate(
        task["record"], family, item[1], (spec["height"], spec["width"])
    )
    if not existing and not offline:
        folder.mkdir(exist_ok=True, parents=True)
    loader = revisit.sentinel_crop if family == "MSI" else optical.load_crop
    box, w, h = spec["box"], spec["width"], spec["height"]
    return loader(folder, item, box, w, h, from_bounds(*box, w, h), offline or existing)


def append_clear(values, provenance, image, serial):
    """Fill an unknown cell just once. Never select by NBR magnitude."""
    keep = ~np.isfinite(values) & np.isfinite(image)
    values[keep] = image[keep]
    provenance[keep] = serial


def stack(task, spec, masks, family, candidates, before, offline):
    side = []
    failures = []
    values = np.full(masks["common"].shape, np.nan)
    provenance = np.zeros_like(values, dtype="uint8")
    for item in candidates:
        day = item[2].isoformat()
        if not (day < task["first"] if before else day > task["last"]):
            continue
        if len(side) + len(failures) >= LIMIT:
            break
        try:
            img, meta = read(task, spec, family, item, offline)
        except FileNotFoundError:
            raise
        except OSError:
            failures.append(item[1])
            continue
        side.append(meta)
        append_clear(values, provenance, img, len(side))
        if minimum(provenance > 0, masks) >= 0.95:
            break
    return values, provenance, side, failures


def provenance_hash(pre, post):
    return hashlib.sha256(np.stack((pre, post)).tobytes()).hexdigest()


def evaluate(task, wkb, offline):
    if "date_extent" in task["prior"]:
        return {"status": "date_extent", "trials": []}
    spec, masks = grid(wkb)
    if (
        min(masks[k].sum() for k in ("common", "control")) < 20
        or spec["spacing_m"] > 300
    ):
        raise ValueError("Insufficient sampling")
    trials = []
    for family in eligible_families(int(task["first"][:4])):
        items, info = search(task, spec, family, offline)
        a, b = [
            stack(task, spec, masks, family, items, side, offline)
            for side in (True, False)
        ]
        delta = a[0] - b[0]
        zones = {name: optical.zone(mask, delta) for name, mask in masks.items()}
        present = a[2] and b[2]
        x, y = [zones[k]["median"] for k in ("common", "control")]
        status = (
            "measured"
            if x is not None and y is not None
            else "poor_coverage"
            if present
            else "no_scenes"
        )
        trial = {
            "family": family,
            **info,
            "before": a[2],
            "after": b[2],
            "failures": a[3] + b[3],
            "index_sha256": provenance_hash(a[1], b[1]),
            "zones": zones,
            "status": status,
        }
        trials.append(trial)
        if status == "measured":
            trial["contrast"] = round(x - y, 6)
            break
    return {
        **spec,
        "status": "measured"
        if trials[-1]["status"] == "measured"
        else "poor_coverage"
        if any(t["status"] == "poor_coverage" for t in trials)
        else "no_scenes",
        "trials": trials,
    }


def run(offline=False, retry=False):
    tasks = frame()
    design = (json.dumps(tasks, indent=2, sort_keys=True) + "\n").encode()
    file = OUT / "design.json"
    if file.exists() and file.read_bytes() != design:
        raise ValueError("Changed design")
    results = OUT / "results"
    if not offline:
        results.mkdir(exist_ok=True, parents=True)
        file.write_bytes(design)
    if file.read_bytes() != design:
        raise ValueError("Changed design")
    print("Design", sha(file), len(tasks), flush=True)
    shapes = geometry(tasks)
    optical.INTERVAL = 0.27

    def process(task):
        key = task["record"]
        path = results / (key_for(key) + ".json")
        if path.exists() and not offline:
            prev = json.loads(path.read_text())
            if not retry or not any(t["failures"] for t in prev["trials"]):
                return key, prev
        raw = evaluate(task, shapes[key], offline)
        content = json.dumps(raw, sort_keys=True, allow_nan=False)
        if offline:
            if content != path.read_text():
                raise ValueError("Changed composite for " + key)
        else:
            tmp = path.with_suffix(".tmp")
            tmp.write_text(content)
            tmp.replace(path)
        return key, raw

    all_rows = {}
    order = sorted(
        tasks, key=lambda r: ("grid_extent" not in r["prior"], key_for(r["record"]))
    )
    with ThreadPoolExecutor(1 if offline else 5) as pool:
        for i, (key, out) in enumerate(pool.map(process, order), 1):
            all_rows[key] = out
            print(
                i,
                key,
                out["status"],
                sum(len(t["failures"]) for t in out["trials"]),
                flush=True,
            )
    dest = OUT / "measurements.json"
    payload = json.dumps(all_rows, sort_keys=True, indent=2, allow_nan=False) + "\n"
    if offline:
        if payload != dest.read_text():
            raise ValueError("Changed results")
    else:
        dest.write_text(payload)
    print(sha(dest), Counter(r["status"] for r in all_rows.values()))


if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    parser.add_argument("--offline", action="store_true")
    parser.add_argument("--retry", action="store_true")
    run(**vars(parser.parse_args()))
