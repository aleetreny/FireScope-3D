"""Compare matched Sentinel-1 RTC passes. Anonymous Planetary Computer access only."""

import logging
from datetime import date, timedelta
from itertools import product
from time import monotonic
from urllib.parse import urlparse

import numpy as np
import orjson as js
import pyarrow.parquet as pq
import rasterio
import requests
import shapely as sh
from pyproj import Transformer
from rasterio.features import geometry_mask
from rasterio.windows import Window

from .context import REFS
from .fetch import RAW, ROOT, download
from .records import read

BASE = "https://planetarycomputer.microsoft.com/api"
ORIGIN = "sentinel1euwestrtc.blob.core.windows.net"


def epsg_code(props):
    return props.get("proj:epsg") or int(props["proj:code"].removeprefix("EPSG:"))


def pairs(scenes, anchor, start, end):
    before, after = [], []
    for item in scenes:
        props = item["properties"]
        if "vv" not in item["assets"] or not sh.geometry.shape(item["geometry"]).covers(anchor):
            continue
        t = props["datetime"][:10]
        if t < start:
            before.append(item)
        elif end < t:
            after.append(item)

    def orbit(scene):
        p = scene["properties"]
        return tuple(
            p[k] for k in ("platform", "sat:relative_orbit", "sat:orbit_state", "sar:instrument_mode")
        ) + (epsg_code(p),)

    def distance(pair):
        a, b = (date.fromisoformat(s["properties"]["datetime"][:10]) for s in pair)
        return (b - a).days, pair[0]["id"], pair[1]["id"]

    return sorted(((a, b) for a, b in product(before, after) if orbit(a) == orbit(b)), key=distance)


class Access:
    def __init__(self):
        self.until = 0

    def window(self, item, anchor):
        asset = item["assets"]["vv"]
        url = asset["href"]
        u = urlparse(url)
        if (
            u.scheme != "https"
            or u.netloc != ORIGIN
            or u.query
            or not u.path.startswith("/sentinel1-grd-rtc/")
        ):
            raise ValueError("unexpected RTC origin")
        if monotonic() >= self.until:
            response = requests.get(BASE + "/sas/v1/token/sentinel-1-rtc", timeout=20)
            response.raise_for_status()
            self.token = response.json()["token"]
            self.until = monotonic() + 600
        with rasterio.open(url + "?" + self.token) as ds:
            epsg = ds.crs.to_epsg()
            if epsg != epsg_code(item["properties"]) or ds.res != (10, 10):
                raise ValueError("unexpected RTC grid")
            t = Transformer.from_crs(4326, epsg, always_xy=True)
            i, j = ds.index(*t.transform(anchor.x, anchor.y))
            w = Window(j - 100, i - 100, 200, 200)
            data = ds.read(1, window=w, masked=True, boundless=True).filled(np.nan)
            return data, ds.window_transform(w), epsg


def compare(r, access):
    g = sh.from_wkb(r["geometry"])
    anchor = max(sh.get_parts(g), key=lambda v: v.area).representative_point()
    start, end = r["start"][:10], r["end"][:10]
    a, b = date.fromisoformat(start) - timedelta(days=30), date.fromisoformat(end) + timedelta(days=30)
    path = RAW / "rtc" / (r["id"] + ".json")
    query = {
        "collections": "sentinel-1-rtc",
        "bbox": ",".join(str(x) for x in anchor.buffer(0.001).bounds),
        "datetime": f"{a}T00:00:00Z/{b}T23:59:59Z",
        "limit": 100,
    }
    download(path, BASE + "/stac/v1/search", query)
    catalog = read(path)
    result = {
        "query": query,
        "matches": len(catalog["features"]),
        "firstPageOnly": any(l["rel"] == "next" for l in catalog["links"]),
    }
    for before, after in pairs(catalog["features"], anchor, start, end):
        left, t1, epsg = access.window(before, anchor)
        right, t2, _ = access.window(after, anchor)
        if t1 != t2:
            continue
        tx = Transformer.from_crs(4326, epsg, always_xy=True)
        mask = geometry_mask(
            [sh.geometry.mapping(sh.transform(g, tx.transform, interleaved=False))],
            out_shape=left.shape,
            transform=t1,
            invert=True,
        )
        keep = mask & np.isfinite(left) & np.isfinite(right) & (left > 0) & (right > 0)
        n = int(keep.sum())
        if n < max(10, mask.sum() * 0.6):
            continue
        visits = [
            {
                "id": s["id"],
                "time": s["properties"]["datetime"],
                "href": s["assets"]["vv"]["href"],
                "checksum": s["assets"]["vv"].get("file:checksum"),
                "median": round(float(np.median(v[keep])), 7),
            }
            for s, v in [(before, left), (after, right)]
        ]
        p = before["properties"]
        return dict(
            result,
            visits=visits,
            common=n,
            inside=int(mask.sum()),
            orbit=p["sat:relative_orbit"],
            direction=p["sat:orbit_state"],
            platform=p["platform"],
            epsg=epsg,
            affine=tuple(t1),
        )
    return dict(result, reason="No matching passes with sufficient common support in search results.")


def run():
    logging.getLogger("rasterio").disabled = True
    logging.getLogger("rasterio._env").disabled = True
    access = Access()
    keys = [p.stem for p in (ROOT / "context/stac").glob("*.json")]
    rows = []
    for layer in ("atlas", "effis"):
        rows += pq.read_table(
            ROOT / f"gis/{layer}.parquet",
            filters=[("id", "in", keys)],
            columns=["id", "start", "end", "geometry"],
        ).to_pylist()
    folder = ROOT / "context/rtc"
    folder.mkdir(exist_ok=True)
    failed = 0
    for row in sorted(rows, key=lambda r: (r["id"] not in REFS, r["id"])):
        path = folder / (row["id"] + ".json")
        if path.exists():
            continue
        try:
            result = compare(row, access)
        except Exception as exc:  # noqa: BLE001 - Never include a signed URL in output.
            print(row["id"], type(exc).__name__, flush=True)
            failed += 1
            if failed >= 4:
                break
        else:
            print(row["id"], result.get("common"), flush=True)
            path.write_bytes(js.dumps(result))
    if failed:
        raise SystemExit("Incomplete RTC run. Retry missing records.")


if __name__ == "__main__":
    with rasterio.Env(
        GDAL_DISABLE_READDIR_ON_OPEN="EMPTY_DIR", GDAL_HTTP_TIMEOUT=25, GDAL_HTTP_MAX_RETRY=1
    ):
        run()
