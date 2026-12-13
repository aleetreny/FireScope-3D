"""Reconstruct the dated mosaics in reverse order and publish the third pass."""

from __future__ import annotations

import json
from collections import Counter
from datetime import date
from urllib.parse import urlencode

import numpy as np
import rasterio
from rasterio.transform import from_bounds

from . import composite as c
from .contrast import pack_preview
from .revisit import LANDSAT, SENSOR
from .revisit_release import pixels, rows_csv
from .strict_release import preview, verify_zones

DESIGN_HASH = "1904a7d5be6bdd9ced97794427e96d252b217ba0d1124016fdd7b75030235ec8"
ZONES = ("common", "control", "only_world", "only_regional")
SIDES = ("before", "after")


def restore(task, trial, side, shape):
    """Last write wins in *reverse* rank order. Zero marks no clear pixel."""
    shots = trial[side]
    indexes = np.zeros(shape, dtype=np.uint8)
    values = np.full(shape, np.nan)
    family = trial["family"]
    collection = SENSOR if family == "MSI" else LANDSAT
    if len(shots) > c.LIMIT or len({s["id"] for s in shots}) != len(shots):
        raise ValueError("Invalid acquisition list")
    for pos in reversed(range(len(shots))):
        scene = shots[pos]
        when = date.fromisoformat(scene["day"])
        lag = (
            date.fromisoformat(task["first"]) - when
            if side == "before"
            else when - date.fromisoformat(task["last"])
        ).days
        if not (
            1 <= lag <= c.optical.WINDOW and scene["id"].startswith(c.FAMILIES[family])
        ):
            raise ValueError("Out-of-window acquisition or mixed family")
        path, _ = c.locate(task["record"], family, scene["id"], shape)
        image = pixels(path, scene, collection)
        if image.shape != shape:
            raise ValueError("Grid mismatch")
        valid = np.isfinite(image)
        values[valid] = image[valid]
        indexes[valid] = pos + 1
    return values, indexes


def reconstruct(task, spec, wkb, trial):
    (pre, a), (post, b) = [
        restore(task, trial, side, (spec["height"], spec["width"])) for side in SIDES
    ]
    if c.provenance_hash(a, b) != trial["index_sha256"]:
        raise ValueError("Source pixel mismatch")
    delta = pre - post
    extent, _ = verify_zones(
        {**spec, **trial["zones"]}, delta, wkb, task["year"], task["event"]
    )
    x, y = [trial["zones"][z]["median"] for z in ZONES[:2]]
    expected = (
        "measured"
        if x is not None and y is not None
        else "poor_coverage"
        if trial["before"] and trial["after"]
        else "no_scenes"
    )
    if expected != trial["status"] or (
        expected == "measured" and round(x - y, 6) != trial["contrast"]
    ):
        raise ValueError("Invalid composite status or contrast")
    return delta, (a, b), extent


def export_grid(task, spec, trial, delta, indices, masks):
    """Pixel-level lineage on the measurement grid, including cloud gaps."""
    path = c.OUT / "science" / (c.key_for(task["record"]) + ".tif")
    path.parent.mkdir(exist_ok=True)
    zone = np.zeros_like(indices[0])
    for code, name in enumerate(ZONES, 1):
        zone[masks[name]] = code
    with rasterio.open(
        path,
        "w",
        driver="GTiff",
        dtype="float32",
        width=spec["width"],
        height=spec["height"],
        transform=from_bounds(*spec["box"], spec["width"], spec["height"]),
        crs="EPSG:4326",
        count=4,
        compress="deflate",
        predictor=3,
        nodata=float("nan"),
    ) as dst:
        dst.write(np.stack((delta, *indices, zone)).astype("float32"))
        dst.descriptions = ("dNBR", "before slot", "after slot", "zone")
        dst.update_tags(
            record=task["record"],
            event=str(task["event"]),
            year=str(task["year"]),
            family=trial["family"],
        )
        for i, side in enumerate(SIDES, 2):
            dst.update_tags(
                i, **{f"slot_{j}": s["id"] for j, s in enumerate(trial[side], 1)}
            )
        dst.update_tags(4, **{f"code_{i}": z for i, z in enumerate(ZONES, 1)})
    with rasterio.open(path) as src:
        if c.provenance_hash(*src.read((2, 3)).astype("uint8")) != trial[
            "index_sha256"
        ] or not np.array_equal(src.read(1), delta.astype("float32"), equal_nan=True):
            raise ValueError("TIFF verification failed")
    return path.name, c.sha(path)


