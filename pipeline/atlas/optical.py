"""Blinded optical contrast on a fixed crosswalk sample. No incident identities inferred."""

from __future__ import annotations

import argparse
import hashlib
import json
import math
import subprocess
from concurrent.futures import ThreadPoolExecutor
from datetime import date, timedelta
from threading import Lock
from time import monotonic, sleep
from urllib.parse import urlencode

import duckdb
import numpy as np
import rasterio
import shapely as sh
from rasterio.features import rasterize
from rasterio.transform import from_bounds
from scipy.ndimage import distance_transform_edt

from .overlap import CACHE, GIS, sha

HOST = "https://planetarycomputer.microsoft.com/api/"
OBS = CACHE / "landsat"
SAMPLE_SHA = "0f4f5005fdc2667dba5cafa751e9c9e539c8b862c586b88956a4ed23dee66ff1"
WINDOW = 56
LOCK = Lock()
LAST = 0.0
INTERVAL = 0.34


def get(url, path, offline):
    global LAST
    if path.exists():
        return
    failed = path.with_suffix(".failed")
    if offline:
        if failed.is_file():
            raise OSError(failed.read_text())
        raise FileNotFoundError(path)
    for i in range(3):
        with LOCK:
            sleep(max(0, LAST + INTERVAL - monotonic()))
            LAST = monotonic()
        reply = subprocess.run(
            [
                "curl",
                "-fsS",
                "--max-time",
                "28",
                "-o",
                str(path.with_suffix(".part")),
                "-w",
                "%{http_code}",
                url,
            ],
            capture_output=True,
            check=False,
        )
        if not reply.returncode:
            path.with_suffix(".part").replace(path)
            return
        if reply.stdout in (b"400", b"404"):
            break
        if reply.stdout == b"429":
            with LOCK:
                LAST = max(LAST, monotonic() + 12 * 2**i)
        sleep((12 if reply.stdout == b"429" else 1) * 2**i)
    error = f"HTTP {reply.stdout.decode()} ({reply.returncode})"
    failed.write_text(error)
    raise OSError(error)


def targets():
    design = CACHE / "design.json"
    if sha(design) != SAMPLE_SHA:
        raise ValueError(
            "Changed sampling frame. Review the design before collecting scenes."
        )
    # Filter the large regional geometries before joining, one archive at a time.
    return load_geometries(design)


def load_geometries(design):
    roster = json.loads(design.read_text())
    with duckdb.connect() as db:
        db.execute("SET threads=2")
        regions = {}
        for src in sorted({row["source"] for row in roster}):
            ids = [row["record"] for row in roster if row["source"] == src]
            regions.update(
                db.execute(
                    "SELECT id,geometry FROM read_parquet(?) WHERE id IN (SELECT unnest(?))",
                    [str(GIS / (src + ".parquet")), ids],
                ).fetchall()
            )
        rows = db.execute(
            """
            select d.record, g.start, g."end", i.start, i."end", g.geometry
            from read_json_auto(?) d join read_parquet(?) g using(year,event)
            join read_parquet(?) i on i.id=d.record and d.source=i.source
            order by d.record
        """,
            [str(design), str(CACHE / "world-*.parquet"), str(GIS / "index.parquet")],
        ).fetchall()
        return [(*row, regions[row[0]]) for row in rows]


def bounds(g, r):
    w, s, e, n = sh.total_bounds([g, r])
    mx = 111320 * math.cos(math.radians((s + n) / 2))
    my = 111132
    box = (w - 1550 / mx, s - 1550 / my, e + 1550 / mx, n + 1550 / my)
    width, height = (e - w) * mx + 3100, (n - s) * my + 3100
    scale = max(30, width / 256, height / 256)
    return (
        tuple(round(float(v), 7) for v in box),
        max(1, int(width / scale)),
        max(1, int(height / scale)),
    )


def scenes(
    path, box, lo, hi, offline, platforms=("LC08_", "LC09_"), *, min_fraction=0.50
):
    start, end = lo - timedelta(days=WINDOW), hi + timedelta(days=WINDOW)
    query = urlencode(
        {
            "collections": "landsat-c2-l2",
            "bbox": ",".join(map(str, box)),
            "datetime": f"{start}T00:00:00Z/{end}T23:59:59Z",
            "limit": 250,
            "fields": "id,properties.datetime,properties.eo:cloud_cover,geometry,-assets,-links",
        },
        safe=",:/",
    )
    url = HOST + "stac/v1/search?" + query
    file = path / "items.json"
    get(url, file, offline)
    area = sh.box(*box)
    rows = []
    for item in json.loads(file.read_text())["features"]:
        if not item["id"].startswith(platforms) or not item["id"].endswith("_T1"):
            continue
        p = item["properties"]
        when = date.fromisoformat(p["datetime"][:10])
        gap = max((lo - when).days, (when - hi).days)
        if gap < 1 or gap > WINDOW:
            continue
        coverage = (
            sh.from_geojson(json.dumps(item["geometry"])).intersection(area).area
            / area.area
        )
        if coverage < min_fraction:
            continue
        cloud = float(p["eo:cloud_cover"])
        cost = gap + 0.8 * cloud + 120 * (1 - coverage)
        rows.append((cost, item["id"], when, cloud))
    return sorted(rows), {"search": url, "items_sha256": sha(file)}


def reflectance(bands):
    nir, swir, qa, sat = bands
    # Landsat C2 L2 SR. Remove fill, dilated cloud, cirrus (unused on TM/ETM+), cloud, shadow, snow,
    # water and saturation or terrain occlusion. Never interpolate the quality flags.
    clear = ((qa & 191) == 0) & (sat == 0)
    for band in (nir, swir):
        clear &= (band >= 7273) & (band <= 43636)
    a, b = [x.astype("f8") * 0.0000275 - 0.2 for x in (nir, swir)]
    return np.divide(
        a - b, a + b, where=clear & (a + b > 0), out=np.full(a.shape, np.nan)
    )


