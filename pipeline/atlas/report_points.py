"""Lookup by published identifiers only. Geometry and dates are evaluated *after* linking."""

from __future__ import annotations

import argparse
import csv
import io
import json
import math
import shutil
import sqlite3
import subprocess
from collections import Counter, defaultdict
from contextlib import closing
from datetime import date
from pathlib import Path
from tempfile import TemporaryDirectory
from zipfile import ZipFile

import duckdb
import shapely as sh
from pyproj import Proj, Transformer

from .optical import GIS, load_geometries, sha
from .strict import DESIGN, PIN, ROOT

SOURCES = {
    "fpa": (
        "https://www.fs.usda.gov/rds/archive/products/RDS-2013-0009.7/RDS-2013-0009.7_Data_Format4_SQLITE.zip",
        "a5d691bdbcf5a3de6a7e0d94380df311dd2c552645395312e55510424a7483fb",
    ),
    "nfdb": (
        "https://cwfis.cfs.nrcan.gc.ca/downloads/nfdb/fire_pnt/current_version/NFDB_point_txt.zip",
        "9eb4773dfc60cfcfe7d76efa0f2470cdd341f4967fbec8084041f3fab87f8be3",
    ),
}
RAW = Path("data/raw/evidence")
NAD83 = Transformer.from_crs(4269, 4326, always_xy=True)
US_TABLE = "Data/FPA_FOD_20260615.sqlite"


def archive(src, offline):
    url, digest = SOURCES[src]
    path = RAW / url.split("/")[-1]
    if not path.exists() and not offline:
        RAW.mkdir(exist_ok=True, parents=True)
        tmp = path.with_suffix(".part")
        subprocess.run(
            ["curl", "-fsSL", "--retry", "2", "--max-time", "300", "-o", str(tmp), url],
            check=True,
        )
        if sha(tmp) != digest:
            raise ValueError(f"Review changed {src} edition")
        tmp.replace(path)
    if sha(path) != digest:
        raise ValueError(f"Changed {src} archive")
    return path


def us_points(path, keys):
    # Only extract the pinned member, never arbitrary filenames in a ZIP.
    # The raw snapshot is already archived. Don't retain a second 1 GB copy.
    with TemporaryDirectory(dir=ROOT, prefix="fpa-") as folder:
        dbpath = Path(folder) / "FPA.sqlite"
        with ZipFile(path) as z, z.open(US_TABLE) as inp, dbpath.open("wb") as out:
            shutil.copyfileobj(inp, out)
        with closing(
            sqlite3.connect(
                f"{dbpath.resolve().as_uri()}?mode=ro&immutable=1", uri=True
            )
        ) as db:
            for key, fid, day, lon, lat in db.execute("""
                select MTBS_ID,FPA_ID,date(DISCOVERY_DATE),LONGITUDE,LATITUDE
                from Fires where mtbs_id is not null order by FOD_ID
            """):
                if key in keys:
                    yield key, (fid, day, lon, lat)


def ca_points(path, keys):
    with ZipFile(path) as z, z.open("NFDB_point_20260811.txt") as src:
        for r in csv.DictReader(
            io.TextIOWrapper(src, encoding="utf-8-sig", errors="replace")
        ):
            code = r["NFDBFIREID"]
            if code in keys:
                yield (
                    code,
                    (code, r["REP_DATE"][:10] or None, r["LONGITUDE"], r["LATITUDE"]),
                )


