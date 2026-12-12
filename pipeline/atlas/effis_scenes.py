"""Georeferenced local comparisons at ~10 m, with an independent Scene Classification check."""

import argparse
import json
import math
from datetime import date, timedelta

import numpy as np
import pyogrio
import rasterio
from PIL import Image
from rasterio.features import geometry_mask
from rasterio.transform import from_bounds
from rasterio.warp import Resampling, reproject

from pipeline.atlas.effis_profiles import CHECK, DATA, RAW, digest
from pipeline.atlas.enrich import weather
from pipeline.lab.imagery import CONFIG, scenes


def crop(url, box, n, rgb):
    out = np.zeros((3 if rgb else 1, n, n), dtype="uint8")
    if not url.startswith("https://sentinel-cogs.s3.us-west-2.amazonaws.com/"):
        raise ValueError("Review the provider")
    with rasterio.open(url) as src:
        reproject(
            rasterio.band(src, list(range(1, len(out) + 1))),
            out,
            dst_transform=from_bounds(*box, n, n),
            dst_crs="EPSG:4326",
            dst_nodata=0,
            resampling=Resampling.bilinear if rgb else Resampling.nearest,
        )
    return out


def extract(rid):
    path = RAW / "effis.zip"
    assert digest(path) == CHECK and str(rid).isdecimal()
    row = pyogrio.read_dataframe(
        str(path) + "!effis_layer/modis.ba.poly.shp", where=f"id='{rid}'"
    ).iloc[0]
    w, s, e, n = row.geometry.bounds
    lat = (s + n) / 2
    lon = (w + e) / 2
    width = math.cos(math.radians(lat))
    px = max(256, math.ceil(max(n - s, (e - w) * width) * 111320 * 2 / 10))
    dy = px * 5 / 111320
    box = [lon - dy / width, lat - dy, lon + dy / width, lat + dy]
    folder = DATA / "processed/effis-scenes" / str(rid)
    if (folder / "index.json").exists():
        return
    folder.mkdir(exist_ok=True, parents=True)
    inside = geometry_mask(
        [row.geometry], out_shape=(px, px), transform=from_bounds(*box, px, px), invert=True
    )
    first, last = [date.fromisoformat(t[:10]) for t in (row.FIREDATE, row.FINALDATE)]
    if not inside.any():
        raise ValueError("No covered pixels")
    days = scenes(box, first - timedelta(days=22), last + timedelta(days=22))
    meta = dict(
        id=str(rid),
        bbox=box,
        credit="Contains modified Copernicus Sentinel data. Sentinel-2 L2A via Earth Search.",
        weather=weather(dict(start=first.isoformat(), end=first.isoformat(), lat=lat, lon=lon)),
    )
    for label, ref, sign in [("before", first, -1), ("after", last, 1)]:
        candidates = sorted(
            (abs((date.fromisoformat(k) - ref).days), t["id"], t)
            for k, items in days.items()
            if sign * (date.fromisoformat(k) - ref).days > 0
            for t in items.values()
        )
        for _, name, t in candidates:
            urls = [t["assets"][key]["href"] for key in ["scl", "visual"]]
            cls = crop(urls[0], box, px, False)[0]
            usable = np.isin(cls, [4, 5, 6, 7])
            clear = float(usable[inside].mean())
            print(label, name, clear, usable.mean(), flush=True)
            if clear < 0.95 or usable.mean() < 0.80:
                continue
            arr = crop(urls[1], box, px, True)
            file = folder / f"{label}.png"
            Image.fromarray(arr.transpose(1, 2, 0)).save(file, optimize=True)
            meta[label] = dict(
                time=t["properties"]["datetime"],
                item=name,
                assets=urls,
                usableShare=round(clear, 5),
                image=file.name,
                sha256=digest(file),
            )
            break
        if label not in meta:
            raise ValueError(f"No usable {label} scene")
    (folder / "index.json").write_text(json.dumps(meta, indent=2) + "\n")


if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    parser.add_argument("ids", nargs="*", type=int)
    args = parser.parse_args()
    all_rows = json.loads((DATA / "cache/context/effis/index.json").read_bytes())
    selected = args.ids or [int(v[0]) for v in all_rows if v[1:4] == ["ES", "Carolina, La", "Jaén"]]
    with rasterio.Env(**CONFIG):
        for rid in selected:
            print(rid, flush=True)
            extract(rid)
