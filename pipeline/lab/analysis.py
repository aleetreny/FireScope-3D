"""Spatial summaries of published dated polygons and measured context."""

from concurrent.futures import ProcessPoolExecutor
from math import cos, radians

import numpy as np
import shapely as sh
from PIL import Image
from pyproj import Geod
from rasterio.features import rasterize
from rasterio.transform import from_bounds
from scipy.ndimage import map_coordinates

from .common import BASE, CACHE, CONTEXT, SITE, anchor, dump, read, stamp

GEOD = Geod(ellps="WGS84")
COVER = {
    10: "Trees",
    20: "Shrubland",
    30: "Grassland",
    40: "Cropland",
    50: "Built-up",
    60: "Bare or sparse",
    70: "Snow and ice",
    80: "Water",
    90: "Wetland",
    95: "Mangroves",
    100: "Moss and lichen",
}


def topography(elevation, box, resolution):
    w, s, e, n = box
    dx = 111320 * cos(radians((n + s) / 2)) * (e - w) / (elevation.shape[1] - 1)
    dy = 111195 * (n - s) / (elevation.shape[0] - 1)
    slope = np.degrees(np.arctan(np.hypot(*np.gradient(elevation, dy, dx))))
    axis = (np.arange(resolution) + 0.5) / resolution
    axes = np.meshgrid(axis * (elevation.shape[0] - 1), axis * (elevation.shape[1] - 1), indexing="ij")
    return tuple(map_coordinates(a, axes, order=1) for a in (elevation, slope))


def mapped(rings):
    return sh.build_area(sh.MultiLineString(rings))


def pixels(geom, box, n):
    return rasterize(
        [(geom, 1)], out_shape=(n, n), transform=from_bounds(*box, n, n), dtype="uint8"
    ).astype(bool)


def weather_at(data, when):
    h = int((stamp(when) - stamp(data["start"])).total_seconds() // 3600)
    if h < 0 or h >= len(data["rows"]):
        return [None] * 5
    return data["rows"][h]


def avg(a):
    return round(float(np.mean(a)), 2) if len(a) else None


def analyse(job):
    row, hot = job
    rid = row["id"]
    out = SITE / rid
    info = read(CONTEXT / (rid + ".json"))
    box = info["bbox"]
    raw = np.asarray(Image.open(CONTEXT / (rid + ".png"))).astype(float)
    land = np.asarray(Image.open(out / "landcover.png"))
    elevation, slope = topography(raw[:, :, 0] * 256 + raw[:, :, 1] - 32768, box, len(land))
    steps = []
    for step in read(BASE / row["file"])["steps"]:
        geom = mapped(step["rings"])
        mask = pixels(geom, box, len(land))
        values = land[mask]
        counts = np.bincount(values, minlength=101)
        known = int(counts[1:].sum())
        cover = {name: round(100 * int(counts[k]) / known, 2) for k, name in COVER.items() if counts[k]}
        t, h, v, d, p = weather_at(info["weather"], step["time"])
        diff = duration = None
        if steps:
            diff = round(step["ha"] - steps[-1]["ha"], 4)
            duration = round((stamp(step["time"]) - stamp(steps[-1]["time"])).total_seconds() / 3600, 5)
        steps.append(
            dict(
                time=step["time"],
                ha=step["ha"],
                deltaHa=diff,
                intervalH=duration,
                meanSlopeDeg=avg(slope[mask]),
                meanElevationM=avg(elevation[mask]),
                perimeterKm=round(GEOD.geometry_length(geom.boundary) / 1000, 3),
                windKmh=v,
                windFromDeg=d,
                tempC=t,
                rhPct=h,
                rainMm=p,
                coverPct=cover,
                coverSamples=known,
                totalSamples=int(mask.sum()),
            )
        )
    terrain = dict(
        minM=info["terrain"]["minM"],
        maxM=info["terrain"]["maxM"],
        meanM=avg(elevation),
        meanSlopeDeg=avg(slope),
    )
    summary = dict(
        terrain=terrain,
        steps=steps,
        thermal=hot["thermal"],
        thermalSources=hot["sources"],
        source="Fireline Atlas · "
        + row["source"]
        + " / Terrain Tiles / ESA WorldCover 2021 v200 / ERA5 via Open-Meteo / NASA FIRMS",
    )
    for side, key in [("before", "image"), ("after", "after")]:
        f = out / (side + ".json")
        if f.exists():
            image = read(f)
            date = image["date"]
            ref = str(anchor(row, side))
            if not (date < ref if side == "before" else date > ref):
                raise ValueError(f"{rid} image does not bracket mapped dates")
            summary[key] = image
    if row.get("zoneStart") and abs((stamp(row["zoneStart"]) - stamp(row["start"])).days) > 90:
        summary["dateWarning"] = (
            "Zone timestamp conflicts with dated progression. Image selection uses catalogue and progression dates."
        )
    dump(out / "analysis.json", summary)
    return rid, dict(
        analysis=True,
        land=True,
        imagery="image" in summary,
        after="after" in summary,
        thermal=bool(hot["thermal"]),
    )


def main():
    rows = read(BASE / "index.json")
    hot = read(CACHE / "thermal.json")
    with ProcessPoolExecutor(6) as pool:
        index = dict(pool.map(analyse, [(r, hot[r["id"]]) for r in rows]))
    dump(SITE / "index.json", index)
    print({k: sum(r[k] for r in index.values()) for k in next(iter(index.values()))})


if __name__ == "__main__":
    main()
