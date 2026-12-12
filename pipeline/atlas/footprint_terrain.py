"""Independent summaries on EFFIS polygons fully covered by the edition's Terrarium tiles."""

import json
import math
from functools import lru_cache
from hashlib import sha256
from io import BytesIO
from pathlib import Path

import numpy as np
import pyarrow.parquet as pq
import shapely as sh
from PIL import Image
from pyproj import Transformer
from rasterio.features import geometry_mask
from rasterio.transform import from_origin

HERE = Path(__file__).resolve().parents[2] / "data"
DEM = HERE / "cache/v2/relief"
REGISTRY = HERE / "cache/effis-export/effis-perimeters.parquet"
OUTPUT = HERE / "processed/case-evidence/terrain.json"
HALF = math.pi * 6378137
PROJECT = Transformer.from_crs(4326, 3857, always_xy=True)


def summarize(shape, z, read):
    size = 2 * HALF / (1 << z)
    pitch = size / 256
    w, s, e, n = shape.bounds
    x0, x1 = (math.floor((HALF + lon) / size) for lon in (w, e))
    y0, y1 = (math.floor((HALF - lat) / size) for lat in (n, s))
    if (x1 - x0 + 1) * (y1 - y0 + 1) > 128:
        return None
    try:
        mosaic = np.block(
            [[read(z, x, y) for x in range(x0, x1 + 1)] for y in range(y0, y1 + 1)]
        )
    except KeyError:
        return None
    # Compute pixel membership on the source grid, then summarize elevations in metres.
    grid = from_origin(x0 * size - HALF, HALF - y0 * size, pitch, pitch)
    inside = geometry_mask([shape], mosaic.shape, grid, invert=True, all_touched=False)
    values = mosaic[inside]
    if values.size < 16:
        return None
    if not np.isfinite(values).all() or values.min() < -500 or values.max() > 9000:
        raise ValueError("Invalid DEM range")
    # Web Mercator pixel area is proportional to cos(latitude)^2 on the ground.
    y = grid.f + (np.flatnonzero(inside.any(axis=1)) + 0.5) * grid.e
    spacing = pitch / np.cosh(y / 6378137)
    weights = np.repeat(spacing**2, inside.sum(axis=1)[inside.any(axis=1)])
    return {
        "minM": round(float(values.min()), 1),
        "meanM": round(float(np.average(values, weights=weights)), 1),
        "maxM": round(float(values.max()), 1),
        "centres": int(values.size),
        "pitchM": round(float(np.median(spacing)), 1),
        "zoom": z,
    }


def build():
    index = json.loads((DEM / "index.json").read_bytes())["tiles"]
    results = {}
    with (DEM / "tiles.bin").open("rb") as tiles:

        @lru_cache(maxsize=256)
        def read(z, x, y):
            offset, size, digest = index[f"{z}/{x}/{y}"]
            tiles.seek(offset)
            b = tiles.read(size)
            if sha256(b).hexdigest() != digest:
                raise ValueError("Changed elevation tile")
            with Image.open(BytesIO(b)) as img:
                rgb = np.asarray(img.convert("RGBA"), dtype=float)
            if rgb.shape != (256, 256, 4) or np.any(rgb[:, :, 3] != 255):
                raise ValueError("Incomplete DEM")
            return rgb[:, :, 0] * 256 + rgb[:, :, 1] + rgb[:, :, 2] / 256 - 32768

        eligible = {
            tuple(map(int, k.split("/")[1:])) for k in index if k.startswith("12/")
        }
        for batch in pq.ParquetFile(REGISTRY).iter_batches(
            batch_size=4096, columns=["effis_id", "bbox", "geometry"]
        ):
            for row in batch.to_pylist():
                box = row["bbox"]
                west, north = PROJECT.transform(box["xmin"], box["ymax"])
                size = 2 * HALF / 4096
                if (
                    int((west + HALF) / size),
                    int((HALF - north) / size),
                ) not in eligible:
                    continue
                shape = sh.transform(
                    sh.from_wkb(row["geometry"]), PROJECT.transform, interleaved=False
                )
                if not shape.is_valid or shape.is_empty:
                    continue
                for level in (14, 13, 12):
                    result = summarize(shape, level, read)
                    if result:
                        results["effis-" + row["effis_id"]] = result
                        break
    if "effis-281119" not in results:
        raise ValueError("Reference footprint has no verified measurements")
    print(len(results), results["effis-281119"])
    OUTPUT.write_text(
        json.dumps(results, separators=(",", ":"), sort_keys=True, allow_nan=False)
        + "\n"
    )


if __name__ == "__main__":
    build()
