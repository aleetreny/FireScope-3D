"""Context and discovery. Keep metadata matches separate from pixel evidence."""

import argparse
import io
import time
import zipfile
from datetime import date, timedelta
from pathlib import Path

import orjson as js
import requests
from shapely.geometry import Point, shape

from .fetch import RAW, ROOT, download
from .records import read

STAC = "https://earth-search.aws.element84.com/v1/search"
ERA = "https://archive-api.open-meteo.com/v1/archive"
CMR = "https://cmr.earthdata.nasa.gov/search/granules.json"
POP = "https://data.worldpop.org/GIS/Population/Global_2000_2020_1km/2020"
REFS = {"ourense", "pt-081", "effis-281119"}


def cases(w):
    rows = [{"id": "ourense", "start": "2025-08-16", "end": "2025-08-30", "lon": -7.05, "lat": 42.42}]
    rows += read(w / "euro-atlas/index.json") + read(w / "lab/gofer/index.json")["records"]
    ids = read(w / "effis-scenes/index.json")
    rows += [
        {"id": "effis-" + r[0], "start": r[4], "end": r[5], "lon": r[7], "lat": r[8]}
        for r in read(w / "effis/index.json")
        if r[0] in ids
    ]
    return sorted(rows, key=lambda r: r["id"] not in REFS)


def query(mode, r):
    x, y = r["lon"], r["lat"]
    start, end = [date.fromisoformat(r[k][:10]) for k in ("start", "end")]

    def span(a, b):
        return f"{a}T00:00:00Z/{b}T23:59:59Z"

    bbox = f"{x - 0.01:.6f},{y - 0.01:.6f},{x + 0.01:.6f},{y + 0.01:.6f}"
    if mode == "stac":
        params = {
            "collections": "sentinel-1-grd,sentinel-2-l2a",
            "bbox": bbox,
            "limit": 250,
            "datetime": span(start - timedelta(days=7), end + timedelta(days=7)),
        }
        return STAC, params
    if mode == "era":
        return ERA, {
            "latitude": y,
            "longitude": x,
            "start_date": str(start),
            "end_date": str(end),
            "models": "era5_land",
            "hourly": "temperature_2m,soil_moisture_0_to_7cm",
            "elevation": "nan",
        }
    return CMR, {
        "short_name": mode,
        "bounding_box": bbox,
        "page_size": 100,
        "temporal": span(start - timedelta(days=180 if mode == "GEDI02_A" else 0), end).replace("/", ","),
    }


def parse(mode, r, d):
    if mode == "stac":
        items = [
            {
                "id": f["id"],
                "collection": f["collection"],
                "time": f["properties"]["datetime"],
                "cloud": f["properties"].get("eo:cloud_cover"),
            }
            for f in d["features"]
            if shape(f["geometry"]).covers(Point(r["lon"], r["lat"]))
        ]
        return {"items": items, "truncated": d["numberMatched"] > len(d["features"])}
    if mode == "era":
        if d["utc_offset_seconds"] != 0:
            raise ValueError("time zone")
        hourly = d["hourly"]
        if not all(len(i) == len(hourly["time"]) for i in hourly.values()):
            raise ValueError("hourly alignment")
        return {"lon": d["longitude"], "lat": d["latitude"], "hourly": hourly, "units": d["hourly_units"]}
    return {
        "granules": [
            {"id": i["id"], "title": i["title"], "start": i["time_start"]} for i in d["feed"]["entry"]
        ]
    }


def collect(mode, w):
    folder = ROOT / "context" / mode
    folder.mkdir(parents=True, exist_ok=True)
    for r in cases(w):
        if mode not in ("stac", "era") and r["id"] not in REFS:
            continue
        if mode == "stac" and int(r["end"][:4]) < 2014:
            continue
        path = folder / (r["id"] + ".json")
        if path.exists():
            continue
        url, params = query(mode, r)
        try:
            raw = RAW / mode / path.name
            download(raw, url, params)
            path.write_bytes(js.dumps(dict(query=params, **parse(mode, r, read(raw)))))
            print(mode, r["id"], flush=True)
        except (ValueError, KeyError, requests.RequestException) as exc:
            print(mode, r["id"], type(exc).__name__, flush=True)
            if getattr(exc, "response", None) is not None and exc.response.status_code == 429:
                break
        time.sleep(1.2 if mode == "era" else 0.4)


def worldpop(w):
    import pycountry

    for code in read(w / "geography/countries.json"):
        c = pycountry.countries.get(alpha_2=code)
        if c is None:
            continue
        iso = c.alpha_3
        try:
            download(
                RAW / "worldpop" / (code + ".tif"), f"{POP}/{iso}/{iso.lower()}_ppp_2020_1km_Aggregated.tif"
            )
            print(code, iso, flush=True)
        except requests.HTTPError as e:
            print(code, e.response.status_code, flush=True)


def brazil():
    import openpyxl
    import pyarrow as pa
    import pyarrow.parquet as pq

    with zipfile.ZipFile(RAW / "br.zip") as z:
        name = next(k for k in z.namelist() if k.endswith("-BIOMES.xlsm"))
        w = openpyxl.load_workbook(io.BytesIO(z.read(name)), read_only=True, data_only=True)
        rows = iter(w["ANNUAL_FIRE_BY_COVERAGE"].values)
        years = [int(y[1:]) for y in next(rows)[5:]]
        data = [
            {"biome": r[1], "code": r[2], "class_id": r[3], "cover": r[4], "year": y, "ha": v}
            for r in rows
            for y, v in zip(years, r[5:], strict=True)
            if v is not None
        ]
    if any(r["ha"] < 0 for r in data) or len({(r["code"], r["class_id"], r["year"]) for r in data}) != len(
        data
    ):
        raise ValueError("bad MapBiomas series")
    (ROOT / "context").mkdir(exist_ok=True)
    pq.write_table(pa.Table.from_pylist(data), ROOT / "context/mapbiomas.parquet", compression="zstd")


if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    parser.add_argument("root", type=Path)
    parser.add_argument(
        "modes", nargs="+", choices=["stac", "era", "worldpop", "VNP64A1", "GEDI02_A", "SPL3SMP_E", "br"]
    )
    args = parser.parse_args()
    for mode in args.modes:
        w = args.root / "frontend/public/atlas"
        if mode == "worldpop":
            worldpop(w)
        elif mode == "br":
            brazil()
        else:
            collect(mode, w)
