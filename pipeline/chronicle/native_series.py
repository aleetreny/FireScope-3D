"""Match original monthly satellite dates directly in the GlobFire lattice."""

import argparse
import calendar
import gzip
import json
from concurrent.futures import ProcessPoolExecutor
from datetime import date
from hashlib import sha256

import numpy as np

from .acquire import digest
from .grid import GRID, YEARS, registry
from .native import RESULT, fields, path, tile
from .timeline import AMBIGUOUS, MISSING, SERIES, statistics, varints


def assign(days, uncertainty, quality, ix, relative, unc, qa):
    if not ((relative >= 0) & (relative < AMBIGUOUS)).all() or not ((qa & 3) == 3).all():
        raise ValueError("Invalid date or QA")
    prior = days[ix]
    conflict = (prior != MISSING) & (prior != relative)
    days[ix] = np.where(conflict, AMBIGUOUS, relative)
    uncertainty[ix] = np.where(conflict, MISSING, unc)
    quality[ix] = np.where(conflict, MISSING, qa)


def raster(y, m, t):
    file = path(y, m, t)
    meta = json.loads(file.with_suffix(".json").read_bytes())
    data = file.read_bytes()
    if len(data) != meta["bytes"] or sha256(data).hexdigest() != meta["sha256"]:
        raise ValueError(f"Failed checksum {file}")
    prefix = f"MCD64A1.A{date(y, m, 1):%Y%j}.{t}.061."
    if not meta["remote"].split("/")[-1].startswith(prefix):
        raise ValueError(f"Unexpected source {file}")
    return fields(data)


def subset(year):
    rows = registry(year)
    counts = np.fromfile(GRID / f"{year}.counts", "<u4")
    keys = np.fromfile(GRID / f"{year}.keys", "<u4")
    if len(counts) != len(rows) or counts.sum() != len(keys):
        raise ValueError("Missing event cells")
    tiles, pixels = tile(keys)
    order = np.argsort(tiles, kind="stable")
    boundaries = np.searchsorted(tiles[order], np.arange(649))
    first = np.repeat(rows["start"], counts)
    last = np.repeat(rows["end"], counts)
    days, uncertainty, quality = np.full((3, len(keys)), MISSING, dtype="u1")
    needed = 0
    for tid in np.flatnonzero(np.diff(boundaries)):
        indices = order[boundaries[tid] : boundaries[tid + 1]]
        left = first[indices]
        right = last[indices]
        t = f"h{tid % 36:02d}v{tid // 36:02d}"
        for slot in range(24):
            y, m = year + slot // 12, slot % 12 + 1
            start = (date(y, m, 1) - date(year, 1, 1)).days
            if start > right.max():
                break
            width = calendar.monthrange(y, m)[1]
            use = (left < start + width) & (right >= start)
            if not use.any():
                continue
            needed += 1
            ix = indices[use]
            target = pixels[ix]
            d, u, q = (v[target] for v in raster(y, m, t))
            doy = date(y, m, 1).timetuple().tm_yday
            if ((d > 0) & ((d < doy) | (d >= doy + width))).any():
                raise ValueError(f"Burn day outside product month {y} {m} {t}")
            obs = d + (start - doy)
            ok = (d > 0) & (obs >= first[ix]) & (obs <= last[ix])
            ix = ix[ok]
            assign(days, uncertainty, quality, ix, obs[ok] - first[ix], u[ok], q[ok])
    if needed != len(json.loads((RESULT / f"{year}-demand.json").read_bytes())):
        raise ValueError("Incomplete demand")
    return rows, counts, days, uncertainty, quality


def store(year):
    rows, counts, dates, u, q = subset(year)
    valid = dates < AMBIGUOUS
    if not np.array_equal(valid, u != MISSING) or not np.array_equal(valid, q != MISSING):
        raise ValueError("Inconsistent uncertainty or quality masks")
    old = np.load(SERIES / f"{year}.npy")
    if old.shape != dates.shape:
        raise ValueError("Incompatible edition")
    result = dict(
        year=year,
        **statistics(rows, counts, dates),
        previousAgrees=int(((old == dates) & valid).sum()),
        recovered=int(((old == MISSING) & valid).sum()),
        resolvedConflict=int(((old == AMBIGUOUS) & valid).sum()),
        previousChanged=int(((old < AMBIGUOUS) & valid & (old != dates)).sum()),
        previousLost=int(((old < AMBIGUOUS) & ~valid).sum()),
        relabeled=int((valid & (q & 8 != 0)).sum()),
        shortened=int((valid & (q & 4 != 0)).sum()),
        uncertaintyCounts=np.bincount(u[valid]).tolist(),
    )
    prefix = len(rows).to_bytes(4, "little") + varints(counts)
    for folder, data in [
        ("days", b"FLC1" + prefix + dates.tobytes()),
        ("flags", b"FLQ1" + prefix + u.tobytes() + q.tobytes()),
    ]:
        file = RESULT / folder / f"{year}.bin"
        file.parent.mkdir(exist_ok=True, parents=True)
        file.write_bytes(gzip.compress(data, compresslevel=6, mtime=0))
        if gzip.decompress(file.read_bytes()) != data:
            raise IOError(file)
        result[folder] = dict(bytes=file.stat().st_size, sha256=digest(file))
    (RESULT / f"{year}.json").write_text(json.dumps(result, separators=(",", ":")))
    print(
        year,
        result["cells"],
        result["missingCells"],
        result["ambiguousCells"],
        result["previousChanged"],
        result["previousLost"],
        flush=True,
    )


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("years", nargs="*", type=int)
    parser.add_argument("--workers", type=int, default=3)
    args = parser.parse_args()
    with ProcessPoolExecutor(max_workers=args.workers) as pool:
        list(pool.map(store, args.years or list(YEARS)))


if __name__ == "__main__":
    main()
