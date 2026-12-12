"""Sample two separate 2020 reference grids at record points, never count casualties."""

import argparse
import zipfile
from pathlib import Path

import numpy as np
import orjson as js
import pyarrow as pa
import pyarrow.parquet as pq
import pyogrio
import rasterio
import shapely as sh
from pyproj import Transformer

from pipeline.dossier.resolve import GIS, SOURCES

from .context import cases
from .fetch import RAW, ROOT, download
from .records import META, read


def sample(dataset, x, y):
    a = dataset.read(1, out_dtype="float32")
    col, row = (~dataset.transform) @ (x, y)
    inside = (col >= 0) & (row >= 0) & (col < dataset.width) & (row < dataset.height)
    v = np.full(len(x), np.nan, dtype="f4")
    v[inside] = a[row[inside].astype(int), col[inside].astype(int)]
    v[(v == dataset.nodata) | (v < 0)] = np.nan
    return v.round(2)


def save_world(y, d, pop, codes):
    # Epoch offsets are unsigned days from Jan 1 of the start year.
    start = np.datetime64(f"{y}-01-01")
    columns = dict(
        id=d["id"],
        year=np.full(len(d["id"]), y, dtype="i2"),
        start=start + d["start"].astype("timedelta64[D]"),
        end=start + d["end"].astype("timedelta64[D]"),
        cc=pa.array(codes.tolist()).take(d["cc"].astype("i4")).dictionary_encode(),
        **{
            k: d[k]
            for k in ("lon", "lat", "ha", "cells", "conflicts", "unknown", "dates", "thermal", "detections")
        },
        peak=pa.array(d["peak"], mask=d["peak"] < 0),
        median=pa.array(d["median2"] / 2, mask=d["median2"] == 255),
        p95=pa.array(d["p95"], mask=d["median2"] == 255),
        maximum=pa.array(d["maximum"], mask=d["median2"] == 255),
        **pop,
        geometry=sh.to_wkb(sh.points(d["lon"], d["lat"])),
    )
    table = pa.table(columns).replace_schema_metadata(META).sort_by([("id", "ascending")])
    pq.write_table(table, GIS / f"globfire-{y}.parquet", compression="zstd", row_group_size=50000)


def population(root, sources=SOURCES, include_world=True):
    codes = np.asarray(read(root / "frontend/public/atlas/geography/countries.json"))
    parts = {}
    for y in range(2002, 2026) if include_world else ():
        with np.load(ROOT / f"world/{y}.npz") as d:
            parts[y] = (d["lon"], d["lat"], codes[d["cc"]])
    for name in sources:
        t = pq.read_table(GIS / f"{name}.parquet", columns=["lon", "lat", "cc"])
        parts[name] = (t["lon"].to_numpy(), t["lat"].to_numpy(), np.array(t["cc"].to_pylist(), dtype="U2"))
    x, y, cc = [np.concatenate(values) for values in zip(*parts.values())]
    with zipfile.ZipFile(RAW / "pop.zip") as z:
        file = next(p for p in z.namelist() if p.endswith(".tif"))
    with rasterio.open("/vsizip/" + str((RAW / "pop.zip").resolve()) + "/" + file) as ds:
        project = Transformer.from_crs(4326, ds.crs, always_xy=True)
        ghsl = sample(ds, *project.transform(x, y))
    wp = np.full(len(x), np.nan, dtype="f4")
    order = np.argsort(cc, kind="stable")
    for path in sorted((RAW / "worldpop").glob("*.tif")):
        lo = np.searchsorted(cc, path.stem, sorter=order)
        hi = np.searchsorted(cc, path.stem, side="right", sorter=order)
        if lo == hi:
            continue
        index = order[lo:hi]
        with rasterio.open(path) as ds:
            if ds.crs.to_epsg() != 4326:
                raise ValueError(path)
            wp[index] = sample(ds, x[index], y[index])
    pos = 0
    for src, (lon, lat, country) in parts.items():
        seg = slice(pos, pos + len(lon))
        pop = {
            k: pa.array(v[seg], mask=~np.isfinite(v[seg])) for k, v in [("ghsl", ghsl), ("worldpop", wp)]
        }
        if isinstance(src, int):
            with np.load(ROOT / f"world/{src}.npz") as d:
                save_world(src, dict(d), pop, codes)
        else:
            t = pq.read_table(GIS / f"{src}.parquet", columns=["id"])
            pq.write_table(
                pa.table(dict(id=t["id"], **pop)), GIS / f"exposure-{src}.parquet", compression="zstd"
            )
        print(src, len(lon), *[len(v) - v.null_count for v in pop.values()], flush=True)
        pos += len(lon)


