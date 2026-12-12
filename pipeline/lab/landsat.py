"""Fill gaps in Sentinel TCI with actual Landsat 8/9 Level 2 SR dates."""

import json
import subprocess
from concurrent.futures import ThreadPoolExecutor
from datetime import date, timedelta
from functools import lru_cache
from urllib.parse import urlencode

import numpy as np
import rasterio
from PIL import Image
from rasterio.enums import Resampling
from rasterio.transform import from_bounds
from rasterio.warp import reproject

from pipeline.atlas.enrich import download

from .common import BASE, CONTEXT, SITE, anchor, dump, read
from .imagery import CONFIG

HOST = "https://planetarycomputer.microsoft.com/api/"


@lru_cache
def token():
    # A public, short-lived read grant. Never store a signed asset URL.
    return json.loads(
        subprocess.check_output(
            ["curl", "-fsSL", "--retry", "3", HOST + "sas/v1/token/landsateuwest/landsat-c2"]
        )
    )["token"]


def band(it, key, box, n):
    arr = np.zeros((n, n), dtype="uint16")
    url = it["assets"][key]["href"] + "?" + token()
    with rasterio.open(url) as src:
        reproject(
            rasterio.band(src, 1),
            arr,
            dst_transform=from_bounds(*box, n, n),
            dst_crs="EPSG:4326",
            dst_nodata=0,
            resampling=Resampling.nearest if key == "qa_pixel" else Resampling.bilinear,
        )
    return arr


def get(row, side, dest=None):
    dest = dest or SITE / row["id"]
    if (dest / (side + ".json")).exists():
        return
    box = row.get("bbox") or read(CONTEXT / (row["id"] + ".json"))["bbox"]
    ref = anchor(row, side)
    a, b = sorted([ref + timedelta(days=d * (-1 if side == "before" else 1)) for d in (1, 80)])
    params = urlencode(
        dict(
            collections="landsat-c2-l2",
            bbox=",".join(map(str, box)),
            datetime=f"{a}T00:00:00Z/{b}T23:59:59Z",
            limit=100,
        ),
        safe=",:/",
    )
    items = read(download(HOST + "stac/v1/search?" + params, "landsat"))["features"]
    day = lambda r: r["properties"]["datetime"][:10]
    days = lambda r: abs((date.fromisoformat(day(r)) - ref).days)
    candidates = []
    for it in sorted(items, key=lambda r: days(r) * 0.25 + r["properties"]["eo:cloud_cover"]):
        if not it["id"].startswith(("LC08", "LC09")):
            continue
        try:
            qa = band(it, "qa_pixel", box, 320)
            unclear = float(((qa & 63) != 0).mean())
            if unclear <= 0.25 and ((qa & 1) == 0).mean() >= 0.98:
                candidates.append((100 * unclear + 0.22 * days(it), it, unclear))
                if unclear < 0.01:
                    break
        except rasterio.errors.RasterioError:
            continue
    for _, it, unclear in sorted(candidates, key=lambda t: t[0]):
        n = 1280 if side == "before" else 960
        rgb = np.stack([band(it, k, box, n) for k in ("red", "green", "blue")], axis=-1)
        cov = float((rgb.min(axis=2) > 0).mean())
        if cov < 0.98:
            continue
        display = np.clip((rgb * 0.0000275 - 0.2) / 0.29, 0, 1) ** 0.72
        Image.fromarray(np.rint(display * 255).astype("uint8")).save(
            dest / ("surface.jpg" if side == "before" else "after.jpg"), quality=81, optimize=True
        )
        dump(
            dest / (side + ".json"),
            dict(
                source="USGS Landsat " + str(int(it["id"][2:4])) + " C2 L2",
                date=day(it),
                products=[it["id"]],
                coverage=round(cov, 5),
                unclearFraction=round(unclear, 5),
                relation=side,
            ),
        )
        print(row["id"], side, day(it), flush=True)
        return
    print(row["id"], side, "missing", flush=True)


def run(row):
    with rasterio.Env(
        **{**CONFIG, "CPL_VSIL_CURL_ALLOWED_EXTENSIONS": ".tif,.TIF", "CPL_LOG": "/dev/null"}
    ):
        for side in ("before", "after"):
            try:
                get(row, side)
            except Exception as exc:
                print(row["id"], side, type(exc).__name__, flush=True)


if __name__ == "__main__":
    token()
    with ThreadPoolExecutor(5) as pool:
        list(pool.map(run, read(BASE / "index.json")))