def load_crop(path, item, box, width, height, transform, offline):
    name = item[1]
    url = (
        HOST
        + "data/v1/item/crop/"
        + ",".join(map(str, box))
        + f"/{width}x{height}.tif?collection=landsat-c2-l2&item={name}&assets=nir08&assets=swir22&assets=qa_pixel&assets=qa_radsat&return_mask=false&resampling=nearest"
    )
    file = path / (name + ".tif")
    get(url, file, offline)
    with rasterio.open(file) as ds:
        if (
            ds.count != 4
            or ds.dtypes != ("uint16",) * 4
            or ds.crs.to_epsg() != 4326
            or ds.width != width
            or ds.height != height
            or not ds.transform.almost_equals(transform, precision=1e-8)
        ):
            raise ValueError("Invalid crop")
        return reflectance(ds.read()), {
            "id": name,
            "day": item[2].isoformat(),
            "cloud": item[3],
            "crop": url,
            "sha256": sha(file),
        }


def zone(mask, delta):
    keep = mask & np.isfinite(delta)
    n = int(mask.sum())
    good = int(keep.sum())
    enough = good >= 20 and good >= n / 2
    return {
        "total": n,
        "valid": good,
        "median": round(float(np.median(delta[keep])), 6) if enough else None,
    }


def evaluate(row, offline=False, *, root=OBS, platforms=("LC08_", "LC09_")):
    key, a, b, c, d, world, regional = row
    folder = root / hashlib.sha256(key.encode()).hexdigest()[:20]
    folder.mkdir(exist_ok=True, parents=True)
    dated = bool(c and len(c) >= 10)
    lo, hi = date.fromisoformat(a), date.fromisoformat(b)
    if dated:
        lo = min(lo, date.fromisoformat(c[:10]))
        hi = max(hi, date.fromisoformat((d or c)[:10]))
    out = {
        "regional_dated": dated,
        "first": str(lo),
        "last": str(hi),
        "attempts": [],
        "failures": [],
    }
    if (hi - lo).days > 120 or (dated and d and d[:10] < c[:10]):
        return dict(out, status="date_extent")
    g, r = sh.from_wkb(world), sh.from_wkb(regional)
    box, width, height = bounds(g, r)
    transform = from_bounds(*box, width, height)
    out.update(box=box, width=width, height=height)

    def grid(poly):
        return rasterize(
            [(poly, 1)], out_shape=(height, width), transform=transform, dtype="uint8"
        ).astype(bool)

    left, right = grid(g), grid(r)
    dx = transform.a * 111320 * math.cos(math.radians((box[1] + box[3]) / 2))
    dy = -transform.e * 111132
    out["spacing_m"] = round(max(dx, dy), 1)
    if max(dx, dy) > 300:
        return dict(out, status="grid_extent")
    distance = distance_transform_edt(~(left | right), sampling=[dy, dx])
    inside, outside = left & right, (distance >= 300) & (distance <= 1500)
    if min(inside.sum(), outside.sum()) < 20:
        return dict(out, status="insufficient_area")
    rows, search = scenes(folder, box, lo, hi, offline, platforms)
    out.update(search)
    sides = []
    for before in (True, False):
        side = []
        for item in [q for q in rows if (q[2] < lo) == before][:2]:
            try:
                arr, meta = load_crop(
                    folder, item, box, width, height, transform, offline
                )
            except FileNotFoundError:
                raise
            except OSError as exc:
                out["failures"].append([item[1], str(exc)])
                continue
            valid = np.isfinite(arr)
            quality = min(float(valid[inside].mean()), float(valid[outside].mean()))
            out["attempts"].append(meta)
            side.append((arr, meta))
            if quality >= 0.85:
                break
        if not side:
            return dict(
                out, status="request_failed" if out["failures"] else "no_scenes"
            )
        sides.append(side)

    # Choose by joint clear coverage only, never by NBR, its sign or the crosswalk score.
    def quality(pair):
        valid = np.isfinite(pair[0][0]) & np.isfinite(pair[1][0])
        return min(valid[inside].mean(), valid[outside].mean())

    pre, post = max(((p, q) for p in sides[0] for q in sides[1]), key=quality)
    delta = pre[0] - post[0]
    out.update(
        before=pre[1],
        after=post[1],
        common=zone(inside, delta),
        control=zone(outside, delta),
        only_world=zone(left & ~right, delta),
        only_regional=zone(right & ~left, delta),
    )
    m, n = out["common"]["median"], out["control"]["median"]
    if m is None or n is None:
        return dict(out, status="poor_coverage")
    return dict(out, status="measured", contrast=round(m - n, 6))


def main(offline=False):
    work = targets()
    if len(work) != 301 or len({r[0] for r in work}) != 301:
        raise ValueError("Incomplete sample")

    def run(row):
        try:
            result = evaluate(row, offline)
        except OSError as error:
            if offline:
                raise
            result = {"status": "request_failed", "failures": [str(error)]}
        print(row[0], result["status"], result.get("contrast"), flush=True)
        return row[0], result

    with ThreadPoolExecutor(2) as pool:
        output = dict(pool.map(run, work))
    report = json.dumps(output, sort_keys=True, indent=2, allow_nan=False) + "\n"
    path = CACHE / "optical.json"
    if offline and path.exists():
        if report != path.read_text():
            raise ValueError("Offline pilot differs from the saved results")
    else:
        path.write_text(report)
    print("Optical report", sha(path))


if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    parser.add_argument("--offline", action="store_true")
    main(parser.parse_args().offline)
