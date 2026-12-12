"""Recover the whole positive MCD64A1 tape before taking any patches."""

import csv
import hashlib
import json
import os
from collections import defaultdict
from concurrent.futures import ProcessPoolExecutor
from datetime import date
from io import TextIOWrapper
from pathlib import Path
from zipfile import ZipFile

import numpy as np
import pyarrow.parquet as pq

from pipeline.chronicle.codec import POINT, date_grid

OUT = Path("data/cache/v2/lab")
R = 5
W = 2 * R + 1
STRIDE = 86400


def sha(path):
    return hashlib.sha256(path.read_bytes()).hexdigest()


def split(year):
    if not 2002 <= year <= 2025:
        raise ValueError(year)
    return "train" if year <= 2015 else "calibration" if year <= 2018 else "test"


def packed(day, key):
    return (np.asarray(day, dtype=np.int64) << 32) | key


def dated(root, year):
    path = root / f"chronicle/native/days/{year}.bin"
    rows = np.fromfile(root / f"global-atlas/points/{year}.bin", POINT)
    meta = json.loads((root / f"chronicle/native/{year}.json").read_bytes())
    if sha(path) != meta["days"]["sha256"] or len(np.unique(rows["id"])) != len(rows):
        raise ValueError("Wrong edition or duplicate incident")
    counts, codes = date_grid(path.read_bytes(), len(rows))
    grid = root / "chronicle/grid"
    keys = np.fromfile(grid / f"{year}.keys", "<u4")
    if len(keys) != len(codes) or not np.array_equal(
        counts, np.fromfile(grid / f"{year}.counts", "<u4")
    ):
        raise ValueError("Misaligned grid")
    days = np.repeat(rows["start"], counts) + codes
    # The incident ID and first date are retrospective sampling metadata only.
    # Restore conflicts separately, including when the first day had a conflict.
    return rows, counts, keys, codes, days


def patch(tape, seeds):
    """Extract one day, without seeing the event mask or the next day's data."""
    offsets = np.arange(R, -R - 1, -1) * STRIDE - R
    lo = seeds[:, None] + offsets
    left = np.searchsorted(tape, lo)
    counts = np.searchsorted(tape, lo + W) - left
    left, counts = left.ravel(), counts.ravel()
    rows = np.repeat(np.arange(len(left)), counts)
    ix = left[rows] + np.arange(len(rows)) - (counts.cumsum() - counts)[rows]
    out = np.zeros((len(seeds) * W, W), bool)
    out[rows, tape[ix] - lo.ravel()[rows]] = True
    return out.reshape(-1, W, W)


def independent(seeds):
    """Conservatively discard any window with an earlier overlapping candidate."""
    if len(seeds) > 1 and (np.diff(seeds) <= 0).any():
        raise ValueError("Expect unique chronological anchors")
    keep = np.ones(len(seeds), bool)
    for lag in range(3):
        for row in range(-2 * R, 2 * R + 1):
            center = seeds - (lag << 32) + row * STRIDE
            first = seeds.searchsorted(center - 2 * R)
            end = seeds.searchsorted(np.minimum(center + W, seeds))
            keep &= first >= end
    return keep


