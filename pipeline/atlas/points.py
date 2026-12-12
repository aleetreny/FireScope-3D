"""Full GlobFire point registry. Annual 16-byte records in JSON grid order.

Binary outputs belong in a GitHub release. Rebuild using the same geometry
stack as the grid and reject any revision whose group sizes don't match.
"""
from collections import defaultdict
from concurrent.futures import ProcessPoolExecutor
from contextlib import closing
from datetime import date
import gzip
from hashlib import sha256
import json
from math import floor
import shutil
import sqlite3
from struct import Struct
from zipfile import ZipFile, ZipInfo, ZIP_DEFLATED

from pipeline.global_atlas.build import acquire, CACHE, OUT, YEARS, scan

PACK = Struct("<IIHHHH")
DEST = CACHE / "points"


def encode(row, origin):
    ha, code, _, x, y, start, end = row
    frac = lambda v: round((v - floor(v)) * 65535)
    if int(ha) != ha:
        raise ValueError("Expected integral GWIS hectares")
    return PACK.pack(code, int(ha), (date.fromisoformat(start)-origin).days, (date.fromisoformat(end)-origin).days, frac(x), frac(y))


def points(year):
    grid = json.loads((OUT / f"{year}.json").read_text())["grid"]
    path = DEST / f"{year}.bin"
    origin = date(year, 1, 1)
    dbpath = DEST / f"{year}.gpkg"
    cells = defaultdict(bytearray)
    try:
        with gzip.open(acquire(f"globfire_{year}.gpkg.gz")) as source, dbpath.open("wb") as dest:
            shutil.copyfileobj(source, dest, 1024**2)
        with closing(sqlite3.connect(f"{dbpath.as_uri()}?mode=ro", uri=True)) as db:
            actual, _, _ = scan(db, year, visit=lambda row: cells[floor(row[3]), floor(row[4])].extend(encode(row, origin)))
            if grid != actual:
                raise ValueError(f"Point cells do not match the published grid for {year}")
    finally:
        dbpath.unlink(missing_ok=True)
    with path.open("wb") as out:
        for x, y, count in grid:
            buf = cells[floor(x), floor(y)]
            if len(buf) != PACK.size*count:
                raise ValueError(f"Incomplete cell in {year}")
            out.write(buf)
    print(year, path.stat().st_size, flush=True)


def main():
    DEST.mkdir(exist_ok=True, parents=True)
    with ProcessPoolExecutor(2) as pool:
        list(pool.map(points, YEARS))
    dest = CACHE / "globfire-points.zip"
    with ZipFile(dest, "w") as archive:
        for year in YEARS:
            info = ZipInfo(f"{year}.bin", date_time=(2026, 7, 1, 0, 0, 0))
            archive.writestr(info, (DEST/info.filename).read_bytes(), compress_type=ZIP_DEFLATED)
    print(dest.stat().st_size, sha256(dest.read_bytes()).hexdigest())


if __name__ == "__main__":
    main()
