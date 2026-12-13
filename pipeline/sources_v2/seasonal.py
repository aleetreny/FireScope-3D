"""Public daily CPC cell histories for the frozen Atlas. See docs/PRODUCTO.md."""

import argparse
import calendar
import gzip
import json
import struct
import subprocess
from concurrent.futures import ThreadPoolExecutor
from datetime import date
from hashlib import sha256
from pathlib import Path

import numpy as np

BASE = Path("data/cache/clima-ficha")
GIS = Path("data/cache/v2/gis")
START, CUTOFF = date(1990, 1, 1), date(2026, 11, 30)
DAYS = (CUTOFF - START).days + 1
ROWS, COLS, DEPTH = 360, 720, 18
SCALE = {"tmax": 100, "precip": 50}
MISSING = {"tmax": -32768, "precip": 65535}
ROOT = "https://downloads.psl.noaa.gov/Datasets/cpc_global_"
YEARS = range(START.year, CUTOFF.year + 1)
VARS = [(k, y) for y in YEARS for k in SCALE]


def source(name, year):
    group = "precip" if name == "precip" else "temp"
    return f"{ROOT}{group}/{name}.{year}.nc"


def download(item):
    name, year = item
    url = source(name, year)
    dest = BASE / "noaa" / url.split("/")[-1]
    if dest.exists():
        return
    dest.parent.mkdir(parents=True, exist_ok=True)
    tmp = dest.with_suffix(".part")
    subprocess.run(
        ["curl", "-fsSL", "--retry", "3", "--max-time", "350", "-o", tmp, url],
        check=True,
    )
    tmp.replace(dest)


def cell_id(lon, lat):
    """North-to-south native CPC rows. On ties choose east, then south."""
    return (
        np.minimum(ROWS - 1, np.floor(180 - lat * 2)) * COLS + np.floor(lon * 2) % COLS
    ).astype("i4")


def inventory():
    import pyarrow.parquet as pq

    counts = np.zeros(ROWS * COLS, "i8")
    for path in [
        GIS / "index.parquet",
        *(GIS / f"globfire-{y}.parquet" for y in range(2002, 2026)),
    ]:
        table = pq.read_table(path, columns=["lon", "lat"])
        x, y = (table[k].to_numpy() for k in ("lon", "lat"))
        ok = (abs(x) <= 180) & (abs(y) <= 90)
        counts += np.bincount(cell_id(x[ok], y[ok]), minlength=counts.size)
    cells = np.flatnonzero(counts).astype("<i4")
    print(f"{counts.sum()} geolocated records across {len(cells)} cells", flush=True)
    return cells


def quantize(name, values):
    """Quantize *after* applying NetCDF fill and validity masks. Never clip."""
    good = np.ma.filled(values.astype("f8"), np.nan)
    x = np.rint(good * SCALE[name])
    missing = MISSING[name]
    if name == "tmax":
        invalid = (x <= missing) | (x > 32767)
    else:
        invalid = (x < 0) | (x >= missing)
    if np.any(invalid):
        raise ValueError(f"Out of range {name}")
    return np.where(np.isfinite(x), x, missing).astype(
        "<i2" if name == "tmax" else "<u2"
    )


def extract(name, year, cells):
    from netCDF4 import Dataset, num2date

    path = BASE / "noaa" / f"{name}.{year}.nc"
    out = BASE / "samples" / f"{name}.{year}"
    out.parent.mkdir(exist_ok=True)
    meta = {
        "url": source(name, year),
        "sha256": sha256(path.read_bytes()).hexdigest(),
        "cells": sha256(cells.tobytes()).hexdigest(),
        "scale": SCALE[name],
    }
    marker = out.with_name(out.name + ".json")
    if marker.exists() and out.exists():
        found = json.loads(marker.read_text())
        if (
            all(found.get(k) == v for k, v in meta.items())
            and found["samples"] == sha256(out.read_bytes()).hexdigest()
        ):
            return found
    n = min(365 + int(calendar.isleap(year)), (CUTOFF - date(year, 1, 1)).days + 1)
    values = np.full(
        (n, len(cells)), MISSING[name], dtype="<i2" if name == "tmax" else "<u2"
    )
    with Dataset(path) as ds:
        v, t = ds[name], ds["time"]
        if v.dimensions != ("time", "lat", "lon") or v.units != (
            "degC" if name == "tmax" else "mm"
        ):
            raise ValueError(f"Unexpected field {v}")
        np.testing.assert_array_equal(ds["lon"][:], np.arange(COLS) / 2 + 0.25)
        np.testing.assert_array_equal(ds["lat"][:], 89.75 - np.arange(ROWS) / 2)
        dates = num2date(t[:], t.units, only_use_cftime_datetimes=False)
        slots = np.array([(d.date() - date(year, 1, 1)).days for d in dates])
        if any(d.year != year or d.hour != 0 for d in dates) or np.any(
            np.diff(slots) <= 0
        ):
            raise ValueError(f"Unexpected dates in {path}")
        for start in range(0, len(dates), 24):
            batch = slots[start : start + 24]
            sample = v[start : start + len(batch)].reshape(len(batch), -1)[:, cells]
            valid = batch < n
            values[batch[valid]] = quantize(name, sample[valid])
    values.T.tofile(out)
    meta.update(
        samples=sha256(out.read_bytes()).hexdigest(),
        days=n,
        missingDays=sorted(set(range(n)) - set(slots)),
        missingSamples=int((values == MISSING[name]).sum()),
    )
    marker.write_text(json.dumps(meta, sort_keys=True))
    print(out.name, meta["missingDays"], meta["missingSamples"], flush=True)
    return meta


