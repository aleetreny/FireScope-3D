"""Turn individual emergency products into time-separated equal-area evidence."""

import json
from concurrent.futures import ProcessPoolExecutor
from math import ceil

import numpy as np
import pyogrio
import shapely as sh
from affine import Affine
from pyproj import CRS
from rasterio.features import rasterize

from .common import CACHE, RAW, digest, dump, read
from .inventory import delayed

CELL = 120
GRID = CACHE / "evidence"


def geometry(folder, key):
    pyogrio.set_gdal_config_options({"OGR_GEOJSON_MAX_OBJ_SIZE": 1024})
    data = pyogrio.read_dataframe(folder / (key + ".json"))
    if data.crs is None or data.crs.to_epsg() != 4326:
        raise ValueError("unknown input coordinates")
    if key == "observedEventA":
        if len(data) and ("notation" not in data or not data.notation.eq("Burnt area").all()):
            raise ValueError("unexpected event class")
    return data.geometry.dropna()


def definition(rid):
    source = geometry(RAW / "vectors" / rid, "areaOfInterestA")
    w, s, e, n = source.total_bounds
    centre = ((s + n) / 2, (w + e) / 2)
    crs = CRS.from_proj4(
        f"+proj=laea +lat_0={centre[0]} +lon_0={centre[1]} +datum=WGS84 +units=m +no_defs"
    )
    left, bottom, right, top = source.to_crs(crs).total_bounds
    rows, cols = ceil((top - bottom) / CELL), ceil((right - left) / CELL)
    if not 0 < rows * cols <= 20_000_000:
        raise ValueError("invalid AOI extent")
    return dict(crs=crs.to_string(), left=float(left), top=float(top), cell=CELL, rows=rows, cols=cols)


def burn(values, layout):
    transform = Affine(layout["cell"], 0, layout["left"], 0, -layout["cell"], layout["top"])
    shape = layout["rows"], layout["cols"]
    if not len(values):
        return np.zeros(shape, dtype=bool)
    polys = sh.get_parts(values.to_crs(layout["crs"]).to_numpy())
    invalid = ~sh.is_valid(polys)
    polys[invalid] = sh.make_valid(polys[invalid], method="structure", keep_collapsed=False)
    return rasterize(polys, out_shape=shape, transform=transform, dtype="uint8").astype(bool)


def masks(rid, layout):
    folder = RAW / "vectors" / rid
    manifest = read(folder / "manifest.json")
    files = manifest["files"]
    for k, f in files.items():
        if digest(folder / (k + ".json")) != f["sha256"]:
            raise ValueError("changed input " + rid)
    seen = burn(geometry(folder, "areaOfInterestA"), layout) & burn(
        geometry(folder, "imageFootprintA"), layout
    )
    if "notAnalysedA" in files:
        seen &= ~burn(geometry(folder, "notAnalysedA"), layout)
    scar = burn(geometry(folder, "observedEventA"), layout)
    return seen, scar & seen, manifest


def save(task):
    rid, base = task
    path = GRID / (base + "__" + rid + ".npz")
    if path.exists():
        return
    layout = definition(base)
    seen, scar, manifest = masks(rid, layout)
    part = path.with_suffix(".part.npz")
    np.savez_compressed(
        part, observed=seen, burn=scar, layout=json.dumps(layout), metadata=json.dumps(manifest)
    )
    part.replace(path)
    print(rid, base, flush=True)


def main():
    import argparse

    parser = argparse.ArgumentParser()
    parser.add_argument("phase", choices=["issued", "verification", "catalogue"])
    phase = parser.parse_args().phase
    inv = read(CACHE / "inventory.json")
    records = {r["id"]: r for r in inv["records"]}
    work = set()
    for pair in inv["pairs"]:
        if pair["horizon"] not in (12, 24):
            continue
        origin = pair["origin"]
        if phase == "issued":
            work.add((origin, origin))
            prior = delayed(records[origin], records.values())
            if prior:
                work.add((prior["id"], prior["id"]))
        if phase == "verification" or (
            phase == "issued" and records[origin]["activation"][:4] < "2026"
        ):
            work.add((pair["target"], origin))
    if phase == "catalogue":
        work = {(r["id"], r["id"]) for r in records.values() if not r["excluded"]}
    GRID.mkdir(parents=True, exist_ok=True)
    dump(GRID / "inventory.json", inv)
    with ProcessPoolExecutor(3) as pool:
        list(pool.map(save, sorted(work)))


if __name__ == "__main__":
    main()
