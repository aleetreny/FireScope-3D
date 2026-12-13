"""Negative controls use neither observed dNBR nor polygon intersection to choose comparators."""

from __future__ import annotations

import hashlib
import json
from collections import defaultdict
from datetime import date, timedelta

import duckdb
import numpy as np
from pyproj import Geod
from scipy.spatial import cKDTree

from .optical import GIS, load_geometries, zone
from .overlap import parts, projected, sha
from .strict import DESIGN, PIN, ROOT

GEOD = Geod(ellps="WGS84")


def sectors(ring, delta, year, event, dx, dy):
    """Split the complete outer ring before masking cloud, repeatably per GlobFire ID."""
    seed = hashlib.sha256(f"ring-v1/{year}/{event}".encode()).digest()
    theta = 2 * np.pi * int.from_bytes(seed[:4], "big") / 2**32
    y, x = np.nonzero(ring)
    distances = x * dx * np.cos(theta) + y * dy * np.sin(theta)
    low = np.argsort(distances, kind="stable")[: len(y) // 2]
    half = np.zeros_like(ring, dtype=bool)
    half[y[low], x[low]] = True
    a, b = zone(half, delta), zone(ring & ~half, delta)
    diff = (
        None
        if a["median"] is None or b["median"] is None
        else round(a["median"] - b["median"], 6)
    )
    return {"a": a, "b": b, "contrast": diff}


def xyz(lon, lat):
    t, p = np.radians(lon), np.radians(lat)
    return np.column_stack((np.cos(p) * np.cos(t), np.cos(p) * np.sin(t), np.sin(p)))


def alternate(index, i, first, last, tree, coords):
    """Nearest same-country, same-source perimeter in another year with comparable reported area."""
    code, cc, ha, lon, lat, _, _ = index[i]
    if not ha or ha <= 0:
        return None
    options = []
    for j in tree.query_ball_point(coords[i], 100 / 6300):
        key, country, area, x, y, start, end = index[j]
        if (
            code == key
            or not cc
            or cc != country
            or not area
            or not ha / 2 <= area <= ha * 2
        ):
            continue
        if not start or (end and end < start):
            continue
        if not (
            (end or start) <= first - timedelta(days=365)
            or start >= last + timedelta(days=365)
        ):
            continue
        metres = GEOD.inv(lon, lat, x, y)[2]
        if metres <= 100000:
            options.append((metres, key, start))
    if not options:
        return None
    dist, key, when = min(options)
    return {
        "record": key,
        "start": when.isoformat(),
        "distance_m": round(dist),
        "choices": len(options),
    }


def historical():
    if sha(DESIGN) != PIN:
        raise ValueError("Crosswalk changed")
    work = defaultdict(list)
    for row in json.loads(DESIGN.read_text()):
        work[row["source"]].append(row["record"])
    geometry = {r[0]: r for r in load_geometries(DESIGN)}
    out = {}
    with duckdb.connect() as db:
        for src, keys in work.items():
            index = db.execute(
                """
                select id,cc,ha,lon,lat,try_cast(left(start,10) as date),try_cast(left("end",10) as date)
                from read_parquet(?) where source=? and isfinite(lon) and isfinite(lat)
                  and abs(lon)<=180 and abs(lat)<=90 and geometry is not null order by id
                """,
                [str(GIS / "index.parquet"), src],
            ).fetchall()
            coords = xyz([r[3] for r in index], [r[4] for r in index])
            tree = cKDTree(coords)
            ids = {r[0]: i for i, r in enumerate(index)}
            selected = {}
            for key in keys:
                _, a, b, c, d, _, _ = geometry[key]
                first, last = min(a, c[:10]), max(b, (d or c)[:10])
                control = alternate(
                    index,
                    ids[key],
                    date.fromisoformat(first),
                    date.fromisoformat(last),
                    tree,
                    coords,
                )
                if control:
                    selected[key] = control
                else:
                    out[key] = None
            if not selected:
                continue
            other = dict(
                db.execute(
                    "select id,geometry from read_parquet(?) where id in (select unnest(?))",
                    [
                        str(GIS / f"{src}.parquet"),
                        sorted({s["record"] for s in selected.values()}),
                    ],
                ).fetchall()
            )
            for key, control in selected.items():
                g = projected(geometry[key][5])
                r = projected(other[control["record"]])
                iou, world, regional, common = parts(g, r)
                out[key] = dict(
                    control,
                    iou=round(iou, 8),
                    common_ha=round(common, 5),
                    only_world=round(world, 5),
                    only_regional=round(regional, 5),
                )
    if len(out) != 2776:
        raise ValueError("Incomplete other-year controls")
    dest = ROOT / "controls.json"
    dest.write_text(json.dumps(out, sort_keys=True, indent=2, allow_nan=False) + "\n")
    controls = [s for s in out.values() if s]
    print("matched", len(controls), "distinct", len({c["record"] for c in controls}))
    print(
        "intersection, 50%, 70%, maximum",
        sum(c["iou"] > 0 for c in controls),
        sum(c["iou"] >= 0.5 for c in controls),
        sum(c["iou"] >= 0.7 for c in controls),
        max(c["iou"] for c in controls),
    )
    print(sha(dest))


if __name__ == "__main__":
    historical()