def history(cells, metadata):
    arrays = {k: [] for k in SCALE}
    for (name, y), m in zip(VARS, metadata, strict=True):
        a = np.memmap(
            BASE / "samples" / f"{name}.{y}",
            dtype="<u2",
            mode="r",
            shape=(len(cells), m["days"]),
        )
        arrays[name].append(a)
    for start in range(0, len(cells), 512):
        batches = [
            np.concatenate([a[start : start + 512] for a in arrays[k]], axis=1)
            for k in SCALE
        ]
        for cell, temp, rain in zip(cells[start : start + 512], *batches, strict=True):
            # Byte planes retain every integer while making the long dry spells easy to compress.
            data = struct.pack("<4sII", b"CPC1", cell, DAYS)
            for field in (temp, rain):
                data += field.view("u1").reshape(DAYS, 2).T.tobytes()
            yield int(cell), data


def merkle(leaves, depth=DEPTH):
    nodes = [leaves.get(i, bytes(32)) for i in range(2**depth)]
    proof = {k: bytearray() for k in leaves}
    for level in range(depth):
        for k, path in proof.items():
            path.extend(nodes[(k >> level) ^ 1])
        nodes = [
            sha256(nodes[i] + nodes[i + 1]).digest() for i in range(0, len(nodes), 2)
        ]
    return nodes[0].hex(), proof


def build(cells, metadata):
    from distribution.edition import pack

    tree = BASE / "public"
    folder = tree / "atlas/seasonal"
    folder.mkdir(parents=True, exist_ok=True)
    hashes = {k: sha256(row).digest() for k, row in history(cells, metadata)}
    root, proof = merkle(hashes)
    print("Root", root, flush=True)

    def write(pair):
        k, data = pair
        if sha256(data).digest() != hashes[k]:
            raise ValueError("Inconsistent history")
        block = gzip.compress(data + proof[k], compresslevel=4, mtime=0)
        (folder / f"{k}.bin").write_bytes(block)
        return len(block)

    with ThreadPoolExecutor(6) as executor:
        jobs = []
        for row in history(cells, metadata):
            jobs.append(executor.submit(write, row))
            if len(jobs) >= 256:
                for job in jobs:
                    job.result()
                jobs.clear()
        for job in jobs:
            job.result()
    if (
        {p for p in tree.rglob("*") if p.is_file()}
        - {folder / f"{k}.bin" for k in cells}
        - {folder / "sources.json"}
    ):
        raise ValueError("Unexpected asset")
    pin = {
        "first": str(START),
        "last": str(CUTOFF),
        "cells": len(cells),
        "root": root,
        "parent": json.loads(Path("infra/data-base.json").read_text())["base"].split(
            "/"
        )[-2],
    }
    provenance = {
        **pin,
        "credit": "NOAA CPC Global Unified Temperature and Gauge-Based Analysis of Daily Precipitation, provided by NOAA PSL, Boulder, Colorado, USA. https://psl.noaa.gov/",
        "scale": SCALE,
        "missing": MISSING,
        "inputs": metadata,
    }
    (folder / "sources.json").write_text(
        json.dumps(provenance, indent=2, sort_keys=True) + "\n"
    )
    pin["edition"] = pack(tree)
    (BASE / "seasonal.json").write_text(json.dumps(pin, indent=2) + "\n")


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("mode", choices=["fetch", "sample", "build"])
    mode = parser.parse_args().mode
    if mode == "fetch":
        with ThreadPoolExecutor(4) as pool:
            list(pool.map(download, VARS))
    else:
        occupied = inventory()
        records = [
            extract(k, year, occupied)
            for k, year in VARS
            if mode == "build" or (BASE / "noaa" / f"{k}.{year}.nc").exists()
        ]
        if mode == "build":
            build(occupied, records)
