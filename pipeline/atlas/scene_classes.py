"""Audit optical land masks by sampling Sentinel-2 SCL at the same cell centres.

Ask for SCL alone. Use odd multiples of the analysis grid so centres coincide,
split windows before the service's 2048 px cap, do not interpolate categories.
Changing only the land mask isolates its effect on the published contrast.
"""

from __future__ import annotations

import argparse
import json
import math
from concurrent.futures import ThreadPoolExecutor

import numpy as np
import rasterio
from rasterio.transform import from_bounds

from . import composite as c

ROOT = c.OUT / "classes"
SIDES = ("before", "after")


def jobs():
    previous = json.loads(c.PREVIOUS.read_text())
    for key, item in previous.items():
        if item["status"] == "measured" and item["collection"] == c.revisit.SENSOR:
            yield key, item, {s: [item[s]] for s in SIDES}, "revisit"
    path = c.OUT / "measurements.json"
    if path.exists():
        for key, item in json.loads(path.read_text()).items():
            if item["status"] == "measured" and item["trials"][-1]["family"] == "MSI":
                yield key, item, item["trials"][-1], "composite"


def windows(spec):
    w, h = spec["width"], spec["height"]
    left, bottom, right, top = spec["box"]
    # Allow for variation in longitude scale across the geographic rectangle.
    max_spacing = max(
        (right - left) * 111320 * math.cos(math.radians(max(0, bottom, -top))) / w,
        (top - bottom) * 111700 / h,
    )
    factor = math.ceil(max_spacing / 19.8) | 1
    step = 2048 // factor
    for y in range(0, h, step):
        for x in range(0, w, step):
            endx, endy = min(x + step, w), min(y + step, h)
            bounds = (
                left + (right - left) * x / w,
                top - (top - bottom) * endy / h,
                left + (right - left) * endx / w,
                top - (top - bottom) * y / h,
            )
            yield (
                (slice(y, endy), slice(x, endx)),
                bounds,
                (endx - x) * factor,
                (endy - y) * factor,
                factor,
            )


