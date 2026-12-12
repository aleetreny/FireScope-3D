"""Annual GlobFire probability sample and dated trajectories. No network reads on workers."""

import gzip
import hashlib
import json
import random
import struct
import time
from collections import Counter
from datetime import date, timedelta
from pathlib import Path

import modal

app = modal.App("fireline-analog-v2")
CACHE = Path("data/cache/analog-world")


def unpack(blob):
    return gzip.decompress(blob) if blob[:2] == b"\x1f\x8b" else blob


def payload(atlas, year):
    return (
        year,
        *((atlas / k / f"{year}.bin").read_bytes() for k in ("points", "countries", "days")),
        (atlas / "global-atlas" / f"{year}.json").read_bytes(),
        (atlas / "geography/countries.json").read_bytes(),
    )


@app.function(cpu=1, memory=1024, max_containers=4, timeout=120)
def sample(year, points, countries, days, catalogue, codes):
    start = time.monotonic()
    digests = [hashlib.sha256(b).hexdigest() for b in (points, countries, days, catalogue, codes)]
    points, countries, days = map(unpack, (points, countries, days))
    grid, codes = json.loads(unpack(catalogue))["grid"], json.loads(unpack(codes))
    n = len(countries)
    if len(points) != 16 * n or days[:8] != struct.pack("<4sI", b"FLC1", n):
        raise ValueError("inconsistent point, country and date registers")
    chosen = set(random.Random(20261212 + year).sample(range(n), (n + 255) // 256))
    # FLC1 starts with n varint sizes, then one byte per cell in register order.
    p, offset, selected = 8, 0, {}
    for i in range(n):
        size, shift = 0, 0
        while True:
            b = days[p]
            p += 1
            size |= (b & 127) << shift
            if b < 128:
                break
            shift += 7
        if i in chosen:
            selected[i] = offset, size
        offset += size
    if p + offset != len(days):
        raise ValueError("bad FLC1 cell total")
    counts, rows = [0] * 4, []
    epoch = date(year, 1, 1)
    i = 0
    for x, y, count in grid:
        for _ in range(count):
            key, ha, first, last, dx, dy = struct.unpack_from("<IIHHHH", points, i * 16)
            counts[(ha >= 200) + (ha >= 1000) + (ha >= 10000)] += 1
            if i in selected:
                a, length = selected[i]
                hist = Counter(days[p + a : p + a + length])
                curve, known = [], 0
                for day in sorted(k for k in hist if k < 254):
                    known += hist[day]
                    curve.append([day * 24, round(ha * known / length, 3)])
                rows.append(
                    {
                        "id": str(key),
                        "year": year,
                        "country": codes[countries[i]],
                        "lon": round(x - 0.5 + dx / 65535, 6),
                        "lat": round(y - 0.5 + dy / 65535, 6),
                        "start": str(epoch + timedelta(days=first)),
                        "end": str(epoch + timedelta(days=last)),
                        "ha": ha or None,
                        "curve": curve,
                        "dated": known / length if length else None,
                    }
                )
            i += 1
    if i != n or len(rows) != len(chosen):
        raise ValueError("annual sample incomplete")
    blob = gzip.compress(json.dumps(rows, separators=(",", ":")).encode(), mtime=0)
    return blob, {
        "year": year,
        "total": n,
        "sample": len(rows),
        "cells": offset,
        "areaBins": counts,
        "sha256": digests,
        "seconds": round(time.monotonic() - start, 4),
    }


@app.local_entrypoint()
def main(root: str):
    atlas = Path(root) / "frontend/public/atlas"
    CACHE.mkdir(parents=True, exist_ok=True)
    years = [r["year"] for r in json.loads((atlas / "global-atlas/index.json").read_text())["years"]]
    pending = [y for y in years if not (CACHE / f"{y}.json").is_file()]
    for blob, info in sample.starmap(payload(atlas, year) for year in pending):
        year = info["year"]
        (CACHE / f"{year}.json.gz").write_bytes(blob)
        (CACHE / f"{year}.json").write_text(json.dumps(info))
        print(year, info["total"], info["sample"], info["seconds"], flush=True)
    elapsed = sum(json.loads((CACHE / f"{y}.json").read_text())["seconds"] for y in years)
    print(
        "Function body seconds, estimated CPU + memory USD (excluding overhead)",
        elapsed,
        elapsed * (0.0000131 + 0.00000222),
    )
