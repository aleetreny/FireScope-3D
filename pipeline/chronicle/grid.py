"""Build the south-to-north, then west-to-east support of each reference event."""

import gzip
import json
import subprocess
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path

import numpy as np
import shapely as sh

from .acquire import OUT, ROOT, digest
from .codec import POINT

GRID = OUT / "grid"
SHAPES = OUT.parent / "global-geometry"
POINTS = OUT.parent / "global-atlas/points"
YEARS = range(2002, 2026)


def registry(year):
    return np.fromfile(POINTS / f"{year}.bin", dtype=POINT)


def positions(keys):
    lat = (keys // 86400 + 0.5 - 21600) / 240
    lon = (keys % 86400 + 0.5 - 43200) / (240 * np.cos(np.deg2rad(lat)))
    return lon, lat


def geographic_cell(lon, lat):
    y = np.floor(lat * 240) + 21600
    x = np.floor(lon * 240 * np.cos(np.deg2rad(lat))) + 43200
    if not ((x >= 0) & (x < 86400) & (y >= 0) & (y < 43200)).all():
        raise ValueError("Position outside global grid")
    return (y * 86400 + x).astype("<u4")


def seam_cells(r):
    geo = sh.symmetric_difference_all(
        [
            sh.make_valid(sh.Polygon(line), method="structure", keep_collapsed=False)
            for line in r["rings"]
        ]
    )
    w, s, e, n = geo.bounds
    xs = []
    for y in range(int(np.floor(240 * s)), int(np.ceil(240 * n))):
        lat = (y + 0.5) / 240
        scale = np.cos(np.deg2rad(lat)) * 240
        for a, b in [(w, e), (w - 360, e - 360), (w + 360, e + 360)]:
            for x in range(int(np.floor(a * scale)), int(np.ceil(b * scale))):
                lon = (x + 0.5) / scale
                if -180 <= lon < 180 and sh.contains_xy(
                    geo, lon + round((r["lon"] - lon) / 360) * 360, lat
                ):
                    xs.append((y + 21600) * 86400 + x + 43200)
    return np.array(sorted(set(xs)), dtype="<u4")


def raster(year):
    meta = next(
        r for r in json.loads((SHAPES / "index.json").read_bytes())["years"] if r["year"] == year
    )
    source = SHAPES / f"{year}.bin"
    if digest(source) != meta["sha256"] or digest(POINTS / f"{year}.bin") != meta["pointsSHA256"]:
        raise ValueError("Mismatched GlobFire edition")
    raw = GRID / f"{year}.tmp"
    file = GRID / f"{year}.keys"
    sizes = GRID / f"{year}.counts"
    raw.write_bytes(gzip.decompress(source.read_bytes()))
    subprocess.check_output([GRID / "lattice", raw, file, sizes])
    raw.unlink()
    points = registry(year)
    counts = np.fromfile(sizes, dtype="<u4")
    if (counts == 0).any():
        exceptions = {
            int(r["id"]): r
            for r in json.loads((ROOT / "data/processed/dateline.json").read_bytes())[str(year)]
        }
        keys = np.fromfile(file, dtype="<u4")
        for idx in np.flatnonzero(counts == 0)[::-1]:
            cells = seam_cells(exceptions[int(points["id"][idx])])
            keys = np.insert(keys, int(counts[:idx].sum()), cells)
            counts[idx] = len(cells)
        counts.tofile(sizes)
        keys.tofile(file)
    assert len(counts) == len(points) and counts.min() > 0 and file.stat().st_size == 4 * counts.sum()
    print(year, len(points), counts.sum(), counts.max(), flush=True)


if __name__ == "__main__":
    GRID.mkdir(parents=True, exist_ok=True)
    subprocess.run(
        ["c++", "-O3", "-std=c++17", Path(__file__).with_name("lattice.cpp"), "-o", GRID / "lattice"],
        check=True,
    )
    with ThreadPoolExecutor(4) as pool:
        list(pool.map(raster, reversed(YEARS)))
