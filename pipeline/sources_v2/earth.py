"""Authenticated samples from NASA archives and the Copernicus EWDS. Never persist redirects."""

import argparse
import hashlib
import json
import logging
import math
import os
import re
import tempfile
import time
from pathlib import Path
from urllib.parse import urlparse

import modal

ROOT = Path("data/cache/v2")
app = modal.App("fireline-dossier-v2")
image = modal.Image.debian_slim(python_version="3.12").pip_install(
    "requests", "h5py", "pyhdf", "numpy", "netCDF4", "cdsapi", "shapely"
)
secret = modal.Secret.from_name("firescope-earth-apis")
PROVIDERS = {
    "SPL4SMGP": "data.nsidc.earthdatacloud.nasa.gov",
    "VNP64A1": "data.lpdaac.earthdatacloud.nasa.gov",
    "GEDI02_A": "data.lpdaac.earthdatacloud.nasa.gov",
    "SPL3SMP_E": "data.nsidc.earthdatacloud.nasa.gov",
}
EWDS = "https://ewds.climate.copernicus.eu/api"
DATASET = "cems-fire-historical-v1"


def nasa_file(product, url, target):
    import requests

    parsed = urlparse(url)
    if (
        parsed.scheme != "https"
        or parsed.netloc != PROVIDERS[product]
        or parsed.query
        or "/" + product not in parsed.path
        or not parsed.path.endswith((".h5", ".hdf"))
    ):
        raise ValueError("invalid NASA origin")
    digest = hashlib.sha256()
    with requests.get(
        url,
        headers={"Authorization": "Bearer " + os.environ["EARTHDATA_TOKEN"]},
        timeout=(20, 180),
        stream=True,
        allow_redirects=True,
    ) as resp:
        if resp.status_code != 200:
            return {"status": resp.status_code}
        with target.open("wb") as f:
            for block in resp.iter_content(4 * 1024 * 1024):
                digest.update(block)
                f.write(block)
    return {"sha256": digest.hexdigest(), "bytes": target.stat().st_size}


def viirs(path, job):
    import numpy as np
    import shapely as sh
    from pyhdf.SD import SD, SDC

    source = SD(str(path), SDC.READ)
    names = source.datasets()
    lookup = {k.lower().replace(" ", "").replace("_", ""): k for k in names}
    if "burndate" not in lookup:
        raise ValueError("missing burn dates")
    burn = source.select(lookup["burndate"])[:]
    n = burn.shape[0]
    h, v = map(int, re.search(r"h(\d\d)v(\d\d)", job["title"]).groups())
    if "targets" in job:
        # Keep native flags with each monthly sample. Return only cells inside selected footprints.
        from collections import Counter

        qa = source.select("QA")[:]
        unc = source.select("Burn Date Uncertainty")[:]
        results = {}
        for k, blob in job["wkb"].items():
            g = sh.from_wkb(blob)
            sh.prepare(g)
            _, s, _, north = g.bounds
            row = np.arange(n)
            lat = 90 - (v + (row + 0.5) / n) * 10
            keep = (lat >= s) & (lat <= north)
            if not keep.any():
                continue
            lat = lat[keep, None]
            lon = ((h + (np.arange(n) + 0.5) / n) * 10 - 180) / np.cos(np.radians(lat))
            mask = sh.contains_xy(g, lon, lat)
            b = burn[keep][mask]
            flags = qa[keep][mask]
            support = unc[keep][mask]
            valid = (flags & 3 == 3) & (b > 0) & (b <= 366)
            results[k] = {
                "centres": len(b),
                "landValid": int((flags & 3 == 3).sum()),
                "days": dict(Counter(map(int, b[valid]))),
                "qa": dict(Counter(map(int, flags))),
                "uncertaintyMedian": float(np.median(support[valid])) if valid.any() else None,
            }
        source.end()
        return {"summaries": results}
    aoi = sh.from_wkb(job["wkb"])
    ii, jj = np.indices(burn.shape)
    lat = 90 - (v + (ii + 0.5) / n) * 10
    lon = ((h + (jj + 0.5) / n) * 10 - 180) / np.cos(np.radians(lat))
    mask = sh.contains_xy(aoi, lon, lat)
    result = {"layers": list(names), "centres": int(mask.sum()), "shape": list(burn.shape)}
    values = burn[mask]
    result["positive"] = int((values > 0).sum())
    result["zero"] = int((values == 0).sum())
    result["missing"] = int((values < 0).sum())
    result["dates"] = {str(int(i)): int((values == i).sum()) for i in np.unique(values) if 1 <= i <= 366}
    if "qa" in lookup:
        vals = source.select(lookup["qa"])[:][mask]
        result["qa"] = {str(int(i)): int((vals == i).sum()) for i in np.unique(vals)}
    result["pixels"] = [
        [round(float(x), 6), round(float(y), 6), int(d)] for x, y, d in zip(lon[mask], lat[mask], values)
    ]
    source.end()
    return result


