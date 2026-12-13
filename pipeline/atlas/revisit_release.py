"""Audit new observations against the actual crops and keep baseline diagnostics unchanged."""

from __future__ import annotations

import csv
import io
import json
from collections import Counter

import rasterio

from .contrast import pack_preview
from .optical import reflectance
from .revisit import OUT, SENSOR, config, frame, geometries, key_for, sentinel_nbr, sha
from .strict_release import preview, verify_zones

THERMAL_HASH = "fd5472d92bf31fe8b62a9753593cd41666d7ce7ae569cdcd32c528b05fdbc220"
DESIGN_HASH = "3afdcba08c04d268c3c1ab3a7e35004e0f61e636115ac655e62751c08dcc333f"


def pixels(folder, scene, sensor):
    path = folder / (scene["id"] + ".tif")
    if sha(path) != scene["sha256"]:
        raise ValueError("Image checksum mismatch")
    with rasterio.open(path) as src:
        if sensor != SENSOR:
            return reflectance(src.read())
        xml = path.with_suffix(".xml")
        if sha(xml) != scene["metadata_sha256"]:
            raise ValueError("Sentinel-2 metadata checksum mismatch")
        calibration = config(xml.read_bytes())
        if any(scene[k] != v for k, v in calibration.items()):
            raise ValueError("Calibration mismatch")
        return sentinel_nbr(src.read(), calibration)


def rows_csv(rows):
    out = io.StringIO()
    writer = csv.DictWriter(out, fieldnames=list(rows[0]), lineterminator="\n")
    writer.writeheader()
    writer.writerows(rows)
    return out.getvalue().encode()


def integrate_heat(roster, strict):
    source = OUT / "thermal.json"
    if sha(source) != THERMAL_HASH:
        raise ValueError("Thermal audit changed")
    heat = json.loads(source.read_text())["records"]
    rows = []
    for r in roster:
        key = r["record"]
        base = strict[key]
        alternate = base["alternate"]
        repeat = alternate and alternate["iou"] >= 0.7
        for other in [False, True] if repeat else [False]:
            check = heat.pop(key + "@other" if other else key)
            target = alternate if other else base
            target["thermalCheck"] = check
            bins = check["counts"]
            if bins is not None and (
                len(bins) != 15
                or any(len(c) != 3 or min(c) < 0 or c[0] + c[1] < c[2] for c in bins)
            ):
                raise ValueError("Invalid daily count")
            rows.append(
                {
                    "year": r["year"],
                    "event": r["event"],
                    "record": key,
                    "reference": alternate["record"] if other else key,
                    "other_year": other,
                    "regional_date": check["date"],
                    "category": check["category"],
                    "source_code": check["code"],
                    "modis": sum(c[0] for c in bins) if bins else None,
                    "viirs": sum(c[1] for c in bins) if bins else None,
                    "low_confidence": sum(c[2] for c in bins) if bins else None,
                    **{
                        f"day_{dx:+d}": sum(bins[dx + 7][:2]) if bins else None
                        for dx in range(-7, 8)
                    },
                }
            )
    if heat or len(rows) != 2826:
        raise ValueError("Incomplete chronology")
    return rows_csv(rows)


def mapped(item, task, shapes, save, limit=116):
    fields = ("status", "collection", "box", "height", "width", "spacing_m")
    obj = {k: item[k] for k in fields if k in item}
    obj.update(
        group="revisit",
        first=task["first"],
        last=task["last"],
        regional_dated=True,
        flags=task["flags"],
        failedRequests=len(item["failures"]),
    )
    if item["status"] not in ("poor_coverage", "measured"):
        return obj
    for side in ("before", "after"):
        shot = item[side]
        obj[side] = {
            k: shot[k]
            for k in (
                "day",
                "id",
                "sha256",
                "metadata_sha256",
                "baseline",
                "offsets",
                "scale",
            )
            if k in shot
        }
        if shot["day"] in task["exclude"] and item["collection"] != SENSOR:
            raise ValueError("Reused the same Landsat acquisition")
    if not item["before"]["day"] < task["first"] <= task["last"] < item["after"]["day"]:
        raise ValueError("Images do not bracket record")
    folder = OUT / "crops" / key_for(task["job"])
    before, after = [
        pixels(folder, item[side], item["collection"]) for side in ("before", "after")
    ]
    extent, _ = verify_zones(item, before - after, shapes, task["year"], task["event"])
    for field in ("common", "control", "only_world", "only_regional"):
        obj[field] = item[field]
    if item["status"] == "measured":
        diff = round(item["common"]["median"] - item["control"]["median"], 6)
        if diff != item["contrast"]:
            raise ValueError("Inconsistent dNBR contrast")
        raster = preview(before - after, extent, limit)
        blob = pack_preview(raster)
        if not any(b != 255 for b in blob[-raster.size :]):
            raise ValueError("No visible pixels")
        name = "nbr-repeat-" + key_for(task["job"])
        obj.update(
            contrast=diff,
            tile=name,
            tileHash=save(name, blob),
            display=[raster.shape[1], raster.shape[0]],
        )
    return obj


