"""Three comparable post/pre observations on one native Sentinel-2 grid per study."""

from datetime import date, timedelta

import numpy as np
import orjson as js
import pyarrow.parquet as pq
import rasterio
import shapely as sh
from pyproj import Transformer
from rasterio.features import geometry_mask
from rasterio.windows import Window

from pipeline.lab.spectral import offset, ratio

from .context import REFS, STAC
from .fetch import RAW, ROOT, download
from .records import read


def acquire(key, g, anchor, bounds, grid):
    x, y = anchor.x, anchor.y
    first, last = bounds
    folder = RAW / "recovery" / key
    meta = folder / f"{first}.json"
    download(
        meta,
        STAC,
        {
            "collections": "sentinel-2-l2a",
            "bbox": f"{x - 0.001},{y - 0.001},{x + 0.001},{y + 0.001}",
            "datetime": f"{first}T00:00:00Z/{last}T23:59:59Z",
            "limit": 100,
        },
    )
    for item in sorted(read(meta)["features"], key=lambda f: (f["properties"]["eo:cloud_cover"], f["id"])):
        if not sh.geometry.shape(item["geometry"]).covers(anchor):
            continue
        if grid and item["id"].split("_")[1] != grid["tile"]:
            continue
        path = folder / (item["id"] + ".npz")
        arrays = {}
        try:
            for k in ("scl", "nir08", "swir22"):
                asset = item["assets"][k]
                url = asset["href"]
                if not url.startswith("https://sentinel-cogs.s3.us-west-2.amazonaws.com/"):
                    raise ValueError("unexpected COG host")
                if path.exists():
                    with np.load(path) as d:
                        a = d[k]
                        transform = rasterio.Affine(*d["affine"][:6])
                        epsg = int(d["epsg"])
                else:
                    with rasterio.open(url) as ds:
                        epsg = ds.crs.to_epsg()
                        tx = Transformer.from_crs(4326, epsg, always_xy=True)
                        i, j = ds.index(*tx.transform(x, y))
                        window = Window(j - 50, i - 50, 100, 100)
                        transform = ds.window_transform(window)
                        a = ds.read(1, window=window, boundless=True, fill_value=0)
                if k == "scl":
                    if not np.isin(a, [4, 5]).any():
                        break
                    arrays.update(epsg=epsg, affine=tuple(transform))
                if tuple(transform) != arrays["affine"] or epsg != arrays["epsg"] or abs(transform.a) != 20:
                    raise ValueError("misaligned Sentinel-2 bands")
                arrays[k] = a
            if "swir22" not in arrays:
                continue
        except rasterio.errors.RasterioError:
            print(key, "unavailable", item["id"], flush=True)
            continue
        if not path.exists():
            np.savez_compressed(path, **arrays)
        tx = Transformer.from_crs(4326, epsg, always_xy=True)
        inside = geometry_mask(
            [sh.geometry.mapping(sh.transform(g, tx.transform, interleaved=False))],
            out_shape=(100, 100),
            transform=transform,
            invert=True,
        )
        if grid and (epsg != grid["epsg"] or tuple(transform) != grid["affine"]):
            continue

        def band(k, item=item, arrays=arrays):
            meta = item["assets"][k]["raster:bands"][0]
            return arrays[k].astype("f8") * meta["scale"] + offset(item["properties"], meta)

        nbr = ratio(band("nir08"), band("swir22"))
        mask = inside & np.isin(arrays["scl"], [4, 5]) & np.isfinite(nbr)
        if mask.sum() >= max(10, inside.sum() * 0.60):
            return {
                "tile": item["id"].split("_")[1],
                "epsg": epsg,
                "affine": tuple(transform),
                "id": item["id"],
                "time": item["properties"]["datetime"],
                "mapped": int(inside.sum()),
                "nbr": np.where(mask, nbr, np.nan),
            }
    raise ValueError(f"no supported visit for {key} {first}")


def run(key):
    p = ROOT / "gis" / ("effis.parquet" if key.startswith("effis-") else "atlas.parquet")
    r = pq.read_table(p, filters=[("id", "=", key)]).to_pylist()[0]
    g = sh.from_wkb(r["geometry"])
    anchor = max(sh.get_parts(g), key=lambda v: v.area).representative_point()
    start, end = [date.fromisoformat(r[k][:10]) for k in ("start", "end")]
    windows = [
        (start - timedelta(days=35), start - timedelta(days=1)),
        (end + timedelta(days=1), end + timedelta(days=35)),
        (end + timedelta(days=350), end + timedelta(days=391)),
    ]
    visits = []
    for bounds in windows:
        v = acquire(key, g, anchor, bounds, visits[0] if visits else None)
        visits.append(v)
        print(key, v["id"], v["mapped"], flush=True)
    arrays = np.stack([v.pop("nbr") for v in visits])
    common = np.isfinite(arrays).all(axis=0)
    if common.sum() < max(10, visits[0]["mapped"] * 0.4):
        raise ValueError("insufficient common support")
    for v, a in zip(visits, arrays):
        v["medianNBR"] = round(float(np.median(a[common])), 5)
    out = ROOT / "context/recovery"
    out.mkdir(exist_ok=True, parents=True)
    (out / (key + ".json")).write_bytes(js.dumps({"visits": visits, "common": int(common.sum())}))


if __name__ == "__main__":
    with rasterio.Env(
        GDAL_DISABLE_READDIR_ON_OPEN="EMPTY_DIR", GDAL_HTTP_MAX_RETRY=2, GDAL_HTTP_TIMEOUT=30
    ):
        for key in sorted(REFS):
            run(key)
