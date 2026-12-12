"""Batched EWDS work for recorded start days, with a fixed 0.25° reanalysis grid."""

import json
from pathlib import Path

ROOT = Path("data/cache/v2")


def prepare():
    from collections import defaultdict

    import pyarrow.parquet as pq

    areas = {
        "europe": [70, -29, 27, 46],
        "california": [43, -125, 32, -116],
        "america": [74, -170, 18, -50],
        "australia": [-9, 112, -45, 155],
    }
    targets = defaultdict(list)
    for r in pq.read_table(
        ROOT / "gis/index.parquet", columns=["source", "id", "year", "start", "lat", "lon"]
    ).to_pylist():
        if r["lon"] is None or r["lat"] is None or not r["start"] or len(r["start"]) < 10:
            continue
        if not 2015 <= r["year"] <= 2026 or r["start"][:10] > "2026-08-31":
            continue
        for region, (north, west, south, east) in areas.items():
            if region in ("europe", "california") and r["source"] not in (
                "gofer",
                "pt",
                "medeu",
                "effis",
                "icnf",
                "cems",
                "emsr837",
                "larouco",
            ):
                continue
            if south <= r["lat"] <= north and west <= r["lon"] <= east:
                y = r["year"]
                pair = y if y == 2026 else min(y - (y - 2015) % 2, 2025)
                targets[region, pair].append((r["id"], r["start"][:10], r["lon"], r["lat"]))
                break
    jobs = []
    for (region, y), rows in sorted(targets.items(), reverse=True):
        months = sorted({r[1][5:7] for r in rows})
        years = sorted({r[1][:4] for r in rows})
        params = {
            "product_type": "reanalysis",
            "variable": ["fire_weather_index"],
            "dataset_type": "consolidated_dataset",
            "system_version": ["4_1"],
            "year": years,
            "month": months,
            "day": [f"{k:02}" for k in range(1, 32)],
            "grid": "0.25/0.25",
            "data_format": "netcdf",
            "area": areas[region],
        }
        jobs.append(
            {
                "id": region,
                "product": "fwi",
                "item": f"fwi-{region}-{y}",
                "params": params,
                "locations": rows,
            }
        )
    jobs.sort(key=lambda j: (-len(j["locations"]), j["item"]))
    (ROOT / "weather-jobs.json").write_text(json.dumps(jobs))
    print([(r["item"], len(r["locations"])) for r in jobs])


def sample(ds, times, locs):
    import numpy as np

    lat, lon = ds["latitude"][:], ds["longitude"][:]
    days = {d.strftime("%Y-%m-%d"): i for i, d in enumerate(times)}
    var = ds["fwinx"]
    if var.shape != (len(times), len(lat), len(lon)):
        raise ValueError("unexpected grid layout")
    results = []
    subset = [r for r in locs if r[1] in days]
    if subset:
        x = np.array([r[2] for r in subset])
        y = np.array([r[3] for r in subset])

        # For dense subsets avoid a locations × longitude matrix.
        def nearest(grid, points, cyclic=False):
            chunks = []
            for start in range(0, len(points), 1000):
                diff = grid[None, :] - points[start : start + 1000, None]
                if cyclic:
                    diff = (diff + 180) % 360 - 180
                chunks.append(np.abs(diff).argmin(axis=1))
            return np.concatenate(chunks)

        i, j = nearest(lat, y), nearest(lon, x, True)
        v = var[:][[days[r[1]] for r in subset], i, j]
        for r, a, b, value in zip(subset, i, j, v):
            if np.ma.is_masked(value) or not np.isfinite(value):
                continue
            xx = float((lon[b] + 180) % 360 - 180)
            yy = float(lat[a])
            if abs((xx - r[2] + 180) % 360 - 180) > 0.126 or abs(yy - r[3]) > 0.126:
                raise ValueError("out of grid")
            results.append([r[0], r[1], xx, yy, round(float(value), 4)])
    return results


if __name__ == "__main__":
    prepare()
