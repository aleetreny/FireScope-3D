"""Additional observations in the actual EMS regional footprint and two Spanish products."""

import argparse
import csv
import io
import zipfile
from pathlib import Path

import numpy as np
import orjson as js
import pyarrow.parquet as pq
import rasterio
import shapely as sh
from PIL import Image
from rasterio.features import geometry_mask
from rasterio.transform import from_bounds

from pipeline.lab.imagery import CONFIG, worldcover

from .fetch import ROOT


def ourense(root, g, start, end):
    folder = root / "data/raw/chronicle/firms"
    observations = []
    sh.prepare(g)
    for product in ("modis", "viirs-snpp", "viirs-jpss1"):
        with zipfile.ZipFile(folder / f"{product}_2025_all_countries.zip") as archive:
            key = f"{product}/2025/{product}_2025_Spain.csv"
            for r in csv.DictReader(io.TextIOWrapper(archive.open(key), encoding="utf-8-sig")):
                h = r["acq_time"].zfill(4)
                t = f"{r['acq_date']}T{h[:2]}:{h[2:]}:00Z"
                if start <= t <= end and sh.contains_xy(g, float(r["longitude"]), float(r["latitude"])):
                    observations.append([t, product, float(r["frp"]) if r["frp"] else None])
    return sorted(observations)


def run(root):
    for key, layer in [("ourense", "atlas"), ("effis-281119", "effis")]:
        folder = ROOT / "context" / key
        folder.mkdir(exist_ok=True)
        r = pq.read_table(ROOT / f"gis/{layer}.parquet", filters=[("id", "=", key)]).to_pylist()[0]
        g = sh.from_wkb(r["geometry"])
        if key == "ourense":
            data = ourense(root, g, r["start"], r["end"])
            (folder / "firms.json").write_bytes(js.dumps(data))
        with rasterio.Env(**CONFIG):
            worldcover(g.bounds, folder)
        cov = np.array(Image.open(folder / "landcover.png"))
        inside = geometry_mask(
            [sh.geometry.mapping(g)],
            out_shape=cov.shape,
            transform=from_bounds(*g.bounds, 768, 768),
            invert=True,
        )
        ids, n = np.unique(cov[inside & (cov > 0)], return_counts=True)
        counts = {str(i): int(v) for i, v in zip(ids, n)}
        (folder / "cover.json").write_bytes(js.dumps(counts))
        print(key, counts, flush=True)


if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    parser.add_argument("root", type=Path)
    run(parser.parse_args().root)