def report_keys():
    # WFIGS and MTBS supply IRWIN UUIDs. A non-unique bridge remains unresolved.
    bridge = defaultdict(set)
    keys = {}

    def uuid(raw):
        return (raw or "").strip("{}").upper()

    with duckdb.connect() as db:
        for (props,) in db.execute(
            "select properties from read_parquet(?)", [str(GIS / "mtbs.parquet")]
        ).fetchall():
            p = json.loads(props)
            token = uuid(p.get("irwin"))
            if token and p.get("code"):
                bridge[token].add(p["code"])
        for src in ("mtbs", "nifc", "ca"):
            for rid, props in db.execute(
                """
                select i.id, i.properties from read_parquet(?) i join read_json_auto(?) c
                on c.record=i.id and c.source=i.source
            """,
                [str(GIS / f"{src}.parquet"), str(DESIGN)],
            ).fetchall():
                p = json.loads(props)
                if src == "nifc":
                    ids = bridge[uuid(p.get("irwin"))]
                    keys[rid] = ("fpa", sorted(ids))
                else:
                    keys[rid] = (
                        "nfdb" if src == "ca" else "fpa",
                        [p["code"]] if p.get("code") else [],
                    )
    return keys


def evaluate_point(codes, data, start, end, world, region):
    if len(codes) != 1:
        return {"status": "ambiguous_key" if codes else "no_key"}
    code = codes[0]
    reports = data.get(code, [])
    info = {"key": code, "count": len(reports)}
    if len(reports) != 1:
        return dict(info, status="multiple" if reports else "no_match")
    rid, day, x, y = reports[0]
    info["id"] = rid
    if day:
        first = date.fromisoformat(start)
        reported = date.fromisoformat(day)
        info.update(
            day=day,
            days=(reported - first).days,
            in_window=first <= reported <= date.fromisoformat(end),
        )
    try:
        lon, lat = NAD83.transform(float(x), float(y))
    except (TypeError, ValueError):
        return dict(info, status="no_point")
    if not (
        math.isfinite(lon)
        and math.isfinite(lat)
        and -180 <= lon <= 180
        and 0 < lat < 90
        and lon != 0
    ):
        return dict(info, status="no_point")
    p = sh.Point(lon, lat)
    a, b = sh.from_wkb(world), sh.from_wkb(region)
    in_world, in_region = a.covers(p), b.covers(p)
    hit = ("neither", "world", "regional", "both")[int(in_world) + 2 * int(in_region)]
    # Local azimuthal equidistant projection centred on the reported point.
    # This is distance to the footprint, not a positional error measurement.
    local = Proj(proj="aeqd", lon_0=lon, lat_0=lat, ellps="WGS84", units="m")

    def gap(g, inside):
        if inside:
            return 0
        nearby = sh.transform(g, local, interleaved=False)
        return max(1, round(nearby.distance(sh.Point(0, 0))))

    return dict(
        info,
        status="located",
        location=hit,
        lon=round(lon, 7),
        lat=round(lat, 7),
        world_m=gap(a, in_world),
        regional_m=gap(b, in_region),
    )


def build(offline):
    if sha(DESIGN) != PIN:
        raise ValueError("Strict design changed")
    keys = report_keys()
    points = {}
    for src, fn in [("nfdb", ca_points), ("fpa", us_points)]:
        wanted = {
            code for kind, codes in keys.values() if kind == src for code in codes
        }
        points[src] = defaultdict(list)
        for code, item in fn(archive(src, offline), wanted):
            points[src][code].append(item)
    checked = {}
    for record, start, end, _, _, world, regional in load_geometries(DESIGN):
        if record not in keys:
            continue
        src, codes = keys[record]
        checked[record] = {
            "source": src,
            **evaluate_point(codes, points[src], start, end, world, regional),
        }
    if set(checked) != set(keys):
        raise ValueError("Lost point checks")
    for prefix in ("mtbs-", "nifc-", "ca-"):
        items = [r for k, r in checked.items() if k.startswith(prefix)]
        print(
            prefix,
            len(items),
            Counter(r.get("location", r["status"]) for r in items),
            "dated",
            sum("day" in r for r in items),
            "inside window",
            sum(bool(r.get("in_window")) for r in items),
        )
    dest = ROOT / "points.json"
    dest.write_text(
        json.dumps(checked, indent=2, sort_keys=True, allow_nan=False) + "\n"
    )
    print(sha(dest))


if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    parser.add_argument("--offline", action="store_true")
    build(parser.parse_args().offline)
