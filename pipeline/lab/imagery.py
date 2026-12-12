"""Georeferenced Sentinel-2 TCI, ranked by local SCL and temporal distance."""

import math
from collections import defaultdict
from concurrent.futures import ThreadPoolExecutor
from datetime import date, timedelta
from urllib.parse import urlencode

import numpy as np
import rasterio
from PIL import Image
from rasterio.enums import Resampling
from rasterio.transform import from_bounds
from rasterio.warp import reproject

from pipeline.atlas.enrich import SEARCH, download

from .common import BASE, CONTEXT, SITE, anchor, dump, read

CONFIG = dict(
    GDAL_DISABLE_READDIR_ON_OPEN="EMPTY_DIR",
    GDAL_HTTP_TIMEOUT=23,
    CPL_VSIL_CURL_ALLOWED_EXTENSIONS=".tif",
    GDAL_HTTP_MAX_RETRY=2,
    GDAL_HTTP_RETRY_DELAY=1,
    GDAL_CACHEMAX=128 * 1024**2,
)
COVER = (
    "https://esa-worldcover.s3.eu-central-1.amazonaws.com/v200/2021/map/ESA_WorldCover_10m_2021_v200_"
)


def wgs(url, box, n, bands=1, nearest=False):
    if not url.startswith("https://"):
        raise ValueError("Asset requires credentials")
    dest = np.zeros((bands, n, n), dtype="uint8")
    options = {}
    if "sentinel-cogs" in url:
        options["overview_level"] = 2 if nearest or box[2] - box[0] > 0.8 else 0
    with rasterio.open(url, **options) as src:
        reproject(
            rasterio.band(src, list(range(1, bands + 1))),
            dest,
            dst_transform=from_bounds(*box, n, n),
            dst_crs="EPSG:4326",
            dst_nodata=0,
            resampling=Resampling.nearest if nearest else Resampling.bilinear,
        )
    return dest


def worldcover(box, folder):
    if (folder / "land.json").exists():
        return
    w, s, e, n = box
    arr = np.zeros((768, 768), dtype="uint8")
    urls = []
    for y in range(math.floor(s / 3) * 3, math.floor(n / 3) * 3 + 1, 3):
        for x in range(math.floor(w / 3) * 3, math.floor(e / 3) * 3 + 1, 3):
            url = COVER + f"N{y:02}" + ("E" if x >= 0 else "W") + f"{abs(x):03}_Map.tif"
            out = wgs(url, box, 768, 1, True)[0]
            arr[out > 0] = out[out > 0]
            urls.append(url)
    if np.count_nonzero(arr) == 0:
        raise ValueError("No WorldCover data")
    Image.fromarray(arr).save(folder / "landcover.png", optimize=True)
    dump(
        folder / "land.json",
        dict(
            source="ESA WorldCover 2021 v200", assets=urls, coverage=round(float(np.mean(arr > 0)), 5)
        ),
    )


def scenes(box, lo, hi):
    params = {
        "collections": "sentinel-2-l2a",
        "bbox": ",".join(map(str, box)),
        "datetime": f"{lo}T00:00:00Z/{hi}T23:59:59Z",
        "limit": 100,
    }
    url = SEARCH + "?" + urlencode(params, safe=",:/")
    by_day = defaultdict(dict)
    for it in read(download(url, "stac"))["features"]:
        p = it["properties"]
        if "visual" in it["assets"] and "scl" in it["assets"]:
            by_day[p["datetime"][:10]][p.get("grid:code", it["id"][4:9])] = it
    return by_day


def best(box, ref, side):
    sidecode = -1 if side == "before" else 1
    dates = sorted([ref + timedelta(days=sidecode * x) for x in [1, 55]])
    days = scenes(box, *dates)

    def penalty(day):
        return abs((date.fromisoformat(day) - ref).days) * 0.18

    def rank(day):
        return np.mean([it["properties"]["eo:cloud_cover"] for it in days[day].values()]) + penalty(day)

    candidates = []
    for day in sorted(days, key=rank)[:5]:
        cls = np.zeros((176, 176), dtype="uint8")
        items = []
        for it in sorted(days[day].values(), key=lambda r: r["properties"]["eo:cloud_cover"]):
            try:
                out = wgs(it["assets"]["scl"]["href"], box, 176, 1, True)[0]
            except (rasterio.errors.RasterioError, ValueError):
                continue
            valid = (cls == 0) & (out > 0)
            if valid.any():
                items.append(it)
                cls[valid] = out[valid]
            if cls.all():
                break
        cov = np.mean(cls > 0)
        if cov < 0.93:
            continue
        unclear = float(np.mean(np.isin(cls, [0, 1, 3, 8, 9, 10, 11])))
        candidates.append((100 * unclear + penalty(day), day, items, unclear))
        if unclear < 0.015 and cov > 0.999:
            break
    for _, day, items, unclear in sorted(candidates):
        size = 1280 if side == "before" else 960
        if unclear > 0.25:
            continue
        rgb = np.zeros((3, size, size), dtype="uint8")
        for it in items:
            try:
                out = wgs(it["assets"]["visual"]["href"], box, size, 3)
            except (rasterio.errors.RasterioError, ValueError):
                continue
            valid = (out.max(axis=0) > 0) & (rgb.max(axis=0) == 0)
            rgb[:, valid] = out[:, valid]
        coverage = float(np.mean(rgb.max(axis=0) > 0))
        if coverage >= 0.98:
            return rgb, dict(
                source="Copernicus Sentinel-2 L2A",
                date=day,
                products=[it["id"] for it in items],
                coverage=round(coverage, 5),
                unclearFraction=round(unclear, 5),
                relation=side,
            )


def run(row, stage):
    folder = SITE / row["id"]
    folder.mkdir(exist_ok=True, parents=True)
    info = read(CONTEXT / (row["id"] + ".json"))
    box = info["bbox"]
    dest = folder / (stage + ".json")
    if dest.exists():
        return
    try:
        with rasterio.Env(**CONFIG):
            if stage == "land":
                worldcover(box, folder)
                print(stage, row["id"], "ok", flush=True)
                return
            origin = anchor(row, stage)
            selected = best(box, origin, stage)
            if selected is None:
                print(stage, row["id"], "missing", flush=True)
                return
            rgb, metadata = selected
            path = folder / ("surface.jpg" if stage == "before" else "after.jpg")
            Image.fromarray(rgb.transpose(1, 2, 0)).save(path, quality=81, optimize=True)
            dump(dest, metadata)
            print(stage, row["id"], metadata["date"], flush=True)
    except Exception as exc:
        print(stage, row["id"], "error", str(exc)[:190], flush=True)


def main():
    import argparse

    p = argparse.ArgumentParser()
    p.add_argument("stage", choices=["land", "before", "after"])
    p.add_argument("--workers", type=int, default=6)
    args = p.parse_args()
    rows = sorted(read(BASE / "index.json"), key=lambda r: -r["steps"])
    with ThreadPoolExecutor(args.workers) as pool:
        list(pool.map(lambda r: run(r, args.stage), rows))


if __name__ == "__main__":
    main()
