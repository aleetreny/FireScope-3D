"""Build retrospective terrain, weather and imagery for mapped progressions.

Run after importing the European catalogue. Sources are cached separately from
published derivatives. No credential, paid API or running server required.
"""
import argparse
from concurrent.futures import ThreadPoolExecutor
from datetime import date, timedelta
import hashlib
import json
import math
from pathlib import Path
import subprocess
from urllib.parse import urlencode

import numpy as np
from PIL import Image
from scipy.ndimage import map_coordinates

ROOT = Path(__file__).resolve().parents[2]
BASE = ROOT / "data/processed/euro-atlas"
RAW = ROOT / "data/raw/context"
OUT = ROOT / "data/processed/context"
ERA = "https://archive-api.open-meteo.com/v1/archive"
SEARCH = "https://earth-search.aws.element84.com/v1/search"
FIELDS = ["temperature_2m", "relative_humidity_2m", "wind_speed_10m", "wind_direction_10m", "precipitation"]


def dump(path, data):
    path.write_text(json.dumps(data, separators=(",", ":"), ensure_ascii=False, allow_nan=False))


def download(url, kind):
    path = RAW / kind / hashlib.sha256(url.encode()).hexdigest()
    if not path.exists():
        path.parent.mkdir(parents=True, exist_ok=True)
        content = subprocess.check_output(["curl", "-sfSL", "--max-time", "35", "--retry", "2", url])
        if not content or (kind != "tiles" and not json.loads(content)):
            raise ValueError(f"Empty response at {url}")
        path.write_bytes(content)
    return path


def bounds(steps):
    coords = np.array([pt for st in steps for ring in st["rings"] for pt in ring])
    (w, s), (e, n) = coords.min(0), coords.max(0)
    x, y = (w+e)/2, (n+s)/2
    aspect = math.cos(math.radians(y))
    span = max((e-w)*aspect, n-s, .035) * 1.42
    return [round(float(v), 6) for v in (x-span/2/aspect, y-span/2, x+span/2/aspect, y+span/2)]


