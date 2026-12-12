"""Build the static Fireline Atlas layer from the pinned GWIS final perimeters."""
from __future__ import annotations

import argparse
from collections import Counter
from concurrent.futures import ProcessPoolExecutor
from contextlib import closing
from datetime import date
import gzip
import hashlib
import json
from math import floor
from pathlib import Path
import shutil
import sqlite3
import subprocess

import numpy as np
import shapely as shp
from shapely.affinity import translate

ROOT = Path(__file__).resolve().parents[2]
RAW = ROOT / "data/raw/global-atlas"
CACHE = ROOT / "data/cache/global-atlas"
OUT = ROOT / "data/processed/global-atlas"
YEARS = range(2002, 2026)
URL = "https://gwis.jrc.ec.europa.eu/apps/country.profile/downloads"
BASE = "https://gwis.jrc.ec.europa.eu/downloads/country.profile/"
SOURCE = "European Commission, JRC / GWIS · GlobFire final perimeters (MODIS MCD64A1 C6.1)"
NOTES = (
    "One event per representative point in a 1° cell, by start year. "
    "Counts are not burned area or ignition locations. Individual events include the "
    "250 largest worldwide and the largest ≥1,000 ha in each 3° cell. "
    "Simplified outer rings only. Dates and hectares come from GWIS. "
    "Reprocessed 2002–2025 series, incompatible with earlier GlobFire releases."
)


def acquire(name: str) -> Path:
    """Keep the exact release. Refuse changed upstream files and corrupt local copies."""
    checksums = Path(__file__).with_name("SHA256SUMS").read_text().splitlines()
    expected = {file: digest for digest, file in map(str.split, checksums)}[name]
    target = RAW / name
    path = target if target.exists() else target.with_suffix(target.suffix + ".part")
    if path != target:
        subprocess.run(["curl", "-fsSL", "--retry", "4", "--continue-at", "-",
                        "--output", str(path), BASE + name], check=True)
    with path.open("rb") as src:
        if hashlib.file_digest(src, "sha256").hexdigest() != expected:
            raise ValueError(f"{path}: SHA-256 mismatch, check the GWIS release")
    if path != target:
        path.replace(target)
    return target


def geometry(blob: bytes) -> bytes:
    # This release uses little-endian GeoPackage Binary, XY envelope, EPSG:4326.
    if not blob or blob[:8] != b"GP\x00\x03\xe6\x10\x00\x00":
        raise ValueError("Unexpected or missing GeoPackage geometry header")
    return blob[40:]


def split_dateline(shape):
    """Unwrap short edges crossing ±180°, then cut into two WGS84 hemispheres."""
    def unwrap(coords):
        coords[:, 0] %= 360
        return coords

    local = shp.transform(shape, unwrap)
    east = local.intersection(shp.box(0, -90, 180, 90))
    west = local.intersection(shp.box(180, -90, 360, 90))
    pieces = shp.get_parts([east, translate(west, xoff=-360)])
    return shp.MultiPolygon([p for p in pieces if p.geom_type == "Polygon" and p.area])


def scan(db: sqlite3.Connection, year: int, visit=None):
    if db.execute("PRAGMA quick_check").fetchall() != [("ok",)]:
        raise ValueError(f"{year}: SQLite quick_check failed")
    metadata = db.execute(
        "SELECT geometry_type_name, srs_id FROM gpkg_geometry_columns "
        "WHERE table_name='ba' AND column_name='geom'"
    ).fetchall()
    if metadata != [("MULTIPOLYGON", 4326)]:
        raise ValueError(f"{year}: unexpected geometry metadata")
    count, = db.execute("SELECT feature_count FROM gpkg_ogr_contents WHERE table_name='ba'").fetchone()
    ids = []
    cells = Counter()
    candidates = []
    rows = db.execute("SELECT fid,id,initialdate,finaldate,area_ha,geom FROM ba")
    while batch := rows.fetchmany(4096):
        shapes = shp.from_wkb([geometry(row[-1]) for row in batch])
        bounds = shp.bounds(shapes)
        for i in np.flatnonzero(bounds[:, 2] - bounds[:, 0] > 180):
            shapes[i] = split_dateline(shapes[i])
        points = shp.get_coordinates(shp.point_on_surface(shapes)).round(6)
        if (points.shape != (len(batch), 2) or not np.isfinite(points).all()
                or (np.abs(points) >= [180, 90]).any()):
            raise ValueError(f"{year}: missing or out-of-range representative point")
        for (fid, code, start, end, ha, _), (x, y) in zip(batch, points.tolist()):
            start, end = date.fromisoformat(start[:10]), date.fromisoformat(end[:10])
            if start.year != year or start > end or not ha or ha <= 0:
                raise ValueError(f"{year}: bad dates or area at fid {fid}")
            ids.append(code)
            cells[floor(x), floor(y)] += 1
            if visit is not None:
                visit((ha, code, fid, x, y, start.isoformat(), end.isoformat()))
            if ha >= 1000:
                candidates.append((ha, code, fid, x, y, start.isoformat(), end.isoformat()))
    if not count or count != len(ids) or count != sum(cells.values()):
        raise ValueError(f"{year}: incomplete GeoPackage")
    grid = [[x + 0.5, y + 0.5, n] for (x, y), n in sorted(cells.items())]
    return grid, candidates, np.asarray(ids, dtype=np.int64)


