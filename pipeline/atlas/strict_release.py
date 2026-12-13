"""Recompute controls on native analysis grids, then make lightweight colour previews."""

from __future__ import annotations

import csv
import io
import json
from collections import Counter

import numpy as np
import shapely as sh
from rasterio.features import rasterize
from rasterio.transform import from_bounds
from scipy.ndimage import binary_dilation, distance_transform_edt

from .controls import sectors
from .optical import OBS, load_geometries, zone
from .overlap import CACHE, sha
from .strict import COLLECTION, DESIGN, ROOT, frame, key_for


def average_axis(array, n):
    """Area averaging on an unchanged extent, including fractional source cells."""
    m = array.shape[-1]
    if n == m:
        return array
    summed = np.pad(np.cumsum(array, axis=-1, dtype=float), ((0, 0), (1, 0)))
    edges = np.linspace(0, m, n + 1)
    start = np.minimum(edges.astype(int), m - 1)
    values = summed[:, start] + (edges - start) * array[:, start]
    return np.diff(values, axis=1) * (n / m)


def preview(delta, footprint, limit=160):
    """Only for the terrain overlay. There are no statistics on these pixels."""
    height, width = delta.shape
    scale = min(1, limit / max(width, height))
    nx, ny = max(1, round(width * scale)), max(1, round(height * scale))
    keep = np.isfinite(delta) & binary_dilation(footprint, iterations=2)
    if scale == 1:
        return np.where(keep, delta, np.nan)

    def shrink(x):
        return average_axis(average_axis(x, nx).T, ny).T

    fraction = shrink(keep.astype(float))
    reduced = shrink(np.where(keep, delta, 0.0))
    return np.divide(
        reduced, fraction, out=np.full_like(reduced, np.nan), where=fraction >= 0.5
    )


def verify_zones(item, delta, wkb, year, event):
    if delta.shape != (item["height"], item["width"]):
        raise ValueError("Analysis grid shape mismatch")
    transform = from_bounds(*item["box"], item["width"], item["height"])
    left, right = [
        rasterize(
            [(sh.from_wkb(g), 1)],
            out_shape=delta.shape,
            transform=transform,
            dtype="uint8",
        ).astype(bool)
        for g in wkb
    ]
    mid = (item["box"][1] + item["box"][3]) / 2
    dx, dy = transform.a * 111320 * np.cos(np.radians(mid)), -transform.e * 111132
    distance = distance_transform_edt(~(left | right), sampling=(dy, dx))
    ring = (distance >= 300) & (distance <= 1500)
    for name, mask in [
        ("common", left & right),
        ("only_world", left & ~right),
        ("only_regional", right & ~left),
        ("control", ring),
    ]:
        if zone(mask, delta) != item[name]:
            raise ValueError(f"Zone does not match raw pixels: {name}")
    return left | right, sectors(ring, delta, year, event, dx, dy)


def collect(save):
    from .contrast import pack_preview, pixels

    roster, prior = frame()
    raw = json.loads((ROOT / "optical.json").read_text())
    checks = json.loads((ROOT / "points.json").read_text())
    alternate = json.loads((ROOT / "controls.json").read_text())
    pilot = json.loads((CACHE / "optical.json").read_text())
    geometry = {r[0]: r[-2:] for r in load_geometries(DESIGN)}
    if len(geometry) != 2776 or len(checks) != 1554:
        raise ValueError("Invalid diagnostic cohort")
    strict = {}
    for row in roster:
        key, year, event = row["record"], row["year"], row["event"]
        item = raw.pop(key)
        if key in prior and item != pilot[key]:
            raise ValueError("Pilot observation changed")
        obj = {
            "status": item["status"],
            "group": "strict" if key in prior else "extension",
            "report": checks.pop(key, None),
            "alternate": alternate.pop(key),
        }
        for field in ("first", "last", "regional_dated", "spacing_m"):
            if field in item:
                obj[field] = item[field]
        if item.get("failures"):
            obj["failedRequests"] = len(item["failures"])
        if item["status"] in ("measured", "poor_coverage"):
            for side in ("before", "after"):
                obj[side] = {k: item[side][k] for k in ("id", "day", "sha256")}
        if item["status"] == "poor_coverage":
            # Retain provenance and pixel counts even when the contrast is withheld.
            # Do not report an isolated median for half of an ineligible comparison.
            for name in ("common", "control", "only_world", "only_regional"):
                obj[name] = {k: item[name][k] for k in ("valid", "total")}
        if item["status"] == "measured":
            for field in (
                "box",
                "width",
                "height",
                "common",
                "control",
                "only_regional",
                "only_world",
                "contrast",
            ):
                obj[field] = item[field]
            root = OBS if key in prior else COLLECTION
            delta = pixels(key, item["before"], root) - pixels(key, item["after"], root)
            footprint, test = verify_zones(item, delta, geometry[key], year, event)
            obj["sectors"] = test
            tile = preview(delta, footprint, 256 if key in prior else 160)
            obj["display"] = [tile.shape[1], tile.shape[0]]
            # Several archives can link to the same GlobFire ID, with distinct scenes and extents.
            obj["tile"] = f"nbr-{year}-{event}-{row['source']}"
            obj["tileHash"] = save(obj["tile"], pack_preview(tile))
        strict[key] = obj
    if raw or alternate or checks or len(strict) != 2776:
        raise ValueError("Unmatched or repeated strict record")
    return roster, strict


