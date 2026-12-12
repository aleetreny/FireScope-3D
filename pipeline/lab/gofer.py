"""Hourly GOFER-Combined replay archive with reversible cell changes and 3D context."""

import re
from concurrent.futures import ThreadPoolExecutor
from datetime import date, timedelta
from hashlib import md5

import numpy as np
import pyogrio
import rasterio
from PIL import Image
from rasterio.features import rasterize
from rasterio.transform import from_bounds

from pipeline.atlas.enrich import bounds, height, weather

from .common import RAW, SITE, digest, dump, read, request
from .imagery import CONFIG, best, scenes, wgs

URL = "https://zenodo.org/records/10442843"
OUT = SITE / "gofer"
N = 512


def mosaic(row, path):
    """Clear-land composite for wide extents that straddle multiple orbits."""
    ref = date.fromisoformat(row["start"][:10])
    box = row["bbox"]
    days = scenes(box, ref - timedelta(days=55), ref - timedelta(days=1))
    rgb = np.zeros((3, 1280, 1280), dtype="uint8")
    dates = []
    ids = []
    for day in sorted(days, reverse=True):
        for it in days[day].values():
            try:
                valid = np.isin(wgs(it["assets"]["scl"]["href"], box, 1280, 1, True)[0], [4, 5, 6, 7])
                use = valid & (rgb.max(axis=0) == 0)
                if not use.any():
                    continue
                out = wgs(it["assets"]["visual"]["href"], box, 1280, 3)
            except (ValueError, rasterio.errors.RasterioError):
                continue
            rgb[:, use] = out[:, use]
            dates.append(day)
            ids.append(it["id"])
        coverage = float((rgb.max(axis=0) > 0).mean())
        if coverage > 0.995:
            break
    if dates and coverage >= 0.98:
        Image.fromarray(rgb.transpose(1, 2, 0)).save(path / "surface.jpg", quality=81, optimize=True)
        dump(
            path / "before.json",
            dict(
                source="Sentinel-2 L2A composite",
                relation="before",
                dates=dates,
                products=ids,
                coverage=round(coverage, 5),
            ),
        )


def reanalysis(row):
    start = date.fromisoformat(row["start"][:10])
    end = date.fromisoformat(row["end"][:10])
    if (end - start).days <= 60:
        return weather(row)
    batches = []
    while start <= end:
        last = min(start + timedelta(days=49), end)
        batches.append(weather(dict(row, start=start.isoformat(), end=last.isoformat())))
        start = last + timedelta(days=1)
    assert len({(b["lat"], b["lon"]) for b in batches}) == 1
    part = dict(
        batches[0], rows=[v for b in batches for v in b["rows"]], urls=[b["url"] for b in batches]
    )
    del part["url"]
    return part


def process(item):
    (name, year), table = item
    rid = "gofer-" + str(year) + "-" + re.sub("[^a-z0-9]+", "-", name.lower())
    table = table.sort_values("tUTC")
    path = OUT / rid
    path.mkdir(parents=True, exist_ok=True)
    w, s, e, n = table.total_bounds
    box = bounds([dict(rings=[[[w, s], [e, n]]])])
    if not (path / "steps.json").exists():
        prev = np.zeros((N, N), dtype=bool)
        delta = []
        steps = []
        for rec in table.itertuples():
            mask = rasterize(
                [rec.geometry], out_shape=(N, N), transform=from_bounds(*box, N, N), dtype="uint8"
            ).astype(bool)
            flips = np.flatnonzero((prev ^ mask).ravel())
            delta.append(flips.astype("<u4"))
            steps.append(
                dict(
                    time=rec.tUTC.replace(" ", "T") + "Z",
                    ha=round(float(rec.farea) * 100, 2),
                    perimeterKm=float(rec.fperim),
                    count=len(flips),
                    departed=int((prev & ~mask).sum()),
                    cells=int(mask.sum()),
                )
            )
            prev = mask
        np.concatenate(delta).astype("<u4").tofile(path / "changes.bin")
        dump(path / "steps.json", steps)
    steps = read(path / "steps.json")
    row = dict(
        id=rid,
        name=name,
        country="US",
        lat=round((n + s) / 2, 6),
        lon=round((w + e) / 2, 6),
        bbox=box,
        width=N,
        start=steps[0]["time"],
        end=steps[-1]["time"],
        ha=steps[-1]["ha"],
        steps=len(steps),
        source="GOFER-Combined",
        url=URL,
        credit="Liu et al. (2024)",
        license="CC BY 4.0",
    )
    if not (path / "terrain.json").exists():
        dump(path / "terrain.json", height(box, path / "height.png"))
    if not (path / "weather.json").exists():
        try:
            dump(path / "weather.json", reanalysis(row))
        except Exception:
            print(rid, "weather unavailable", flush=True)
    row["weather"] = (path / "weather.json").exists()
    if not (path / "before.json").exists():
        try:
            with rasterio.Env(**CONFIG):
                scene = best(box, date.fromisoformat(row["start"][:10]), "before")
            if scene:
                rgb, metadata = scene
                Image.fromarray(rgb.transpose(1, 2, 0)).save(
                    path / "surface.jpg", quality=81, optimize=True
                )
                dump(path / "before.json", metadata)
        except Exception:
            print(rid, "imagery unavailable", flush=True)
    if not (path / "before.json").exists():
        from .landsat import get

        with rasterio.Env(
            **{**CONFIG, "CPL_VSIL_CURL_ALLOWED_EXTENSIONS": ".tif,.TIF", "CPL_LOG": "/dev/null"}
        ):
            get(row, "before", path)
    if not (path / "before.json").exists():
        with rasterio.Env(**CONFIG):
            mosaic(row, path)
    row["imagery"] = (path / "before.json").exists()
    print(rid, len(steps), row["imagery"], flush=True)
    return row


def main():
    metadata = read(request("https://zenodo.org/api/records/10442843", RAW / "gofer.json"))
    archive = request(URL + "/files/GOFER.zip", RAW / "GOFER.zip", 300)
    if "md5:" + md5(archive.read_bytes()).hexdigest() != metadata["files"][0]["checksum"]:
        raise ValueError("GOFER checksum mismatch")
    seq = pyogrio.read_dataframe(f"/vsizip/{archive}/GOFER/GOFER_Combined/GOFERC_fireProg.shp")
    if seq.crs.to_epsg() != 4326 or seq.duplicated(["fname", "fyear", "tUTC"]).any():
        raise ValueError("Unexpected GOFER schema")
    with ThreadPoolExecutor(4) as pool:
        rows = list(pool.map(process, seq.groupby(["fname", "fyear"])))
    dump(OUT / "index.json", dict(archiveSHA256=digest(archive), records=rows))
    print(len(rows), sum(r["steps"] for r in rows))


if __name__ == "__main__":
    main()
