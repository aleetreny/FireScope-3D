"""Symmetric graph of evidence. Geometric agreement is never an identity rule."""

import argparse
import csv
import gzip
import shutil
import sqlite3
import uuid
from collections import defaultdict
from concurrent.futures import ProcessPoolExecutor
from contextlib import closing
from datetime import date
from pathlib import Path

import numpy as np
import orjson as js
import pyarrow as pa
import pyarrow.parquet as pq
import shapely as sh
from pyproj import Transformer

from pipeline.global_atlas.build import geometry, split_dateline
from pipeline.sources_v2.fetch import ROOT, fingerprint
from pipeline.sources_v2.records import read

GIS = ROOT / "gis"
PARTS = ROOT / "match"
PROJECT = Transformer.from_crs(4326, 6933, always_xy=True)
SOURCES = ("atlas", "effis", "icnf", "cems", "au", "ca", "mtbs", "nifc", "feds", "nbac", "ics209")


def prepare(sources=SOURCES):
    PARTS.mkdir(exist_ok=True)
    for src in sources:
        if src == "ics209":
            continue  # Approximate reporting points cannot establish polygon overlap.
        for old in PARTS.glob(f"[0-9][0-9][0-9][0-9]/{src}-*.parquet"):
            old.unlink()
        data = pq.ParquetFile(GIS / f"{src}.parquet")
        for i, b in enumerate(
            data.iter_batches(5000, columns=["id", "source", "year", "start", "end", "geometry"])
        ):
            rows = defaultdict(list)
            for r in b.to_pylist():
                y = r.pop("year")
                if not y or not r["geometry"]:
                    continue
                r["lo"] = r.pop("start")
                r["hi"] = r.pop("end")
                if r["lo"] and len(r["lo"]) >= 10:
                    r["lo"] = date.fromisoformat(r["lo"][:10]).toordinal()
                    r["hi"] = date.fromisoformat(r["hi"][:10]).toordinal() if r["hi"] else r["lo"]
                    if r["hi"] - r["lo"] > 366:
                        r["hi"] = r["lo"]
                else:
                    r["lo"] = r["hi"] = 0
                rows[y].append(r)
            for y, batch in rows.items():
                if 2001 <= y <= 2027:
                    folder = PARTS / str(y)
                    folder.mkdir(exist_ok=True)
                    pq.write_table(
                        pa.Table.from_pylist(batch), folder / f"{src}-{i}.parquet", compression="zstd"
                    )
        print(src, flush=True)


def project(g):
    g = sh.transform(g, PROJECT.transform, interleaved=False)
    if not g.is_valid:
        g = sh.make_valid(g, method="structure", keep_collapsed=False)
    return g


def overlap(a, b):
    if a.area <= 0 or b.area <= 0 or not a.intersects(b):
        return 0.0, 0.0
    common = a.intersection(b).area
    return common / (a.area + b.area - common), common / min(a.area, b.area)


def candidate(lo, hi, other, shape, weak=False):
    # No timestamp interpolation. With year-only records require substantial IoU.
    weak = weak or not lo or not other["lo"]
    gap = max(0, lo - other["hi"], other["lo"] - hi)
    if not weak and gap > 3:
        return None
    if "projected" not in other:
        other["projected"] = project(other["shape"])
    iou, fraction = overlap(project(shape), other["projected"])
    if iou < (0.50 if weak else 0.05) and (weak or fraction < 0.50):
        return None
    basis = "Same register year only" if weak else f"Interval gap {gap} d"
    return round(iou, 6), f"{basis}; EPSG:6933; smaller footprint covered {fraction:.1%}"


def local_rows(y):
    for p in sorted((PARTS / str(y)).glob("*.parquet")):
        for r in pq.read_table(p).to_pylist():
            g = sh.from_wkb(r.pop("geometry"))
            if not g.is_empty and g.area > 0:
                yield dict(r, shape=g, year=y)