def fine_mask(key, spec, scene, offline=True):
    dst = np.full((spec["height"], spec["width"]), 255, dtype="u1")
    folder = ROOT / c.key_for(key)
    if not offline:
        folder.mkdir(parents=True, exist_ok=True)
    records = []
    for target, bounds, w, h, factor in windows(spec):
        url = (
            c.optical.HOST
            + "data/v1/item/crop/"
            + ",".join(map(str, bounds))
            + f"/{w}x{h}.tif?collection=sentinel-2-l2a&item={scene['id']}&assets=SCL&return_mask=false&resampling=nearest"
        )
        path = folder / (c.key_for(url) + ".tif")
        c.optical.get(url, path, offline)
        with rasterio.open(path) as src:
            if (
                src.shape != (h, w)
                or src.count != 1
                or src.crs.to_epsg() != 4326
                or not src.transform.almost_equals(
                    from_bounds(*bounds, w, h), precision=1e-8
                )
            ):
                raise ValueError("Unexpected fine mask geometry")
            values = src.read(1)
            if values.max() > 11 or values.min() < 0:
                raise ValueError("Invalid fine class in " + scene["id"])
            dst[target] = values[factor // 2 :: factor, factor // 2 :: factor]
        records.append(
            {"path": str(path.relative_to(ROOT)), "sha256": c.sha(path), "url": url}
        )
    if (dst == 255).any():
        raise ValueError("Incomplete mask")
    return dst, records


def collect(offline):
    if not (c.OUT / "measurements.json").exists():
        raise ValueError("First run the full composite measurement")
    c.optical.INTERVAL = 0.33
    todo = [
        (key, spec, scene)
        for key, spec, trials, _ in jobs()
        for side in SIDES
        for scene in trials[side]
    ]

    def request(row):
        key, spec, scene = row
        try:
            return fine_mask(key, spec, scene, offline)[1]
        except OSError as e:
            print(key, scene["id"], e, flush=True)
            return []

    with ThreadPoolExecutor(max_workers=4 if not offline else 1) as pool:
        files = []
        for i, records in enumerate(pool.map(request, todo), 1):
            files.append(records)
            if i % 20 == 0:
                print(i, len(todo), flush=True)
    if not all(files):
        raise ValueError("Incomplete SCL audit")
    items = (json.dumps(files, indent=2, sort_keys=True) + "\n").encode()
    report = ROOT / "sources.json"
    if not offline:
        report.write_bytes(items)
    if report.read_bytes() != items:
        raise ValueError("Unexpected scene mask hashes")
    print(len(todo), c.sha(report))


def audit(strict):
    import hashlib

    from .revisit_release import rows_csv

    cases = list(jobs())
    todo = {key for key, _, _, _ in cases}
    selected = todo | {key.partition("@")[0] for key in todo}
    shapes = c.revisit.geometries(
        [r for r in c.revisit.frame() if r["job"] in selected]
    )
    sources = []
    results = []
    checks = {}
    for key, spec, trials, edition in cases:
        original, _, other = key.partition("@")
        target = strict[original]
        if other:
            target = target["alternate"]
        target = (
            target[edition]
            if edition == "revisit"
            else {
                "collection": c.revisit.SENSOR,
                "status": spec["status"],
                "contrast": trials["contrast"],
            }
        )
        if target["collection"] != c.revisit.SENSOR or target["status"] != "measured":
            raise ValueError("Unexpected audit target")
        calculated, masks = c.grid(shapes[key], enlarge=edition == "composite")
        if any(calculated[k] != spec[k] for k in calculated):
            raise ValueError("Misaligned SCL audit")
        bad = changed = 0
        sides = []
        start = len(sources)
        for side in SIDES:
            values = np.full(masks["common"].shape, np.nan)
            for scene in trials[side]:
                path = (
                    c.revisit.OUT / "crops" / c.key_for(key)
                    if edition == "revisit"
                    else c.locate(key, "MSI", scene["id"], values.shape)[0]
                )
                with rasterio.open(path / (scene["id"] + ".tif")) as src:
                    bands = src.read()
                fine, files = fine_mask(key, spec, scene)
                sources.append(files)
                bad += int(np.sum(bands[2] > 11))
                changed += int(
                    np.sum(np.isin(bands[2], [4, 5]) != np.isin(fine, [4, 5]))
                )
                bands[2] = fine
                pixel = c.revisit.sentinel_nbr(bands, scene)
                missing = ~np.isfinite(values)
                values[missing] = pixel[missing]
            sides.append(values)
        common, control = [
            c.optical.zone(masks[z], sides[0] - sides[1]) for z in ("common", "control")
        ]
        x, y = common["median"], control["median"]
        fine = round(x - y, 6) if x is not None and y is not None else None
        target["classAudit"] = {"invalid": bad, "changed": changed, "contrast": fine}
        if edition == "composite":
            checks[original] = (target["classAudit"], common, control)
        digest = hashlib.sha256(
            "".join(e["sha256"] for files in sources[start:] for e in files).encode()
        ).hexdigest()
        results.append(
            {
                "record": original,
                "other_year": bool(other),
                "edition": edition,
                "original_contrast": target["contrast"],
                "fine_contrast": fine,
                "invalid_classes": bad,
                "changed_masks": changed,
                "common_valid": common["valid"],
                "common_total": common["total"],
                "control_valid": control["valid"],
                "control_total": control["total"],
                "mask_sha256": digest,
            }
        )
    if sources != json.loads((ROOT / "sources.json").read_text()):
        raise ValueError("Run scene_classes for the complete edition")
    return rows_csv(results), checks


if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    parser.add_argument("--offline", action="store_true")
    collect(**vars(parser.parse_args()))
