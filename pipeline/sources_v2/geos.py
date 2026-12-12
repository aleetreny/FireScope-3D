"""NOAA ABI full-disk scans near the largest mapped hourly change in each GOFER case."""

import argparse
import hashlib
import json
from datetime import datetime, timedelta
from itertools import pairwise
from pathlib import Path
from xml.etree.ElementTree import fromstring

import modal

ROOT = Path("data/cache/v2")
app = modal.App("fireline-dossier-v2")
image = modal.Image.debian_slim(python_version="3.12").pip_install(
    "netCDF4", "numpy", "pyproj", "requests", "shapely"
)


def sample(ds, g):
    import numpy as np
    import shapely as sh
    from pyproj import Proj

    p = ds["goes_imager_projection"]
    height = p.perspective_point_height
    projection = Proj(
        proj="geos",
        h=height,
        lon_0=p.longitude_of_projection_origin,
        sweep=p.sweep_angle_axis,
        a=p.semi_major_axis,
        b=p.semi_minor_axis,
    )
    x, y = ds["x"][:].astype("f8") * height, ds["y"][:].astype("f8") * height
    w, s, e, n = sh.transform(g, projection, interleaved=False).bounds

    def extent(coords, first, last):
        i = np.flatnonzero((coords >= first - 3000) & (coords <= last + 3000))
        return slice(i.min(), i.max() + 1)

    ix, iy = extent(x, w, e), extent(y, s, n)
    lon, lat = projection(*np.meshgrid(x[ix], y[iy]), inverse=True)
    inside = sh.contains_xy(g, lon, lat)
    code = ds["Mask"][iy, ix].filled(-99)
    qa = ds["DQF"][iy, ix].filled(255)
    power = ds["Power"][iy, ix].filled(np.nan)
    if ds["Power"].units != "MW":
        raise ValueError("Unexpected unit")
    keep = inside & np.isin(code, [10, 11, 30, 31]) & (qa == 0)
    pixels = [
        [
            round(float(lon[i, j]), 6),
            round(float(lat[i, j]), 6),
            int(code[i, j]),
            round(float(power[i, j]), 2) if np.isfinite(power[i, j]) and power[i, j] >= 0 else None,
        ]
        for i, j in zip(*np.nonzero(keep))
    ]
    return {
        "time": ds.time_coverage_start,
        "end": ds.time_coverage_end,
        "centres": int(inside.sum()),
        "valid": int(np.sum(inside & np.isin(qa, [0, 1]))),
        "pixels": pixels,
    }


@app.function(image=image, cpu=1, memory=1024, max_containers=2, region="us-east", timeout=600)
def scans(job):
    import netCDF4 as nc
    import requests
    import shapely as sh

    sat = job["satellite"]
    if sat not in (16, 17):
        raise ValueError(sat)
    prefix = "ABI-L2-FDCF/" + datetime.fromisoformat(job["hour"]).strftime("%Y/%j/%H/")
    url = f"https://noaa-goes{sat}.s3.amazonaws.com/"
    g = sh.from_wkb(job["geometry"])
    sh.prepare(g)
    results = []
    with requests.Session() as session:
        listing = session.get(url, params={"list-type": 2, "prefix": prefix}, timeout=30)
        listing.raise_for_status()
        doc = fromstring(listing.content)
        if doc.findtext("{*}IsTruncated") != "false":
            raise ValueError("incomplete listing")
        for key in sorted(k.text for k in doc.findall(".//{*}Key")):
            if not key.startswith(prefix) or not key.endswith(".nc"):
                continue
            result = session.get(url + key, timeout=60)
            result.raise_for_status()
            data = result.content
            with nc.Dataset("scan.nc", memory=data) as ds:
                observation = sample(ds, g)
            results.append(
                dict(observation, url=url + key, sha256=hashlib.sha256(data).hexdigest(), bytes=len(data))
            )
    return {"id": job["id"], "hour": job["hour"], "satellite": sat, "scans": results}


def plan(root):
    import pyarrow.parquet as pq

    rows = pq.read_table(
        ROOT / "gis/atlas.parquet", filters=[("source", "=", "gofer")], columns=["id", "geometry"]
    )
    for row in rows.to_pylist():
        path = root / "frontend/public/atlas/lab/gofer" / row["id"] / "steps.json"
        steps = json.loads(path.read_bytes())
        _, t = max((b["ha"] - a["ha"], b["time"]) for a, b in pairwise(steps))
        hour = (datetime.fromisoformat(t) - timedelta(hours=1)).isoformat().replace("+00:00", "Z")
        for sat in (16, 17):
            yield dict(row, hour=hour, satellite=sat)


def run(root):
    folder = ROOT / "context/goes"
    folder.mkdir(exist_ok=True, parents=True)
    jobs = {folder / (r["id"] + "-" + str(r["satellite"]) + ".json"): r for r in plan(root)}
    pending = {k: v for k, v in jobs.items() if not k.exists()}
    if pending:
        with modal.enable_output(), app.run():
            for path, obj in zip(pending, scans.map(list(pending.values())), strict=True):
                data = obj["scans"]
                path.write_text(json.dumps(obj, allow_nan=False))
                print(path.name, len(data), sum(len(s["pixels"]) for s in data), flush=True)


if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    parser.add_argument("root", type=Path)
    run(parser.parse_args().root)