def height(box, dest):
    w, s, e, n = box
    zoom = min(12, math.ceil(math.log2(360 / (e-w))))
    scale = 2 ** zoom
    x = (np.linspace(w, e, 257)+180)/360*scale
    lat = np.radians(np.linspace(n, s, 257))
    y = (1-np.arcsinh(np.tan(lat))/np.pi)/2*scale
    tiles = []
    for j in range(int(y[0]), int(y[-1])+1):
        row = []
        for i in range(int(x[0]), int(x[-1])+1):
            url = f"https://s3.amazonaws.com/elevation-tiles-prod/terrarium/{zoom}/{i}/{j}.png"
            a = np.asarray(Image.open(download(url, "tiles")).convert("RGB"), dtype=float)
            row.append(a[:, :, 0]*256 + a[:, :, 1] + a[:, :, 2]/256 - 32768)
        tiles.append(np.concatenate(row, axis=1))
    yy, xx = np.meshgrid((y-int(y[0]))*256-.5, (x-int(x[0]))*256-.5, indexing="ij")
    z = map_coordinates(np.concatenate(tiles), [yy, xx], order=1, mode="nearest")
    if not (-11000 < z.min() <= z.max() < 9000):
        raise ValueError("Implausible DEM")
    # Integer metres, stored in two lossless channels. Rows run north to south.
    encoded = np.rint(z).astype(np.int32) + 32768
    Image.fromarray(np.stack((encoded//256, encoded%256, np.zeros_like(z)), axis=-1).astype("uint8")).save(dest)
    return dict(zoom=zoom, minM=round(float(z.min())), maxM=round(float(z.max())))


def weather(record):
    t0, t1 = (date.fromisoformat(record[k][:10]) for k in ["start", "end"])
    if not 0 <= (t1-t0).days <= 60:
        raise ValueError("Invalid weather dates")
    url = ERA + "?" + urlencode(dict(latitude=round(record["lat"], 4), longitude=round(record["lon"], 4),
        start_date=t0, end_date=t1, hourly=",".join(FIELDS), models="era5", timezone="GMT", wind_speed_unit="kmh"))
    info = json.loads(download(url, "weather").read_bytes())
    h = info["hourly"]
    if info.get("utc_offset_seconds") != 0 or len(h["time"]) != 24*((t1-t0).days+1):
        raise ValueError("Incomplete ERA5 record")
    data = [[h[f][i] for f in FIELDS] for i in range(len(h["time"]))]
    return dict(start=h["time"][0]+"Z", lat=info["latitude"], lon=info["longitude"], fields=FIELDS, rows=data, url=url)


def images(box, row, side):
    from collections import defaultdict
    import rasterio
    from rasterio.enums import Resampling
    from rasterio.transform import from_bounds
    from rasterio.warp import reproject
    after = side == "after"
    base = date.fromisoformat(row["end" if after else "start"][:10])
    low, high = ((1, 42) if after else (-42, -1))
    start = base+timedelta(days=low)
    end = base+timedelta(days=high)
    by_day = defaultdict(dict)
    url = SEARCH+"?"+urlencode({"collections": "sentinel-2-l2a", "bbox": ",".join(map(str, box)),
                               "datetime": f"{start}T00:00:00Z/{end}T23:59:59Z", "limit": 100}, safe=",:/")
    for item in json.loads(download(url, "stac").read_bytes())["features"]:
        prop = item["properties"]
        if "visual" in item["assets"]:
            by_day[prop["datetime"][:10]][prop.get("grid:code", item["id"][4:9])] = item

    def rank(day):
        return np.mean([it["properties"]["eo:cloud_cover"] for it in by_day[day].values()]) + .4*abs((date.fromisoformat(day)-base).days)

    size = 960
    tr = from_bounds(*box, size, size)
    best = None
    with rasterio.Env(GDAL_DISABLE_READDIR_ON_OPEN="EMPTY_DIR", GDAL_HTTP_TIMEOUT=20,
                      CPL_VSIL_CURL_ALLOWED_EXTENSIONS=".tif", GDAL_HTTP_MAX_RETRY=1):
        for day in sorted(by_day, key=rank)[:4]:
            coverage = np.zeros((size, size), dtype=bool)
            scene = np.zeros((3, size, size), "uint8")
            products = []
            for it in sorted(by_day[day].values(), key=lambda k: k["properties"]["eo:cloud_cover"]):
                href = it["assets"]["visual"]["href"]
                if not href.startswith("https://"):
                    continue
                out = np.zeros_like(scene)
                try:
                    with rasterio.open(href, overview_level=0) as src:
                        reproject(rasterio.band(src, [1, 2, 3]), out, dst_transform=tr,
                                  dst_crs="EPSG:4326", resampling=Resampling.bilinear)
                except rasterio.errors.RasterioError:
                    continue
                valid = (~coverage) & (out.max(0) > 0)
                if valid.any():
                    products.append(it["id"])
                    scene[:, valid] = out[:, valid]
                    coverage |= valid
                if coverage.all():
                    break
            if not coverage.any():
                continue
            score = float(coverage.mean())
            if best is None or score > best[0]:
                best = score, scene, day, products
            if score > .995:
                break
    if not best or best[0] < .90:
        return None
    coverage, scene, day, products = best
    Image.fromarray(scene.transpose(1, 2, 0)).save(OUT/f"{row['id']}-{side}.jpg", quality=86, optimize=True)
    return dict(date=day, products=products, coverage=round(coverage, 4))


def run(row, photo):
    rid = row["id"]
    file = OUT/f"{rid}.json"
    c = json.loads(file.read_text()) if file.exists() else {}
    study = json.loads((BASE / row["file"]).read_text())
    box = bounds(study["steps"])
    if study.get("undated"):
        w, s, e, n = box
        if any(not (w <= x <= e and s <= y <= n)
               for ring in study["undated"]["rings"] for x, y in ring):
            box = bounds([*study["steps"], study["undated"]])
    if c.get("bbox") != box:
        c = {"bbox": box}
    for k, get in [("terrain", lambda: height(box, OUT/f"{rid}.png")), ("weather", lambda: weather(row)),
                   ("before", lambda: images(box, row, "before")), ("after", lambda: images(box, row, "after"))]:
        if k in c or (k in ("before", "after") and not photo):
            continue
        try:
            value = get()
            if value:
                c[k] = value
                dump(file, c)
        except (ValueError, KeyError, OSError, subprocess.CalledProcessError) as exc:
            print(rid, k, str(exc)[:160], flush=True)
    print(rid, list(c), flush=True)
    return rid, c


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--scenes", type=int, default=18)
    parser.add_argument("--workers", type=int, default=4)
    parser.add_argument("--index-only", action="store_true")
    args = parser.parse_args()
    OUT.mkdir(parents=True, exist_ok=True)
    rows = [r for r in json.loads((BASE/"index.json").read_text()) if r["steps"] >= 1 and r["file"]]
    rows.sort(key=lambda r: (-r["steps"], -r["ha"], r["id"]))
    # Sample recent cases with many dated maps across different countries.
    queue = [r for r in rows if r["start"][:4] >= "2018" and r["ha"] >= 500 and r["steps"] >= 3]
    chosen = []
    while queue and len(chosen) < args.scenes:
        for country in sorted(set(r["country"] for r in queue)):
            if len(chosen) >= args.scenes:
                break
            r = next(it for it in queue if it["country"] == country)
            queue.remove(r)
            chosen.append(r["id"])
    rows.sort(key=lambda r: r["id"] not in chosen)
    if not args.index_only:
        with ThreadPoolExecutor(args.workers) as pool:
            list(pool.map(lambda row: run(row, row["id"] in chosen), rows))
    index = {}
    for row in rows:
        path = OUT / (row["id"]+".json")
        if not path.exists():
            continue
        c = json.loads(path.read_text())
        rec = {k: True for k in ["terrain", "weather", "before", "after"] if k in c}
        if "terrain" in c:
            rec["relief"] = c["terrain"]["maxM"] - c["terrain"]["minM"]
        if "weather" in c:
            speeds = [h[2] for h in c["weather"]["rows"] if h[2] is not None]
            if speeds:
                rec["wind"] = max(speeds)
        index[row["id"]] = rec
    dump(OUT / "index.json", index)
    print(len(index), {k: sum(k in r for r in index.values()) for k in ["weather", "terrain", "before", "after"]})


if __name__ == "__main__":
    main()
