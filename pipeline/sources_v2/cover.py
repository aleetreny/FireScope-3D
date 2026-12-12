"""Read a common native WorldCover 2021 window inside research and EMS footprints."""

import hashlib
import json
import math
from collections import defaultdict
from pathlib import Path

import modal

ROOT = Path("data/cache/v2")
BASE = "https://esa-worldcover.s3.eu-central-1.amazonaws.com/v200/2021/map/ESA_WorldCover_10m_2021_v200_"
app = modal.App("fireline-dossier-v2")
image = (
    modal.Image.debian_slim(python_version="3.12")
    .apt_install("libexpat1")
    .pip_install("numpy", "shapely", "rasterio")
)


def tile(x, y):
    left = math.floor(x / 3) * 3
    bottom = math.floor(y / 3) * 3
    return f"{'N' if bottom >= 0 else 'S'}{abs(bottom):02}{'E' if left >= 0 else 'W'}{abs(left):03}"


@app.function(image=image, cpu=1, memory=2048, max_containers=2, region="eu-west", timeout=600)
def sample(item):
    import numpy as np
    import rasterio
    import shapely as sh
    from rasterio.features import geometry_mask
    from rasterio.windows import Window

    name, targets = item
    url = BASE + name + "_Map.tif"
    from urllib.error import HTTPError
    from urllib.request import Request, urlopen

    try:
        with urlopen(Request(url, method="HEAD"), timeout=30):
            pass
    except HTTPError as exc:
        if exc.code != 404:
            raise
        return {key: {"url": url, "status": 404} for key in targets}
    out = {}
    with (
        rasterio.Env(GDAL_DISABLE_READDIR_ON_OPEN="EMPTY_DIR", GDAL_HTTP_MAX_RETRY=2, GDAL_HTTP_TIMEOUT=30),
        rasterio.open(url) as ds,
    ):
        if ds.crs.to_epsg() != 4326 or not ds.width == ds.height == 36000:
            raise ValueError("unexpected WorldCover grid")
        for k, (x, y, wkb) in targets.items():
            i, j = ds.index(x, y)
            win = Window(j - 128, i - 128, 256, 256).intersection(Window(0, 0, ds.width, ds.height))
            transform = ds.window_transform(win)
            a = ds.read(1, window=win)
            mask = geometry_mask(
                [sh.geometry.mapping(sh.from_wkb(wkb))], transform=transform, out_shape=a.shape, invert=True
            )
            codes, counts = np.unique(a[mask & (a > 0)], return_counts=True)
            out[k] = {
                "url": url,
                "window": [int(v) for v in (win.col_off, win.row_off, win.width, win.height)],
                "affine": tuple(transform),
                "sha256Window": hashlib.sha256(a.tobytes()).hexdigest(),
                "centres": int(mask.sum()),
                "classes": dict(zip(map(int, codes), map(int, counts))),
            }
    return out


def run():
    import pyarrow.parquet as pq
    import shapely as sh

    folder = ROOT / "context/cover"
    folder.mkdir(exist_ok=True, parents=True)
    ids = [p.stem for p in (ROOT / "context/stac").glob("*.json")]
    groups = defaultdict(dict)
    for layer in ("atlas", "cems", "effis"):
        for r in pq.read_table(
            ROOT / f"gis/{layer}.parquet",
            columns=["id", "geometry"],
            filters=None if layer == "cems" else [("id", "in", ids)],
        ).to_pylist():
            if (folder / (r["id"] + ".json")).exists() or not r["geometry"]:
                continue
            g = sh.from_wkb(r["geometry"])
            pt = max(sh.get_parts(g), key=lambda p: p.area).representative_point()
            groups[tile(pt.x, pt.y)][r["id"]] = (pt.x, pt.y, r["geometry"])
    if not groups:
        return
    with modal.enable_output(), app.run():
        for result in sample.map(list(groups.items()), order_outputs=False):
            for k, d in result.items():
                (folder / (k + ".json")).write_text(json.dumps(d, allow_nan=False))
            print(len(result), flush=True)


if __name__ == "__main__":
    run()