def smap(path, job):
    import h5py
    import numpy as np

    obs = []
    with h5py.File(path) as f:
        for phase in ("AM", "PM"):
            group = f["Soil_Moisture_Retrieval_Data_" + phase]
            suffix = "_pm" if phase == "PM" else ""
            lat, lon = [group[k + suffix][:] for k in ("latitude", "longitude")]
            x, y = job["lon"], job["lat"]
            dist2 = ((lat - y) * 111.2) ** 2 + ((lon - x) * 111.2 * math.cos(math.radians(y))) ** 2
            i, j = np.unravel_index(np.argmin(dist2), dist2.shape)
            if dist2[i, j] > 100:
                continue
            value = float(group["soil_moisture" + suffix][i, j])
            flag = int(group["retrieval_qual_flag" + suffix][i, j])
            # Retain retrievals with poorer quality only as flagged audit fields.
            raw = round(value, 6) if 0 <= value <= 1 else None
            obs.append(
                {
                    "phase": phase,
                    "raw": raw,
                    "km": round(float(np.sqrt(dist2[i, j])), 3),
                    "lat": float(lat[i, j]),
                    "lon": float(lon[i, j]),
                    "qa": flag,
                    "moisture": round(value, 6) if flag & 3 == 0 and 0 <= value <= 1 else None,
                }
            )
    return {"observations": obs}


def smap_land(path, job):
    import h5py
    import numpy as np

    with h5py.File(path) as f:
        lat, lon = f["cell_lat"][:], f["cell_lon"][:]
        dist2 = ((lat - job["lat"]) * 111.2) ** 2 + (
            (lon - job["lon"]) * 111.2 * math.cos(math.radians(job["lat"]))
        ) ** 2
        i, j = np.unravel_index(np.argmin(dist2), dist2.shape)
        km = round(float(np.sqrt(dist2[i, j])), 3)
        if km > 10:
            raise ValueError("unsupported cell")
        fields = {}
        for k in ("sm_surface", "sm_rootzone"):
            d = f["Geophysical_Data"][k]
            val = float(d[i, j])
            if 0 <= val <= 1:
                fields[k] = round(val, 6)
        return {"cellLon": float(lon[i, j]), "cellLat": float(lat[i, j]), "km": km, "fields": fields}


def gedi(path, job):
    import h5py
    import numpy as np
    import shapely as sh

    g = sh.from_wkb(job["wkb"])
    sh.prepare(g)
    samples = []
    raw = 0
    with h5py.File(path) as f:
        for beam in sorted(k for k in f if k.startswith("BEAM")):
            b = f[beam]
            x, y = b["lon_lowestmode"][:], b["lat_lowestmode"][:]
            selected = sh.contains_xy(g, x, y)
            raw += int(selected.sum())
            if selected.any():
                valid = selected & (b["quality_flag"][:] == 1) & (b["degrade_flag"][:] == 0)
                selected_indices = np.flatnonzero(valid)
                if not selected_indices.size:
                    continue
                start, end = int(selected_indices.min()), int(selected_indices.max()) + 1
                heights = b["rh"][start:end, 98]
                shots = b["shot_number"][start:end]
                for i in selected_indices:
                    rh = float(heights[i - start])
                    if np.isfinite(rh) and rh >= 0:
                        samples.append(
                            [beam, str(int(shots[i - start])), float(x[i]), float(y[i]), round(rh, 2)]
                        )
    return {"inside": raw, "samples": samples}


def weather(path, job):
    import zipfile

    import cdsapi
    import netCDF4 as nc
    import numpy as np

    logging.disable(logging.CRITICAL)
    client = cdsapi.Client(
        url=EWDS,
        key=os.environ["EWDS_API_KEY"],
        quiet=True,
        progress=False,
        retry_max=2,
        timeout=120,
        sleep_max=15,
    )
    client.retrieve(DATASET, job["params"], str(path))
    result = {"sha256": hashlib.sha256(path.read_bytes()).hexdigest(), "bytes": path.stat().st_size}
    if zipfile.is_zipfile(path):
        with zipfile.ZipFile(path) as z:
            files = [z.read(k) for k in z.namelist() if k.endswith(".nc")]
    else:
        files = [path.read_bytes()]
    rows = []
    for data in files:
        with nc.Dataset("in.nc", memory=data) as ds:
            names = list(ds.variables)
            t = ds["valid_time"] if "valid_time" in names else ds["time"]
            times = nc.num2date(t[:], t.units)
            if "locations" in job:
                from pipeline.sources_v2.fireweather import sample

                rows.extend(sample(ds, times, job["locations"]))
                continue
            lat, lon = ds["latitude"][:], ds["longitude"][:]
            var = ds.variables.get("fwinx")
            if var is None:
                raise ValueError("missing FWI field")
            i = int(np.abs(lat - job["lat"]).argmin())
            j = int(np.abs((lon - job["lon"] + 180) % 360 - 180).argmin())
            values = var[:, i, j]
            for date, value in zip(times, values):
                rows.append(
                    [
                        date.strftime("%Y-%m-%d"),
                        None
                        if np.ma.is_masked(value) or not np.isfinite(value)
                        else round(float(value), 4),
                    ]
                )
            result.update(variable=var.name, lat=float(lat[i]), lon=float(lon[j]))
    return dict(result, observations=sorted(rows))


