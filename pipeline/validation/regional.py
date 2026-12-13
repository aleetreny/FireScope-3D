import collections
import csv
import itertools
import json
import os
import subprocess
import sys
from pathlib import Path

import numpy as np
import pyarrow.parquet as pq
import shapely as sh

src = Path(os.environ.get("ATLAS_GIS", "data/cache/v2/gis"))
out = Path(os.environ.get("QA_OUT", "data/cache/consolidacion/current"))
out.mkdir(parents=True, exist_ok=True)
staged = Path(os.environ.get("ATLAS_DATA", "data/cache/staged"))
manifest = json.loads((staged / "atlas/v2/expanded/index.json").read_text())


def positions(name):
    file = pq.ParquetFile(src / (name + ".parquet"))
    rows = {}
    for b in file.iter_batches(8192, columns=["id", "lon", "lat", "geometry"]):
        has_geom = [
            g is not None and not sh.from_wkb(g).is_empty
            if x is None
            else g is not None
            for x, g in zip(b["lon"].to_pylist(), b["geometry"].to_pylist())
        ]
        for k, x, y, g in zip(
            *(b[k].to_pylist() for k in ["id", "lon", "lat"]), has_geom
        ):
            assert k not in rows
            rows[k] = (x, y, g and name != "ics209")
    return rows


assert not sys.flags.optimize
ids = {s["id"]: positions(s["id"]) for s in manifest["sources"]}
# A link to a map in the archive must resolve to that exact public record.
archive = json.loads((staged / "atlas/v2/two-clocks/index.json").read_text())
products = [p["product"] for a in archive["areas"] for p in a["products"]]
assert len(set(products)) == len(products)
assert set(products) == ids["cems"].keys()
print(len(products), "Copernicus archive IDs match the GIS and regional catalogue")
stats = {k: collections.Counter() for k in ids}
errors = []
with subprocess.Popen(
    ["node", "--experimental-strip-types", "frontend/scripts/qa/regional-edition.mjs"],
    stdout=subprocess.PIPE,
) as proc:
    while chunk := list(itertools.islice(proc.stdout, 3072)):
        geo = []
        labels = []
        markers = []
        for line in chunk:
            meta, raw = line.rstrip().split(b"\t")
            rid, source, x, y, fix, restored, marker = json.loads(meta)
            s = stats[source]
            s["total"] += 1
            if fix:
                s["corrected"] += 1
            a, b, poly = ids[source].pop(rid)
            assert (x, y) == (
                (None, None) if a is None else (round(a, 6), round(b, 6))
            ), rid
            assert poly == (raw != b"null"), rid
            if not poly:
                s["no_position" if x is None else "point_only"] += 1
                continue
            s["polygons"] += 1
            if restored:
                s["restored"] += 1
            markers.append(marker)
            geo.append(raw)
            labels.append((source, rid, x, y))
        if geo:
            g = sh.from_geojson(geo)
            contained = sh.covers(g, sh.points(markers))
            assert contained.all(), labels[np.nonzero(~contained)[0][0]]
            valid = sh.is_valid(g) & (sh.area(g) > 0)
            for i in np.nonzero(~valid)[0]:
                source, rid, *_ = labels[i]
                stats[source]["invalid"] += 1
                errors.append((rid, sh.is_valid_reason(g[i])))
            pts = sh.points([(x, y) for _, _, x, y in labels])
            for i in np.nonzero(~sh.covers(g, pts))[0]:
                source, rid, x, y = labels[i]
                stats[source]["point_outside"] += 1
                m = 111132.0
                if sh.distance(pts[i], g[i]) * m * np.cos(y * np.pi / 180) > 1000:
                    stats[source]["beyond_1km_proxy"] += 1
    assert proc.wait() == 0
assert all(not x for x in ids.values())
with open(out / "archivos-regionales.csv", "w", newline="") as f:
    fields = [
        "total",
        "polygons",
        "point_only",
        "no_position",
        "corrected",
        "restored",
        "invalid",
        "point_outside",
        "beyond_1km_proxy",
    ]
    w = csv.writer(f)
    w.writerow(["source", *fields])
    for src, s in stats.items():
        w.writerow([src, *[s[k] for k in fields]])
results = {
    "total": sum(stats.values(), collections.Counter()),
    "sources": stats,
    "invalid": errors,
}
(out / "regional-final.json").write_text(json.dumps(results, indent=2))
assert (
    results["total"]["polygons"]
    == manifest["withGeometry"] + results["total"]["restored"]
)
assert results["total"]["no_position"] == manifest["total"] - manifest["positioned"]
print(results["total"], len(errors), errors[:2])
assert sum(s["total"] for s in stats.values()) == manifest["total"] and not errors