def annual(args):
    data, year, alternatives = args
    root = data / "cache"
    native = root / "chronicle/native"
    base = date(year, 1, 1)
    span = (date(year + 1, 1, 1) - base).days
    parts = [np.array(alternatives, dtype=np.int64)]
    if year > 2002:
        _, _, keys, codes, days = dated(root, year - 1)
        prior = (base - date(year - 1, 1, 1)).days
        use = (days >= prior) & (codes < 254)
        parts.append(packed(days[use] - prior, keys[use]))
    rows, counts, keys, codes, days = dated(root, year)
    use = (days < span) & (codes < 254)
    parts.append(packed(days[use], keys[use]))
    outside = pq.read_table(
        native / f"outside/outside-{year}.parquet", columns=["burn_date", "grid_key"]
    )
    parts.append(
        packed(
            (outside["burn_date"].to_numpy() - np.datetime64(base)).astype(int),
            outside["grid_key"].to_numpy(),
        )
    )
    tape = np.unique(np.concatenate(parts))
    expected = json.loads((data / "processed/modis-audit/index.json").read_bytes())[
        "years"
    ][str(year)]
    if len(tape) != expected["burned"] or (tape[-1] >> 32) >= span:
        raise ValueError(f"Native census mismatch {year}")
    # Crosswalk the tape at day zero only. Include ambiguous cells if there is
    # a real day-zero observation. No conditions on later dates or event size.
    start = rows["start"]
    candidates = (codes == 0) | (codes == 254)
    key = packed(np.repeat(start, counts)[candidates], keys[candidates])
    idx = np.repeat(np.arange(len(rows)), counts)[candidates]
    present = tape[np.minimum(tape.searchsorted(key), len(tape) - 1)] == key
    first = np.full(len(rows), np.iinfo(np.int64).max)
    np.minimum.at(first, idx[present], key[present])
    possible = (first < np.iinfo(np.int64).max) & (start < span - 2)
    ix = np.flatnonzero(possible)
    seeds, order = np.unique(first[ix], return_index=True)
    ix = ix[order]
    initial = patch(tape, seeds)
    # Local SW-most core pixel, defined entirely on the first day's tape.
    near = initial[:, R - 2 : R + 3, R - 2 : R + 3][:, ::-1].reshape(-1, 25)
    core = (~near[:, :12].any(1)) & (near.sum(1) >= 4)
    sel = np.flatnonzero(core)[independent(seeds[core])]
    ix, seeds = ix[sel], seeds[sel]
    frames = np.stack(
        [initial[sel], patch(tape, seeds + (1 << 32)), patch(tape, seeds + (2 << 32))],
        1,
    )
    if not frames[:, 0, R, R].all():
        raise ValueError("Missing origin")
    dest = OUT / f"{year}.npz"
    np.savez_compressed(
        dest,
        bits=np.packbits(frames.reshape(len(ix), -1), axis=1),
        ids=rows["id"][ix],
        start=start[ix],
        keys=seeds.astype("<u4"),
    )
    record = {
        "year": year,
        "split": split(year),
        "records": len(rows),
        "positives": len(tape),
        "uniqueOrigins": len(initial),
        "core": int(core.sum()),
        "episodes": len(ix),
        "sha256": sha(dest),
    }
    print(record, flush=True)
    return record


def transfer(data):
    """Fixed GOFER snapshots, with the same native sinusoidal pixel size."""
    import pyogrio
    import shapely
    from pyproj import Transformer

    path = data / "raw/lab/GOFER.zip"
    if sha(path) != "d44dd9b1eaeb2cba3fedf31ef7a2e32aba7784ef375d1de247a74ba607350742":
        raise ValueError("Wrong GOFER edition")
    table = pyogrio.read_dataframe(
        f"/vsizip/{path.resolve()}/GOFER/GOFER_Combined/GOFERC_fireProg.shp",
        columns=["fname", "fyear", "tUTC", "timestep"],
        where="timestep IN (24,48,72)",
    )
    transform = Transformer.from_crs(
        "EPSG:4326", "+proj=sinu +R=6371007.181", always_xy=True
    )
    delta = np.arange(-R, R + 1) * 463.31271653
    frames, ids = [], []
    for (name, year), group in table.groupby(["fname", "fyear"]):
        group = group.sort_values("timestep")
        if list(group.timestep) != [24, 48, 72]:
            continue
        times = np.array(group.tUTC, dtype="datetime64[h]")
        if not (np.diff(times) == np.timedelta64(24, "h")).all() or int(year) < 2019:
            raise ValueError(name)
        polygons = shapely.transform(
            group.geometry.to_numpy(), transform.transform, interleaved=False
        )
        anchor = polygons[0].representative_point()
        masks = [
            shapely.contains_xy(p, anchor.x + delta[None, :], anchor.y - delta[:, None])
            for p in polygons
        ]
        frames.append(masks)
        ids.append(name)
    dest = OUT / "gofer.npz"
    np.savez_compressed(
        dest, bits=np.packbits(np.array(frames).reshape(len(ids), -1), axis=1), ids=ids
    )
    return {"source": sha(path), "episodes": len(ids), "sha256": sha(dest)}


def main():
    data = Path(os.environ["ATLAS_DATA"])
    OUT.mkdir(parents=True, exist_ok=True)
    alt = defaultdict(list)
    with (
        ZipFile(data / "cache/chronicle/native/date-review.zip") as z,
        z.open("date-review.csv") as f,
    ):
        for r in csv.DictReader(TextIOWrapper(f)):
            if r["v2"] == "conflict":
                d = date.fromisoformat(r["candidate_date"])
                alt[d.year].append(
                    ((d - date(d.year, 1, 1)).days << 32) | int(r["grid_key"])
                )
    with ProcessPoolExecutor(4) as pool:
        records = list(pool.map(annual, [(data, y, alt[y]) for y in range(2002, 2026)]))
    ids = np.concatenate([np.load(OUT / f"{r['year']}.npz")["ids"] for r in records])
    if len(np.unique(ids)) != len(ids):
        raise ValueError("Incident reuse")
    manifest = {"years": records, "gofer": transfer(data)}
    (OUT / "inputs.json").write_text(json.dumps(manifest, indent=2))


if __name__ == "__main__":
    main()