def contributions(shots, indices, masks, valid):
    result = []
    for j, s in enumerate(shots, 1):
        keep = (indices == j) & valid
        n = {z: int((masks[z] & keep).sum()) for z in ZONES}
        if sum(n.values()):
            result.append(dict(slot=j, day=s["day"], id=s["id"], **n))
    for z in ZONES:
        if sum(x[z] for x in result) != int((masks[z] & valid).sum()):
            raise ValueError("Missing or repeated source pixels")
    return result


def matched_dates(trial, indices, masks):
    """Compare distributions of acquisition day pairs, not individual tiles."""
    code = indices[0].astype(int) * (c.LIMIT + 1) + indices[1]
    supported = (indices[0] > 0) & (indices[1] > 0)
    counts = {}
    for name in ("common", "control"):
        bins = np.bincount(code[masks[name] & supported])
        days = Counter()
        for value in np.flatnonzero(bins):
            i, j = divmod(value, c.LIMIT + 1)
            key = trial["before"][i - 1]["day"], trial["after"][j - 1]["day"]
            days[key] += int(bins[value])
        counts[name] = days
    a, b = counts.values()
    pairs = sorted(a.keys() | b.keys())
    score = sum(min(a[p] / a.total(), b[p] / b.total()) for p in pairs)
    return round(score, 6), [
        {"before": x, "after": y, "common": a[x, y], "control": b[x, y]}
        for x, y in pairs
    ]


def mapped(task, raw, wkb, save, acquisitions, files, date_pairs, checks):
    key = task["record"]
    trials = raw["trials"]
    obj = {
        "group": "composite",
        "first": task["first"],
        "last": task["last"],
        "status": raw["status"],
        "tried": len(trials),
        "failedRequests": sum(len(t["failures"]) for t in trials),
    }
    if "date_extent" in task["prior"]:
        if trials or obj["status"] != "date_extent":
            raise ValueError("Changed date exclusion")
        return obj
    spec, masks = c.grid(wkb)
    if any(raw[k] != v for k, v in spec.items()):
        raise ValueError("Unexpected grid")
    families = c.eligible_families(int(task["first"][:4]))
    if obj["status"] == "measured":
        families = families[: len(trials)]
    if (
        not trials
        or [t["family"] for t in trials] != families
        or any(t["status"] == "measured" for t in trials[:-1])
    ):
        raise ValueError("Changed family priority")
    best = -1
    for t in trials:
        if t.get("truncated"):
            raise ValueError("Truncated scene search")
        delta, indices, extent = reconstruct(task, spec, wkb, t)
        passing = t["status"] == "measured"
        coverage = c.minimum(np.isfinite(delta), masks)
        # For a gap only expose the best minimum coverage, never a partial statistic.
        if not passing and (
            coverage < best or (coverage == best and t["status"] == "no_scenes")
        ):
            continue
        best = coverage
        obj.update(
            spec,
            family=t["family"],
            collection=SENSOR if t["family"] == "MSI" else LANDSAT,
            **{
                z: {**counts, "median": counts["median"] if passing else None}
                for z, counts in t["zones"].items()
            },
        )
        if not passing:
            continue
        if t["family"] == "MSI":
            audit, common, control = checks.pop(key)
            obj["classAudit"] = audit
            if audit["contrast"] is None:
                obj["status"] = "poor_coverage"
                for name, zone in zip(
                    ZONES,
                    [common, control, obj["only_world"], obj["only_regional"]],
                    strict=True,
                ):
                    obj[name] = {**zone, "median": None}
                return obj
        raster = preview(delta, extent, limit=148)
        if not np.isfinite(raster).any():
            raise ValueError("Empty preview")
        tile = "nbr-stack-" + c.key_for(key)
        obj.update(
            contrast=t["contrast"],
            tile=tile,
            tileHash=save(tile, pack_preview(raster)),
            display=list(raster.shape[::-1]),
        )
        for side, field in zip(SIDES, indices, strict=True):
            obj[side] = contributions(t[side], field, masks, np.isfinite(delta))
            for part in obj[side]:
                s = t[side][part["slot"] - 1]
                acquisitions.append(
                    dict(
                        record=key,
                        side=side,
                        **part,
                        sha256=s["sha256"],
                        metadata_sha256=s.get("metadata_sha256"),
                    )
                )
        obj["dateOverlap"], pairs = matched_dates(t, indices, masks)
        date_pairs.extend(dict(record=key, **row) for row in pairs)
        filename, digest = export_grid(task, spec, t, delta, indices, masks)
        files.append(
            {
                "record": key,
                "filename": filename,
                "sha256": digest,
                "index_sha256": t["index_sha256"],
            }
        )
    expected = (
        "measured"
        if "tile" in obj
        else "poor_coverage"
        if any(t["before"] and t["after"] for t in trials)
        else "no_scenes"
    )
    if obj["status"] != expected:
        raise ValueError("Mismatched family outcome")
    return obj