@app.function(
    image=image, secrets=[secret], cpu=1, memory=4096, region="us-east", timeout=1200, max_containers=2
)
def process(job):
    start = time.monotonic()
    product = job["product"]
    logging.disable(logging.CRITICAL)
    try:
        with tempfile.TemporaryDirectory() as tmp:
            path = Path(tmp) / "granule"
            if product == "fwi":
                result = weather(path, job)
            else:
                result = nasa_file(product, job["url"], path)
                if "sha256" in result:
                    func = {"VNP64A1": viirs, "SPL3SMP_E": smap, "SPL4SMGP": smap_land, "GEDI02_A": gedi}[
                        product
                    ]
                    result.update(func(path, job))
    except Exception as error:  # noqa: BLE001 - never propagate secrets or signed URLs
        # Never log a request, an exception message or signed redirect URLs.
        import traceback

        result = {
            "error": type(error).__name__,
            "lines": [
                frame.lineno
                for frame in traceback.extract_tb(error.__traceback__)
                if frame.filename.endswith("earth.py")
            ],
        }
        status = getattr(getattr(error, "response", None), "status_code", None)
        if status:
            result["status"] = status
            if product == "fwi" and status == 400:
                # Keep only known diagnostic categories from the official catalogue.
                details = error.response.text.lower()
                result["diagnosis"] = [
                    k
                    for k in [
                        *job["params"],
                        "licence",
                        "licen",
                        "invalid",
                        "not available",
                        "required",
                        "selection",
                        "too large",
                        "invalid combination",
                        "not valid",
                        "missing",
                        "unexpected",
                        "not found",
                        "not allowed",
                        "not supported",
                        "list",
                        "string",
                    ]
                    if k in details
                ]
    return dict(result, elapsed=time.monotonic() - start)


def remote(jobs):
    output = ROOT / "context/earth"
    output.mkdir(exist_ok=True, parents=True)
    pending = [job for job in jobs if not (output / (job["item"] + ".json")).exists()]
    if not pending:
        return
    failed = 0
    with modal.enable_output(), app.run():
        for job, result in zip(pending, process.map(pending), strict=True):
            print(
                job["id"],
                job["item"],
                {
                    k: v
                    for k, v in result.items()
                    if k not in ("samples", "observations", "pixels", "dates", "sha256", "summaries")
                },
                flush=True,
            )
            if "error" not in result and "status" not in result:
                out = {**{k: v for k, v in job.items() if k not in ("wkb", "locations")}, **result}
                path = output / (job["item"] + ".json")
                temp = path.with_suffix(".part")
                temp.write_text(json.dumps(out, allow_nan=False))
                temp.replace(path)
            else:
                failed += 1
    if failed:
        raise SystemExit(f"{failed} incomplete downloads. Rerun to retry missing items.")


if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    parser.add_argument("mode", choices=["test", "fwi", "nasa", "tiles", "regional", *PROVIDERS])
    mode = parser.parse_args().mode
    jobs = json.loads((ROOT / "earth-jobs.json").read_bytes())
    for j in jobs:
        j["wkb"] = bytes.fromhex(j["wkb"])
    if mode == "regional":
        jobs = json.loads((ROOT / "weather-jobs.json").read_bytes())
    elif mode == "tiles":
        jobs = json.loads((ROOT / "tiles.json").read_bytes())
        import gzip

        locations = json.loads(gzip.decompress((ROOT / "tile-locations.json.gz").read_bytes()))
        for j in jobs:
            j["wkb"] = {k: bytes.fromhex(locations[k]) for k in j["targets"]}
    elif mode == "test":
        jobs = [
            next(j for j in jobs if j["product"] == p) for p in ("VNP64A1", "SPL3SMP_E", "GEDI02_A", "fwi")
        ]
    elif mode in PROVIDERS:
        jobs = [j for j in jobs if j["product"] == mode]
    else:
        jobs = [j for j in jobs if (j["product"] == "fwi") == (mode == "fwi")]
    remote(jobs)