def select(candidates, limit=250):
    """Keep the global leaders plus the largest qualifying event per 3° cell."""
    seen = set()
    for rank, row in enumerate(sorted(candidates, key=lambda c: (-c[0], c[1]))):
        cell = (floor(row[3] / 3), floor(row[4] / 3))
        if rank < limit or cell not in seen:
            yield row
            seen.add(cell)


def outlines(shape, ha, lon, lat):
    # Render only exteriors. Simplifying components separately avoids connecting
    # disjoint burns and keeps very large events within the static site's budget.
    if shape.bounds[2] - shape.bounds[0] > 180:
        shape = split_dateline(shape)
    shells = shp.polygons(shp.get_exterior_ring(shp.get_parts(shape)))
    tolerance = 0.0045 * (ha / 20_000) ** 0.25
    marker = shp.Point(lon, lat)
    for attempt in range(9):
        simple = shp.simplify(shells, tolerance, preserve_topology=False)
        parts = shp.get_parts(simple)
        parts = parts[~shp.is_empty(parts)]
        if len(parts):
            decimals = 4 if attempt < 2 else 6
            snapped = shp.set_precision(parts, 10.0 ** -decimals)
            pieces = shp.get_parts(snapped)
            pieces = pieces[~shp.is_empty(pieces)]
            rings = [shp.get_coordinates(r).round(decimals).tolist()
                     for r in shp.get_exterior_ring(pieces)]
            if any(shp.Polygon(r).covers(marker) for r in rings):
                return rings
        tolerance /= 2
    raise ValueError(f"No drawable perimeter around {lon}, {lat}")


def build_year(db, year):
    grid, candidates, ids = scan(db, year)
    events = []
    for ha, code, fid, lon, lat, start, end in select(candidates):
        blob, = db.execute("SELECT geom FROM ba WHERE fid=?", (fid,)).fetchone()
        rings = outlines(shp.from_wkb(geometry(blob)), ha, lon, lat)
        events.append(dict(id=str(code), lon=lon, lat=lat, start=start, end=end, ha=ha, rings=rings))
    content = json.dumps(dict(grid=grid, events=events), separators=(",", ":"), allow_nan=False)
    row = dict(year=year, count=len(ids), file=f"{year}.json", shown=len(events),
               minHa=events[-1]["ha"], download=BASE + f"globfire_{year}.gpkg.gz")
    return row, content, ids


def process(year):
    compressed = acquire(f"globfire_{year}.gpkg.gz")
    gpkg = CACHE / f"{year}.gpkg"
    try:
        with gzip.open(compressed) as src, gpkg.open("wb") as dst:
            shutil.copyfileobj(src, dst, 1024 * 1024)
        with closing(sqlite3.connect(f"{gpkg.as_uri()}?mode=ro", uri=True)) as db:
            row, content, ids = build_year(db, year)
    finally:
        gpkg.unlink(missing_ok=True)
    print(year, row["count"], row["shown"], len(content), flush=True)
    return row, content, ids


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--jobs", type=int, default=2, help="concurrent years")
    args = parser.parse_args()
    RAW.mkdir(parents=True, exist_ok=True)
    CACHE.mkdir(parents=True, exist_ok=True)
    acquire("GF_README.txt")
    with ProcessPoolExecutor(max_workers=args.jobs) as pool:
        results = list(pool.map(process, YEARS))
    ids = np.concatenate([ids for _, _, ids in results])
    if len(np.unique(ids)) != len(ids):
        raise ValueError("Duplicate GlobFire IDs across the archive")
    index = dict(source=SOURCE, url=URL, years=[row for row, _, _ in results], notes=NOTES)
    files = {row["file"]: content for row, content, _ in results}
    files["index.json"] = json.dumps(index, ensure_ascii=False, indent=2) + "\n"
    size = sum(len(data.encode()) for data in files.values())
    if size > 60_000_000:
        raise ValueError(f"Atlas exceeds budget: {size} bytes")
    OUT.mkdir(parents=True, exist_ok=True)
    for name, data in files.items():
        tmp = CACHE / (name + ".tmp")
        tmp.write_text(data, encoding="utf-8")
        tmp.replace(OUT / name)
    print(f"{len(ids):,} events, {sum(row['shown'] for row in index['years']):,} shown, {size:,} bytes")


if __name__ == "__main__":
    main()