def line(task, base, info):
    other = task["reference"] != task["record"]
    mode = (
        ("other-image" if other else "revisit")
        if info["status"] == "measured"
        else ("control" if other else "areas")
    )
    data = {
        "record": task["record"],
        "reference": task["reference"],
        "year": task["year"],
        "event": task["event"],
        "reason": "|".join(task["flags"]),
        "first": task["first"],
        "last": task["last"],
        "collection": info["collection"],
        "status": info["status"],
        "failed_requests": info["failedRequests"],
        "before": info.get("before", {}).get("id"),
        "after": info.get("after", {}).get("id"),
        "spacing_m": info.get("spacing_m"),
        "baseline_contrast": None if other else base.get("contrast"),
        "contrast": info.get("contrast"),
    }
    for side in ("before", "after"):
        for field in ("day", "sha256", "metadata_sha256"):
            data[side + "_" + field] = info.get(side, {}).get(field)
    for zone in ("common", "control", "only_world", "only_regional"):
        for name in ("valid", "total", "median"):
            data[zone + "_" + name] = info.get(zone, {}).get(name)
    data["viewer_query"] = (
        f"?case={task['event']}&gy={task['year']}&reference={task['record']}&render=measured&contrast={mode}"
    )
    return data


def integrate(roster, strict, save):
    tasks = frame()
    design = OUT / "design.json"
    if sha(design) != DESIGN_HASH or json.loads(design.read_text()) != tasks:
        raise ValueError("Revisit roster changed")
    chronology = integrate_heat(roster, strict)
    results = json.loads((OUT / "measurements.json").read_text())
    shapes = geometries(tasks)
    rows = []
    for task in tasks:
        key = task["job"]
        raw = results.pop(key)
        if raw.get("truncated"):
            raise ValueError("Incomplete STAC search")
        if json.loads((OUT / "results" / (key_for(key) + ".json")).read_text()) != raw:
            raise ValueError("Changed scene selection")
        base = strict[task["record"]]
        info = mapped(raw, task, shapes[key], save)
        target = base if key == task["record"] else base["alternate"]
        if "revisit" in target:
            raise ValueError("Duplicate revisit")
        target["revisit"] = info
        rows.append(line(task, base, info))
    if results:
        raise ValueError("Unmatched scenes")

    def tally(subset):
        measured = [r for r in subset if r["status"] == "measured"]
        paired = [r for r in measured if r["baseline_contrast"] is not None]
        return {
            "total": len(subset),
            "measured": len(measured),
            "positive": sum(r["contrast"] > 0 for r in measured),
            "status": Counter(r["status"] for r in subset),
            "sensors": Counter(r["collection"] for r in measured),
            "paired": len(paired),
            "sameSign": sum(r["contrast"] * r["baseline_contrast"] > 0 for r in paired),
        }

    stats = {
        flag: tally([r for r in rows if flag in r["reason"]])
        for flag in ("pilot", "negative", "recurrent", "missing", "other")
    }
    stats["main"] = tally([r for r in rows if r["reference"] == r["record"]])
    stats["inputs"] = {
        path: sha(OUT / path)
        for path in ("design.json", "measurements.json", "thermal.json")
    }
    (OUT / "summary.json").write_text(
        json.dumps(stats, indent=2, sort_keys=True) + "\n"
    )
    return rows_csv(rows), chronology
