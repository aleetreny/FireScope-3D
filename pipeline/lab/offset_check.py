"""Independent check of Sentinel-2 radiometric offset metadata in the research release."""

import csv
import json
import urllib.parse
import urllib.request
from concurrent.futures import ThreadPoolExecutor
from datetime import timedelta
from functools import lru_cache

import numpy as np
import rasterio
from rasterio.warp import transform
from rasterio.windows import Window

from .common import BASE, CACHE, CONTEXT, ROOT, SITE, anchor, read
from .imagery import CONFIG, scenes
from .landsat import HOST

FOLDER = CACHE.parent / "offset-check"


def products():
    for row in read(BASE / "index.json"):
        rid = row["id"]
        if not (SITE / rid / "spectral.json").exists():
            continue
        box = read(CONTEXT / (rid + ".json"))["bbox"]
        for side in ("before", "after"):
            info = read(SITE / rid / (side + ".json"))
            if "Sentinel" not in info["source"]:
                continue
            ref = anchor(row, side)
            lo, hi = sorted(ref + timedelta(days=i * (-1 if side == "before" else 1)) for i in [1, 55])
            items = scenes(box, lo, hi)[info["date"]].values()
            for product in info["products"]:
                it = next(i for i in items if i["id"] == product)
                yield row, box, side, it


@lru_cache
def token():
    with urllib.request.urlopen(HOST + "sas/v1/token/sentinel2l2a01/sentinel2-l2", timeout=25) as f:
        return json.load(f)["token"]


def compare(job):
    row, bbox, side, item = job
    rid = row["id"]
    path = FOLDER / f"{rid}-{side}-{item['id']}.json"
    p = item["properties"]
    date = p["datetime"][:10]
    query = urllib.parse.urlencode(
        dict(
            collections="sentinel-2-l2a",
            bbox=",".join(map(str, bbox)),
            datetime=f"{date}T00:00:00Z/{date}T23:59:59Z",
            limit=100,
        ),
        safe=",:/",
    )
    if not path.exists():
        with urllib.request.urlopen(HOST + "stac/v1/search?" + query, timeout=35) as f:
            path.write_bytes(f.read())
    sat, level, utc, baseline, orbit, tile, *rest = p["s2:product_uri"].split("_")
    pre = "_".join([sat, level, utc, orbit, tile, ""])
    pc = [i for i in read(path)["features"] if i["id"].startswith(pre)]
    result = []
    for match in pc:
        base = match["properties"].get("s2:processing_baseline")
        if base != p["s2:processing_baseline"]:
            continue
        for key, other in [("nir08", "B8A"), ("swir22", "B12")]:
            asset = item["assets"][key]
            href = match["assets"][other]["href"]
            if not href.startswith("https://sentinel2l2a01.blob.core.windows.net/sentinel2-l2/"):
                raise ValueError("unexpected host")
            with rasterio.Env(**{**CONFIG, "CPL_LOG": "/dev/null"}):
                with rasterio.open(asset["href"]) as a, rasterio.open(href + "?" + token()) as b:
                    if a.crs != b.crs or a.transform != b.transform or a.shape != b.shape:
                        raise ValueError("Misaligned grids")
                    x, y = transform(
                        "EPSG:4326", a.crs, [(bbox[0] + bbox[2]) / 2], [(bbox[1] + bbox[3]) / 2]
                    )
                    j, i = a.index(x[0], y[0])
                    w = Window(
                        max(0, min(a.width - 256, i - 128)),
                        max(0, min(a.height - 256, j - 128)),
                        256,
                        256,
                    )
                    u = a.read(1, window=w).astype(np.int32)
                    v = b.read(1, window=w).astype(np.int32)
            ok = (u > 0) & (v > 0) & (u < 65534) & (v < 65534)
            diff = (v - u)[ok]
            if len(diff) == 0:
                continue
            result.append(
                dict(
                    record=rid,
                    side=side,
                    earthsearch=item["id"],
                    original=p["s2:product_uri"],
                    baseline=base,
                    applied=p.get("earthsearch:boa_offset_applied"),
                    reference=match["id"],
                    band=other,
                    positive_pairs=len(diff),
                    median_difference=float(np.median(diff)),
                    equal=int((diff == 0).sum()),
                    delta_1000=int((diff == 1000).sum()),
                    within_10_zero=int((abs(diff) <= 10).sum()),
                    within_10_offset=int((abs(diff - 1000) <= 10).sum()),
                )
            )
    print(rid, side, len(result), [x["median_difference"] for x in result], flush=True)
    return result


def cached(job):
    row, _, side, item = job
    saved = FOLDER / (row["id"] + "-" + side + "-" + item["id"] + ".result")
    if saved.exists():
        return read(saved)
    try:
        values = compare(job)
    except Exception as e:
        print("unable", item["id"], type(e).__name__, flush=True)
        values = []
    if values:
        saved.write_text(json.dumps(values))
        return values
    return [
        dict(
            record=row["id"],
            side=side,
            earthsearch=item["id"],
            original=item["properties"].get("s2:product_uri"),
            applied=item["properties"].get("earthsearch:boa_offset_applied"),
            baseline=item["properties"].get("s2:processing_baseline"),
        )
    ]


def main():
    FOLDER.mkdir(parents=True, exist_ok=True)
    jobs = list(products())
    check = [j for j in jobs if float(j[3]["properties"]["s2:processing_baseline"]) >= 4]
    print("products", len(jobs), "baseline 4+", len(check), flush=True)
    token()
    with ThreadPoolExecutor(7) as pool:
        rows = [x for group in pool.map(cached, check) for x in group]
    with (ROOT / "docs/lab/sentinel_offsets.csv").open("w") as f:
        writer = csv.DictWriter(f, fieldnames=list(max(rows, key=len)), lineterminator="\n")
        writer.writeheader()
        writer.writerows(rows)


if __name__ == "__main__":
    main()
