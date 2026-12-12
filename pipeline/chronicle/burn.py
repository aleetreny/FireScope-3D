"""Read UMD monthly geographic BurnDate layers as sparse (row-major pixel, ordinal date) pairs."""

import argparse
import calendar
import json
import tarfile
from concurrent.futures import ProcessPoolExecutor
from pathlib import Path
from tempfile import TemporaryDirectory

import numpy as np
import pyogrio
import rasterio
import shapely as sh

from .acquire import OUT, RAW, digest

WINDOWS = {
    int(v[0]): (int(v[1]), int(v[2]), *map(float, v[3:]))
    for v in [s.split() for s in Path(__file__).with_name("windows.txt").read_text().splitlines()]
}
STAGE = RAW / "mcd64"
BURN = OUT / "dates"


def unpack(x, y, feature, day, width, height):
    # Integer orthogonal exterior and interior rings. Every paired vertical
    # crossing on a scanline bounds one filled interval for that feature.
    changes = (x[:-1] == x[1:]) & (y[:-1] != y[1:]) & (feature[:-1] == feature[1:])
    a, b = y[:-1][changes], y[1:][changes]
    times = np.abs(a - b)
    r = np.repeat(np.minimum(a, b) - np.cumsum(times) + times, times) + np.arange(times.sum())
    xx = np.repeat(x[:-1][changes], times)
    f = np.repeat(feature[:-1][changes], times)
    order = np.lexsort((xx, r, f))
    if (
        len(order) % 2
        or not np.array_equal(r[order][::2], r[order][1::2])
        or not np.array_equal(f[order][::2], f[order][1::2])
    ):
        raise ValueError("Unpaired scanline")
    i, j = order[::2], order[1::2]
    lengths = xx[j] - xx[i]
    first = r[i] * width + xx[i]
    if not ((r[i] >= 0) & (r[i] < height) & (xx[i] >= 0) & (xx[j] <= width)).all():
        raise ValueError("Window bounds")
    pixels = np.repeat(first - np.cumsum(lengths) + lengths, lengths) + np.arange(lengths.sum())
    return pixels.astype("<u4"), np.repeat(day[f[i]], lengths).astype("<u2")


def shapes(path, window):
    width, height, left, top, dx = WINDOWS[window]
    with TemporaryDirectory(dir=OUT) as scratch:
        with tarfile.open(path, "r:gz") as tar:
            for item in tar:
                ext = Path(item.name).suffix
                if ext in (".shp", ".dbf", ".prj", ".shx") and item.isfile():
                    (Path(scratch) / ("month" + ext)).write_bytes(tar.extractfile(item).read())
        frame = pyogrio.read_dataframe(Path(scratch) / "month.shp", columns=["BurnDate"])
    if frame.crs.to_epsg() != 4326:
        raise ValueError("Unknown CRS")
    days = frame.BurnDate.to_numpy()
    if not len(days):
        return np.array([], dtype="<u4"), np.array([], dtype="<u2")
    # Ring IDs prevent joining endpoints of separate parts or holes.
    parts, parent = sh.get_parts(frame.geometry.to_numpy(), return_index=True)
    rings, source = sh.get_rings(parts, return_index=True)
    xy, ring = sh.get_coordinates(rings, return_index=True)
    x = (xy[:, 0] - left) / dx
    y = (top - xy[:, 1]) / dx
    if max(np.abs(x - x.round()).max(), np.abs(y - y.round()).max()) > 1e-5:
        raise ValueError("Off-grid source")
    x = x.round().astype("int64")
    y = y.round().astype("int64")
    if ((np.diff(x) != 0) & (np.diff(y) != 0) & (np.diff(ring) == 0)).any():
        raise ValueError("Non-orthogonal source")
    return (
        unpack(x, y, ring, days[parent[source]], width, height)
        if len(rings) == len(parts)
        else with_holes(x, y, ring, source, days[parent], width, height)
    )


def with_holes(x, y, ring, source, day, width, height):
    # Insert a sentinel row for every jump to another ring, so that an
    # accidental vertical alignment across rings creates no new crossing.
    boundaries = np.flatnonzero(np.diff(ring)) + 1
    return unpack(
        np.insert(x, boundaries, -1),
        np.insert(y, boundaries, -1),
        np.insert(source[ring], boundaries, -1),
        day,
        width,
        height,
    )


def raster(path, window):
    width, height, left, top, dx = WINDOWS[window]
    with rasterio.open(path) as src:
        g = src.transform
        assert src.crs.to_epsg() == 4326 and (src.width, src.height) == (width, height)
        assert np.allclose([g.c, g.f, g.a, g.e], [left, top, dx, -dx], rtol=0, atol=1e-9)
        data = src.read(1).ravel()
    pix = np.flatnonzero(data > 0)
    return pix.astype("<u4"), data[pix].astype("<u2")


def sample(meta):
    row = json.loads(meta.read_bytes())
    file = meta.parent / Path(row["remote"]).name
    if digest(file) != row["sha256"]:
        raise ValueError(f"Changed file {file}")
    window = row["window"]
    reader = raster if file.suffix == ".tif" else shapes
    pix, day = reader(file, window)
    year, month = row["year"], row["month"]
    first = sum(calendar.monthrange(year, k)[1] for k in range(1, month)) + 1
    if not ((day >= first) & (day < first + calendar.monthrange(year, month)[1])).all():
        raise ValueError(f"Unexpected day {file}")
    return pix, day


def window_job(job):
    year, w = job
    target = BURN / f"{year}-{w:02}.npz"
    if target.exists():
        return
    files = sorted((STAGE / str(year)).glob(f"*.Win{w:02}.061.burndate.json"))
    if len(files) != 12:
        raise ValueError(f"Incomplete {year} window {w}")
    columns = [sample(f) for f in files]
    pix, day = [np.concatenate(a) for a in zip(*columns)]
    order = np.lexsort((day, pix))
    tmp = target.with_suffix(".tmp.npz")
    np.savez(tmp, pixel=pix[order], day=day[order])
    tmp.replace(target)
    print(year, w, len(pix), flush=True)


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("years", nargs="*", type=int)
    args = parser.parse_args()
    years = args.years or list(range(2025, 2001, -1))
    BURN.mkdir(exist_ok=True, parents=True)
    with ProcessPoolExecutor(4) as pool:
        list(pool.map(window_job, [(year, w) for year in years for w in WINDOWS]))


if __name__ == "__main__":
    main()
