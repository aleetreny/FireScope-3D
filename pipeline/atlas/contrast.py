"""Bundle the independent optical diagnostic and the original (not simplified) areas."""

from __future__ import annotations

import gzip
import hashlib
import json

import numpy as np
import rasterio

from .optical import CACHE, OBS, SAMPLE_SHA, reflectance, sha

OPTICAL = 64
REPORT = 128
RECURRENT = 256
REVISIT = 512
COMPOSITE = 1024
COVERED = 2048
UNRESOLVED = 4096


def pixels(key, item, root=OBS):
    file = root / hashlib.sha256(key.encode()).hexdigest()[:20] / (item["id"] + ".tif")
    if sha(file) != item["sha256"]:
        raise ValueError(f"Changed Landsat input {file.name}")
    with rasterio.open(file) as scene:
        return reflectance(scene.read())


def encode_delta(delta):
    # A display-only palette. Keep full precision for all published statistics.
    # Values outside the legend use its end colours. 255 means masked, 60 means zero.
    indices = np.clip(np.floor(delta * 100 + 0.5), -60, 60) + 60
    return np.where(np.isfinite(delta), indices, 255).astype("u1").tobytes()


def pack_preview(delta):
    """Keep the smallest lossless encoding of the existing 8-bit preview.

    Bare grids remain valid. A filtered grid has two extra bytes, 0xAF and
    its predictor number. 255 always means missing, so compute residuals
    modulo 255. The browser reconstructs before colouring any cell.
    """
    raw = encode_delta(delta)
    a = np.frombuffer(raw, dtype="u1").reshape(delta.shape).astype("i2")
    padded = np.pad(a, ((1, 0), (1, 0)))
    left, top, diagonal = padded[1:, :-1], padded[:-1, 1:], padded[:-1, :-1]
    gradient = np.clip(
        left + top - diagonal, np.minimum(left, top), np.maximum(left, top)
    )
    options = [raw]
    for code, predictor in enumerate((left, top, gradient), 1):
        estimate = np.where(predictor == 255, 60, predictor)
        residual = np.where(a == 255, 255, (a - estimate) % 255)
        options.append(bytes([0xAF, code]) + residual.astype("u1").tobytes())
    return min(options, key=lambda b: len(gzip.compress(b, compresslevel=9, mtime=0)))


def observations(save):
    design = CACHE / "design.json"
    if sha(design) != SAMPLE_SHA:
        raise ValueError("Audit sample changed")
    results = json.loads((CACHE / "optical.json").read_text())
    output = {}
    for row in json.loads(design.read_text()):
        key = row["record"]
        item = results.pop(key)
        if row["group"] == "strict":
            continue  # Merged once by the full strict cohort.
        obj = {"group": row["group"], "status": item["status"]}
        if item["status"] == "measured":
            for name in ("before", "after"):
                obj[name] = {k: item[name][k] for k in ("id", "day", "sha256")}
            for field in (
                "first",
                "last",
                "regional_dated",
                "box",
                "width",
                "height",
                "spacing_m",
                "common",
                "control",
                "only_regional",
                "only_world",
                "contrast",
            ):
                obj[field] = item[field]
            delta = pixels(key, item["before"]) - pixels(key, item["after"])
            if delta.shape != (obj["height"], obj["width"]):
                raise ValueError("Incompatible Landsat image dimensions")
            obj["tile"] = f"nbr-{row['year']}-{row['event']}-{row['source']}"
            obj["tileHash"] = save(obj["tile"], pack_preview(delta))
        output[key, row["year"], row["event"]] = obj
    if results or len(output) != 201:
        raise ValueError("Inconsistent sample")
    return output


def regional_groups(db, rows, save, roster, strict):
    from collections import defaultdict

    from .evidence import LINKED, PRIORITY, SOURCES

    areas = {
        (key, year, event): (src, iou, gf, regional, common)
        for src, key, year, event, iou, gf, regional, common in db.execute(
            "select source,record,year,event,iou,only_world,only_regional,common from read_parquet(?)",
            [str(CACHE / "areas.parquet")],
        ).fetchall()
    }
    observed = observations(save)
    for r in roster:
        key = (r["record"], r["year"], r["event"])
        if key in observed:
            raise ValueError("Duplicate pilot")
        observed[key] = strict[r["record"]]
    groups = {src: defaultdict(list) for src in SOURCES}
    flags = defaultdict(int)
    for src, key, year, event, days, heat, overlap, priority in rows:
        tag = key, year, event
        source, iou, *parts = areas.pop(tag)
        if (source, iou) != (src, overlap) or abs(
            parts[2] / sum(parts) - iou / 1e6
        ) > 0.00000051:
            raise ValueError(f"Area mismatch {key}/{event}")
        record = [
            year,
            event,
            days,
            heat,
            overlap,
            int(bool(priority)),
            *(float(f"{v:.8g}") for v in parts),
        ]
        flags[key] |= LINKED | (PRIORITY if priority else 0)
        if info := observed.pop(tag, None):
            record.append(info)
            if info["status"] == "measured":
                flags[key] |= OPTICAL
            if (info.get("report") or {}).get("status") == "located":
                flags[key] |= REPORT
            if (info.get("alternate") or {}).get("iou", 0) >= 0.70:
                flags[key] |= RECURRENT
            if info.get("revisit", {}).get("status") == "measured":
                flags[key] |= REVISIT
            if info.get("composite", {}).get("status") == "measured":
                flags[key] |= COMPOSITE
            if priority:
                measured = any(
                    x.get("status") == "measured"
                    for x in (info, info.get("revisit", {}), info.get("composite", {}))
                )
                flags[key] |= COVERED if measured else UNRESOLVED
        groups[src][key].append(record)
    if areas or observed:
        raise ValueError("Unmatched area or Landsat record")
    for src, group in groups.items():
        save(src, group)
    return flags, groups


def audit_csv():
    """All 300 selected pairs, including every abstention. Laza is outside this sample."""
    import csv
    import io

    rows = json.loads((CACHE / "design.json").read_text())
    observations = json.loads((CACHE / "optical.json").read_text())
    dest = io.StringIO()
    export = []
    for item in rows:
        if item["group"] == "example":
            continue
        r = observations[item["record"]]
        record = dict(item)
        record["iou"] = item["iou"] / 1e6
        for key in (
            "status",
            "regional_dated",
            "first",
            "last",
            "spacing_m",
            "contrast",
        ):
            record[key] = r.get(key)
        for name in ("before", "after"):
            record[name] = r.get(name, {}).get("id")
        for zone in ("common", "control", "only_world", "only_regional"):
            for key in ("valid", "total", "median"):
                record[zone + "_" + key] = r.get(zone, {}).get(key)
        if r["status"] != "measured":
            for zone in ("common", "control", "only_world", "only_regional"):
                record[zone + "_median"] = None
        record["viewer_query"] = (
            f"?case={item['event']}&gy={item['year']}&reference={item['record']}&render=measured&contrast="
            + ("optical" if r["status"] == "measured" else "areas")
        )
        export.append(record)
    if len(export) != 300 or len({r["record"] for r in export}) != 300:
        raise ValueError("Invalid diagnostic cohort")
    writer = csv.DictWriter(dest, fieldnames=list(export[0]), lineterminator="\n")
    writer.writeheader()
    writer.writerows(export)
    return dest.getvalue().encode("utf8")
