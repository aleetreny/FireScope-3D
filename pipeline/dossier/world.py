"""Aggregate the aligned Chronicle, quality and hotspot files without expanding daily rows."""

import gzip
import io
import json
import struct
from pathlib import Path


def aggregate(year, payload):
    import numpy as np

    def decode(b):
        return gzip.decompress(b) if b.startswith(b"\x1f\x8b") else b

    grid, points, countries, days, signals, qa = map(decode, payload)
    p = np.frombuffer(
        points,
        dtype=[("id", "<u4"), ("ha", "<u4"), ("start", "<u2"), ("end", "<u2"), ("x", "<u2"), ("y", "<u2")],
    )
    n = len(p)
    for data, magic in [(days, b"FLC1"), (signals, b"FLH1"), (qa, b"FEQ1")]:
        if data[:8] != struct.pack("<4sI", magic, n):
            raise ValueError(f"{year}: bad {magic} header")
    if len(qa) != 8 + 7 * n or len(countries) != n or len(np.unique(p["id"])) != n:
        raise ValueError("inconsistent annual indices")
    if (p["end"] < p["start"]).any():
        raise ValueError("negative interval")
    x, y, repeats = np.asarray(json.loads(grid)["grid"]).T
    if not np.all(repeats == repeats.astype(int)):
        raise ValueError("nonintegral grid")
    repeats = repeats.astype(int)
    lon = np.repeat(x, repeats) - 0.5 + p["x"] / 65535
    lat = np.repeat(y, repeats) - 0.5 + p["y"] / 65535

    def sizes():
        pos = 8
        for _ in range(n):
            v = shift = 0
            while True:
                b = days[pos]
                pos += 1
                v |= (b & 127) << shift
                if b < 128:
                    break
                shift += 7
                if shift > 28:
                    raise ValueError("invalid cell count")
            yield v
        yield pos

    counts = np.fromiter(sizes(), dtype="i8")
    cells = np.frombuffer(days, "u1", offset=int(counts[-1]))
    lengths = counts[:-1]
    if lengths.sum() != len(cells) or np.any(lengths <= 0):
        raise ValueError("invalid day offsets")
    offset = lengths.cumsum() - lengths
    conflicts = np.add.reduceat(cells == 254, offset)
    unknown = np.add.reduceat(cells == 255, offset)
    # A bit per date for each event. Repeated acquisitions of one date count once.
    event = np.repeat(np.arange(n, dtype="i4"), lengths)
    valid = cells < 254
    if np.any(cells[valid] > (p["end"] - p["start"])[event[valid]]):
        raise ValueError("date outside record")
    bits = np.zeros((n, 32), dtype="u1")
    np.bitwise_or.at(bits, (event, cells // 8), np.where(valid, 1 << (cells % 8), 0).astype("u1"))
    distinct = np.unpackbits(bits, axis=1).sum(axis=1)
    thermal = np.frombuffer(signals, "u1", n, 8)
    rows = np.frombuffer(
        signals,
        dtype=[
            ("day", "u1"),
            ("mask", "u1"),
            ("first", "<u2"),
            ("last", "<u2"),
            ("count", "<u2"),
            ("frp", "<u2"),
        ],
        offset=8 + n,
    )
    if len(rows) != thermal.sum():
        raise ValueError("invalid signal offsets")
    e = np.repeat(np.arange(n, dtype="i4"), thermal)
    detections = np.bincount(e, rows["count"], minlength=n)
    peak = np.full(n, -1, dtype="i4")
    np.maximum.at(peak, e, np.where(rows["frp"] == 65535, -1, rows["frp"].astype("i4")))
    median, p95, maximum = np.frombuffer(qa, "u1", 3 * n, 8).reshape(3, n)
    if np.any((median == 255) != (distinct == 0)):
        raise ValueError("date uncertainty denominator mismatch")
    out = io.BytesIO()
    np.savez_compressed(
        out,
        id=p["id"],
        ha=p["ha"],
        start=p["start"],
        end=p["end"],
        lon=lon.round(6),
        lat=lat.round(6),
        cc=np.frombuffer(countries, "u1"),
        cells=lengths.astype("u4"),
        conflicts=conflicts.astype("u4"),
        unknown=unknown.astype("u4"),
        dates=distinct.astype("u1"),
        thermal=thermal,
        detections=detections.astype("u4"),
        peak=peak,
        median2=median,
        p95=p95,
        maximum=maximum,
    )
    return out.getvalue()


def inputs(atlas: Path, year: int):
    return [atlas / f"global-atlas/{year}.json"] + [
        atlas / f"{name}/{year}.bin" for name in ("points", "countries", "days", "signals", "event-quality")
    ]