def line(task, info):
    query = {
        "case": task["event"],
        "gy": task["year"],
        "reference": task["record"],
        "render": "measured",
        "contrast": "composite" if "tile" in info else "areas",
    }
    row = {k: task[k] for k in ("source", "record", "year", "event", "first", "last")}
    row.update(initial=task["prior"][0], revisit=task["prior"][1])
    row.update(
        {
            k: info.get(k)
            for k in (
                "status",
                "family",
                "tried",
                "failedRequests",
                "spacing_m",
                "width",
                "height",
                "contrast",
            )
        }
    )
    for side in SIDES:
        days = [s["day"] for s in info.get(side, [])]
        row[side + "_n"] = len(days)
        row[side + "_first"] = min(days, default=None)
        row[side + "_last"] = max(days, default=None)
    for z in ZONES:
        for field in ("valid", "total", "median"):
            row[z + "_" + field] = info.get(z, {}).get(field)
    return dict(
        row,
        fine_mask=info.get("classAudit") is not None,
        date_overlap=info.get("dateOverlap"),
        viewer_query="?" + urlencode(query),
    )


def integrate(roster, strict, save, checks):
    tasks = c.frame()
    if (
        c.sha(c.OUT / "design.json") != DESIGN_HASH
        or json.loads((c.OUT / "design.json").read_text()) != tasks
    ):
        raise ValueError("Changed composite roster")
    results = json.loads((c.OUT / "measurements.json").read_text())
    shapes = c.geometry(tasks)
    rows, acquisitions, files, date_pairs = [], [], [], []
    covered = {
        (r["year"], r["event"])
        for r in roster
        if any(
            x.get("status") == "measured"
            for x in (strict[r["record"]], strict[r["record"]].get("revisit", {}))
        )
    }
    if len(covered) != 2333:
        raise ValueError("Changed baseline")
    for task in tasks:
        key = task["record"]
        item = results.pop(key)
        if (
            json.loads((c.OUT / "results" / (c.key_for(key) + ".json")).read_text())
            != item
        ):
            raise ValueError("Changed composite inputs")
        base = strict[key]
        if [base["status"], base["revisit"]["status"]] != task[
            "prior"
        ] or "composite" in base:
            raise ValueError("Unexpected baseline status")
        info = mapped(
            task, item, shapes[key], save, acquisitions, files, date_pairs, checks
        )
        base["composite"] = info
        rows.append(line(task, info))
    if results or checks:
        raise ValueError("Unexpected additional pairs")
    good = [r for r in rows if r["status"] == "measured"]
    distinct = covered | {(r["year"], r["event"]) for r in good}
    metrics = {
        "status": Counter(r["status"] for r in rows),
        "covered": 2518 + len(good),
        "distinct": len(distinct),
        "families": Counter(r["family"] for r in good),
        "recovered": Counter(r["initial"] for r in good),
        "positive": sum(r["contrast"] > 0 for r in good),
        "failedRequests": sum(r["failedRequests"] for r in rows),
        "acquisitions": len(acquisitions),
        "inputs": c.sha(c.OUT / "measurements.json"),
        "sources": {
            s: Counter(r["status"] for r in rows if r["source"] == s)
            for s in sorted({r["source"] for r in rows})
        },
    }
    (c.OUT / "summary.json").write_text(
        json.dumps(metrics, indent=2, sort_keys=True) + "\n"
    )
    (c.OUT / "science" / "files.csv").write_bytes(rows_csv(files))
    print("Third pass", metrics)
    return rows_csv(rows), rows_csv(acquisitions), rows_csv(date_pairs)