def one_per_world(roster):
    """Sensitivity subset. Choose before observing any optical or report result."""
    chosen = {}
    for row in sorted(roster, key=lambda r: (key_for(r["record"]), r["record"])):
        chosen.setdefault((row["year"], row["event"]), row["record"])
    return set(chosen.values())


def analysis(roster, strict):
    def tally(rows):
        group = [strict[r["record"]] for r in rows]
        valid = [o for o in group if o["status"] == "measured"]
        exclusive = [
            o
            for o in valid
            if all(o[z]["median"] is not None for z in ("only_world", "only_regional"))
        ]
        split = [o for o in valid if o["sectors"]["contrast"] is not None]
        other = [o["alternate"] for o in group if o["alternate"]]
        points = [
            o["report"]
            for o in group
            if o.get("report") and o["report"]["status"] == "located"
        ]
        return {
            "total": len(rows),
            "uniqueWorld": len({(r["year"], r["event"]) for r in rows}),
            "statuses": Counter(o["status"] for o in group),
            "measured": len(valid),
            "positive": sum(o["contrast"] > 0 for o in valid),
            "median": float(np.median([o["contrast"] for o in valid]))
            if valid
            else None,
            "exclusive": len(exclusive),
            "commonHigher": sum(
                o["common"]["median"]
                > max(o["only_world"]["median"], o["only_regional"]["median"])
                for o in exclusive
            ),
            "sectors": len(split),
            "aboveSectors": sum(
                o["contrast"] > abs(o["sectors"]["contrast"]) for o in split
            ),
            "medianAbsSectors": float(
                np.median([abs(o["sectors"]["contrast"]) for o in split])
            )
            if split
            else None,
            "other": len(other),
            "otherHigh": sum(o["iou"] >= 0.70 for o in other),
            "points": len(points),
            "uniqueReports": len({(p["source"], p["id"]) for p in points}),
            "inside": sum(p["location"] == "both" for p in points),
            "window": sum(bool(p.get("in_window")) for p in points),
            "withinKm": sum(max(p["world_m"], p["regional_m"]) <= 1000 for p in points),
        }

    chosen = one_per_world(roster)
    stats = {
        "all": tally(roster),
        "onePerWorld": tally([r for r in roster if r["record"] in chosen]),
        "early": tally([r for r in roster if r["year"] < 2014]),
        "recent": tally([r for r in roster if r["year"] >= 2014]),
        "highOtherYear": tally(
            [
                r
                for r in roster
                if (strict[r["record"]]["alternate"] or {}).get("iou", 0) >= 0.7
            ]
        ),
        "sources": {
            s: tally([r for r in roster if r["source"] == s])
            for s in sorted({r["source"] for r in roster})
        },
        "years": {
            y: tally([r for r in roster if r["year"] == y])
            for y in sorted({r["year"] for r in roster})
        },
    }
    stats["inputs"] = {
        p.name: sha(p)
        for p in (
            DESIGN,
            ROOT / "optical.json",
            ROOT / "controls.json",
            ROOT / "points.json",
        )
    }
    (ROOT / "summary.json").write_text(
        json.dumps(stats, indent=2, allow_nan=False) + "\n"
    )
    return stats


def download(roster, strict):
    """One row per strict regional link, including all withheld results."""
    stream = io.StringIO()
    writer = None
    chosen = one_per_world(roster)
    for r in roster:
        key = r["record"]
        s = strict[key]
        out = dict(r, iou=r["iou"] / 1e6, pilot=s["group"] == "strict")
        out["one_per_world"] = key in chosen
        out["failed_requests"] = s.get("failedRequests", 0)
        for name in ("first", "last", "status", "spacing_m", "contrast"):
            out[name] = s.get(name)
        for name in ("before", "after"):
            out[name] = s.get(name, {}).get("id")
        for z in (
            "common",
            "control",
            "only_world",
            "only_regional",
            "sector_a",
            "sector_b",
        ):
            zone = (
                s.get(z, {})
                if not z.startswith("sector")
                else s.get("sectors", {}).get(z[-1], {})
            )
            for name in ("valid", "total", "median"):
                out[z + "_" + name] = zone.get(name)
        out["sector_difference"] = s.get("sectors", {}).get("contrast")
        for label, keys in (
            (
                "alternate",
                ("record", "start", "iou", "distance_m", "common_ha", "choices"),
            ),
            (
                "report",
                (
                    "source",
                    "key",
                    "status",
                    "count",
                    "id",
                    "day",
                    "days",
                    "in_window",
                    "lon",
                    "lat",
                    "location",
                    "world_m",
                    "regional_m",
                ),
            ),
        ):
            for field in keys:
                out[label + "_" + field] = (s[label] or {}).get(field)
        query = f"?case={r['event']}&gy={r['year']}&reference={key}&render=measured&contrast="
        out["viewer_query"] = query + (
            "optical" if s["status"] == "measured" else "areas"
        )
        out["alternate_query"] = (
            query + "control" if s["alternate"] and s["alternate"]["iou"] > 0 else None
        )
        if not writer:
            writer = csv.DictWriter(stream, fieldnames=list(out), lineterminator="\n")
            writer.writeheader()
        writer.writerow(out)
    return stream.getvalue().encode("utf-8")
