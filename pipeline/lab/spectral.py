"""Cloud-screened retrospective NBR change. Export the mask alongside both bands."""

from concurrent.futures import ThreadPoolExecutor
from datetime import timedelta
from urllib.parse import urlencode

import numpy as np
import rasterio
from PIL import Image
from rasterio.enums import Resampling
from rasterio.transform import from_bounds
from rasterio.warp import reproject

from pipeline.atlas.enrich import download

from .analysis import mapped, pixels
from .common import BASE, CACHE, CONTEXT, SITE, anchor, dump, read
from .imagery import CONFIG, scenes
from .landsat import HOST, band, token

N = 512

# Exact Earth Search products for which both bands independently support
# prior harmonisation despite the item flag. See docs/lab/sentinel_offsets.csv.
HARMONISED = {
    "S2A_MSIL2A_20220712T105631_N0400_R094_T30TXQ_20220712T213138.SAFE",
    "S2A_MSIL2A_20220703T102611_N0400_R108_T31TGJ_20220703T182512.SAFE",
    "S2A_MSIL2A_20220813T095601_N0400_R122_T32SPF_20220813T160456.SAFE",
    "S2B_MSIL2A_20220820T103629_N0400_R008_T31SDA_20220820T132928.SAFE",
}


def offset(properties, meta):
    applied = properties.get("earthsearch:boa_offset_applied")
    if applied is None and float(properties["s2:processing_baseline"]) >= 4:
        raise ValueError("ambiguous baseline")
    if applied or properties.get("s2:product_uri") in HARMONISED:
        return 0
    return meta.get("offset", 0)


def ratio(nir, swir):
    valid = (nir > 0) & (swir > 0)
    return np.divide(nir - swir, nir + swir, out=np.full_like(nir, np.nan, dtype=float), where=valid)


def sentinel(it, key, box):
    target = np.zeros((N, N), dtype="uint16")
    item = it["assets"][key]
    link = item["href"]
    if not link.startswith("https://"):
        raise ValueError("non public band")
    with rasterio.open(link) as src:
        reproject(
            rasterio.band(src, 1),
            target,
            dst_transform=from_bounds(*box, N, N),
            dst_crs="EPSG:4326",
            dst_nodata=0,
            resampling=Resampling.nearest if key == "scl" else Resampling.bilinear,
        )
    if key == "scl":
        return target
    meta = item["raster:bands"][0]
    return target.astype(float) * meta["scale"] + offset(it["properties"], meta)


def measure(row, box, side, info):
    ref = anchor(row, side)
    first, last = sorted([ref + timedelta(days=d * (-1 if side == "before" else 1)) for d in (1, 55)])
    if "Landsat" in info["source"]:
        first, last = sorted(
            [ref + timedelta(days=d * (-1 if side == "before" else 1)) for d in (1, 80)]
        )
        params = urlencode(
            dict(
                collections="landsat-c2-l2",
                bbox=",".join(map(str, box)),
                datetime=f"{first}T00:00:00Z/{last}T23:59:59Z",
                limit=100,
            ),
            safe=",:/",
        )
        items = read(download(HOST + "stac/v1/search?" + params, "landsat"))["features"]
        it = next(i for i in items if i["id"] in info["products"])
        valid = (band(it, "qa_pixel", box, N) & 191) == 0
        nbr = ratio(*(band(it, k, box, N) * 0.0000275 - 0.2 for k in ("nir08", "swir22")))
        return np.where(valid, nbr, np.nan)
    result = np.full((N, N), np.nan)
    items = scenes(box, first, last)[info["date"]].values()
    for product in info["products"]:
        it = next(i for i in items if i["id"] == product)
        valid = np.isin(sentinel(it, "scl", box), [4, 5])
        nbr = ratio(*(sentinel(it, k, box) for k in ("nir08", "swir22")))
        result = np.where(valid & np.isnan(result), nbr, result)
    return result


def process(row, *, output=SITE, numeric=CACHE / "spectral"):
    dest = output / row["id"]
    dest.mkdir(parents=True, exist_ok=True)
    path = dest / "spectral.json"
    if path.exists():
        return
    box = read(CONTEXT / (row["id"] + ".json"))["bbox"]
    info = read(SITE / row["id"] / "analysis.json")
    if info["image"]["source"] != info["after"]["source"]:
        print(row["id"], "sensor mismatch", flush=True)
        return
    try:
        with rasterio.Env(
            **{**CONFIG, "CPL_VSIL_CURL_ALLOWED_EXTENSIONS": ".tif,.TIF", "CPL_LOG": "/dev/null"}
        ):
            pre = measure(row, box, "before", info["image"])
            post = measure(row, box, "after", info["after"])
        mask = pixels(mapped(read(BASE / row["file"])["steps"][-1]["rings"]), box, N)
        change = pre - post
        good = np.isfinite(change)
        part = change[mask & good]
        if not len(part):
            raise ValueError("No observed pixels")
        numeric.mkdir(exist_ok=True, parents=True)
        np.savez_compressed(
            numeric / (row["id"] + ".npz"),
            before=pre.astype("float32"),
            after=post.astype("float32"),
            bbox=np.array(box),
            support=mask,
        )
        # Codes 1..255 with zero reserved for no observation.
        Image.fromarray(np.where(good, np.rint(change * 63.5) + 128, 0).astype("uint8")).save(
            dest / "dnbr.png"
        )
        dump(
            path,
            dict(
                source=info["image"]["source"],
                dates=[info["image"]["date"], info["after"]["date"]],
                mappedPixels=int(mask.sum()),
                validPixels=len(part),
                medianDNBR=round(float(np.median(part)), 4),
                q10=round(float(np.quantile(part, 0.1)), 4),
                q90=round(float(np.quantile(part, 0.9)), 4),
                validFraction=round(len(part) / int(mask.sum()), 5),
            ),
        )
        print(row["id"], "ok", flush=True)
    except Exception as exc:
        print(row["id"], type(exc).__name__, flush=True)


if __name__ == "__main__":
    token()
    with ThreadPoolExecutor(7) as pool:
        list(pool.map(process, read(BASE / "index.json")))