def unlabelled():
    """A valid single national tile can support a point even when the record has no ISO code."""
    for src in ("cems", "feds"):
        path = GIS / f"exposure-{src}.parquet"
        t = pq.read_table(GIS / f"{src}.parquet", columns=["id", "lon", "lat", "cc"])
        exp = pq.read_table(path, columns=["id", "ghsl"])
        if not t["id"].equals(exp["id"]) or t["cc"].null_count != len(t):
            raise ValueError("Unexpected country coverage")
        x, y = t["lon"].to_numpy(), t["lat"].to_numpy()
        values = np.full(len(t), np.nan, dtype="f4")
        tiles = np.full(len(t), "", dtype="U2")
        support = np.zeros(len(t), dtype="i2")
        for raster in sorted((RAW / "worldpop").glob("*.tif")):
            with rasterio.open(raster) as ds:
                w, s, e, n = ds.bounds
                candidates = np.flatnonzero((x >= w) & (x < e) & (y > s) & (y <= n))
                if not candidates.size:
                    continue
                if ds.crs.to_epsg() != 4326:
                    raise ValueError(raster)
                v = sample(ds, x[candidates], y[candidates])
                valid = np.isfinite(v)
                i = candidates[valid]
                support[i] += 1
                values[i] = v[valid]
                tiles[i] = raster.stem
        miss = support != 1
        exp = exp.append_column("worldpop", pa.array(values, mask=miss))
        exp = exp.append_column("worldpopGrid", pa.array(tiles.tolist(), mask=miss))
        exp = exp.append_column("nationalTiles", pa.array(support))
        pq.write_table(exp, path, compression="zstd")
        print(src, "unique", int((support == 1).sum()), "ambiguous", int((support > 1).sum()), flush=True)


OSM = {"spain/galicia": "ourense", "spain/andalucia": "effis-281119", "portugal": "pt-081"}


def buildings(root):
    folder = ROOT / "context/osm"
    folder.mkdir(parents=True, exist_ok=True)
    locations = {r["id"]: r for r in cases(root / "frontend/public/atlas")}
    for region, key in OSM.items():
        url = f"https://download.geofabrik.de/europe/{region}-latest.osm.pbf"
        path = RAW / (region.split("/")[-1] + ".osm.pbf")
        download(path, url)
        r = locations[key]
        x, y = r["lon"], r["lat"]
        box = (x - 0.02, y - 0.02, x + 0.02, y + 0.02)
        df = pyogrio.read_dataframe(
            path,
            layer="multipolygons",
            columns=["building"],
            bbox=box,
            where="building IS NOT NULL AND building <> 'no'",
        )
        pts = df.to_crs(df.estimate_utm_crs())
        p = Transformer.from_crs(4326, pts.crs, always_xy=True).transform(x, y)
        count = int((pts.distance(sh.Point(*p)) <= 1000).sum())
        (folder / f"{key}.json").write_bytes(js.dumps({"buildings": count, "url": url}))
        print(key, count, flush=True)


if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    parser.add_argument("root", type=Path)
    parser.add_argument("mode", choices=["population", "buildings", "unlabelled"])
    args = parser.parse_args()
    if args.mode == "unlabelled":
        unlabelled()
    else:
        (population if args.mode == "population" else buildings)(args.root)