def annual(job):
    y, root = job
    rows = list(local_rows(y))
    current = len(rows)
    # Allow late December to cross one annual boundary.
    for other in (y - 1, y + 1):
        first = date(y, 1, 1).toordinal()
        last = date(y, 12, 31).toordinal()
        rows.extend(
            r for r in local_rows(other) if r["lo"] and first - 3 <= r["hi"] and r["lo"] <= last + 159
        )
    tree = sh.STRtree([r["shape"] for r in rows])
    edges = []
    for i, a in enumerate(rows[:current]):
        for j in tree.query(a["shape"]):
            b = rows[j]
            if j <= i or a["source"] == b["source"] or b["year"] < y:
                continue
            if y != b["year"] and not a["lo"]:
                continue
            if match := candidate(a["lo"], a["hi"], b, a["shape"]):
                edges.append((a["id"], a["source"], b["id"], b["source"], "candidate", *match))
    if y <= 2025:
        archive = root / f"data/raw/global-atlas/globfire_{y}.gpkg.gz"
        expected = {
            line.split()[1]: line.split()[0]
            for line in Path("pipeline/global_atlas/SHA256SUMS").read_text().splitlines()
        }
        if fingerprint(archive)["sha256"] != expected[archive.name]:
            raise ValueError("unexpected GWIS edition")
        gpkg = PARTS / f"{y}.gpkg"
        try:
            with gzip.open(archive) as f, gpkg.open("wb") as out:
                shutil.copyfileobj(f, out, 1024 * 1024)
            with closing(sqlite3.connect(f"file:{gpkg}?mode=ro", uri=True)) as db:
                cur = db.execute("SELECT id,initialdate,finaldate,geom FROM ba")
                count = 0
                while batch := cur.fetchmany(5000):
                    count += len(batch)
                    extent = np.frombuffer(b"".join(r[3][8:40] for r in batch), dtype="<f8").reshape(-1, 4)
                    indices = tree.query(sh.box(*extent[:, [0, 2, 1, 3]].T))
                    for i, j in indices.T:
                        k, t0, t1, blob = batch[i]
                        b = rows[j]
                        lo = date.fromisoformat(t0[:10]).toordinal()
                        hi = date.fromisoformat(t1[:10]).toordinal()
                        if b["lo"] and max(b["lo"] - hi, lo - b["hi"]) > 3:
                            continue
                        geom = sh.from_wkb(geometry(blob))
                        if extent[i, 1] - extent[i, 0] > 180:
                            geom = split_dateline(geom)
                        if match := candidate(lo, hi, b, geom):
                            edges.append(
                                (f"{y}/{k}", "globfire", b["id"], b["source"], "candidate", *match)
                            )
                if count != len(np.load(ROOT / f"world/{y}.npz")["id"]):
                    raise ValueError("GWIS count")
        finally:
            gpkg.unlink(missing_ok=True)
    (PARTS / f"{y}.json").write_bytes(js.dumps(edges))
    return y, len(edges)


def identifiers(root):
    # Explicit source identifiers, never names, hectares or intersection alone.
    groups = defaultdict(list)
    for r in pq.read_table(GIS / "nbac.parquet", columns=["id", "properties"]).to_pylist():
        groups[js.loads(r["properties"])["code"]].append(r["id"])
    for k, parts in groups.items():
        for i, a in enumerate(parts):
            for b in parts[i + 1 :]:
                yield (
                    a,
                    "nbac",
                    b,
                    "nbac",
                    "part",
                    None,
                    "Separate administrative pieces sharing NBAC GID " + k,
                )
    irwin = defaultdict(list)
    for src in ("atlas", "mtbs", "nifc"):
        for r in pq.read_table(GIS / f"{src}.parquet", columns=["id", "source", "properties"]).to_pylist():
            p = js.loads(r["properties"])
            if r["source"] == "medeu" and p.get("effisId"):
                yield (
                    r["id"],
                    "medeu",
                    "effis-" + str(p["effisId"]),
                    "effis",
                    "same_id",
                    None,
                    "Published MedEU EFFIS_id",
                )
            if p.get("irwin"):
                try:
                    k = uuid.UUID(p["irwin"])
                except ValueError:
                    continue
                if k.int:
                    irwin[k].append((src, r["id"]))
    for k, group in irwin.items():
        for src, a in group:
            for dst, b in group:
                if src < dst:
                    yield (a, src, b, dst, "same_id", None, f"Shared IRWIN UUID {k}; different products")
    with (root / "data/processed/portugal-links/pt_firesprd_icnf_candidates.csv").open() as f:
        for row in csv.DictReader(f):
            if row["matched_incident_id"] and row["id_match_type"] != "none":
                yield (
                    row["pt_id"],
                    "pt",
                    row["icnf_record_id"],
                    "icnf",
                    "candidate",
                    float(row["iou_epsg3035"]),
                    "PT-FireSprd / ICNF "
                    + row["id_match_type"]
                    + " "
                    + row["matched_incident_id"]
                    + "; full footprint EPSG:3035",
                )
    with (root / "data/processed/us-reports/gofer.csv").open() as f:
        for r in csv.DictReader(f):
            if r["incident"]:
                yield (
                    r["gofer"],
                    "gofer",
                    r["incident"],
                    "ics209",
                    "candidate",
                    None,
                    "ICS-209-PLUS "
                    + r["status"]
                    + "; calendar difference "
                    + r["calendar_difference"]
                    + " d",
                )


def combine(root):
    edges = {}
    for y in range(2002, 2027):
        for e in read(PARTS / f"{y}.json"):
            edges[tuple(sorted([e[0], e[2]]))] = e
    for a, src, b, dst, relation, iou, basis in identifiers(root):
        key = tuple(sorted([a, b]))
        if key in edges and iou is None:
            iou = edges[key][5]
            basis += "; " + edges[key][6]
        edges[key] = (a, src, b, dst, relation, iou, basis)
    names = ("a", "sourceA", "b", "sourceB", "relation", "iou", "basis")
    pq.write_table(
        pa.table(dict(zip(names, zip(*edges.values())))), GIS / "links.parquet", compression="zstd"
    )


if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    parser.add_argument("root", type=Path)
    parser.add_argument("--resume", action="store_true")
    args = parser.parse_args()
    if not args.resume:
        prepare()
    with ProcessPoolExecutor(max_workers=4) as pool:
        jobs = [
            (y, args.root)
            for y in reversed(range(2002, 2027))
            if not args.resume or not (PARTS / f"{y}.json").exists()
        ]
        for result in pool.map(annual, jobs):
            print(result, flush=True)
    combine(args.root)
