"""Read the three row-aligned event registers. The Pages check only needs NumPy."""

import gzip
from hashlib import sha256

import numpy as np

POINT = np.dtype(
    [("id", "<u4"), ("ha", "<u4"), ("start", "<u2"), ("end", "<u2"), ("lon", "<u2"), ("lat", "<u2")]
)
RECORD = np.dtype(
    [
        ("day", "u1"),
        ("platforms", "u1"),
        ("first", "<u2"),
        ("last", "<u2"),
        ("count", "<u2"),
        ("peak", "<u2"),
    ]
)
PLATFORMS = {1: "Terra", 2: "Aqua", 4: "Suomi NPP", 8: "NOAA-20"}


def checked(raw, expected):
    if sha256(raw).hexdigest() != expected:
        raise ValueError("Asset SHA-256 mismatch")
    return raw


def points(data):
    if data.startswith(b"\x1f\x8b"):
        data = gzip.decompress(data)
    return np.frombuffer(data, dtype=POINT)


def read(data, magic, n):
    raw = gzip.decompress(data)
    if raw[:8] != magic + n.to_bytes(4, "little"):
        raise ValueError("Wrong annual register or event count")
    return raw[8:]


def date_grid(data, n):
    return cell_grid(data, n, b"FLC1", 1)


def quality_grid(data, n):
    counts, values = cell_grid(data, n, b"FLQ1", 2)
    uncertainty, quality = values.reshape(2, -1)
    return counts, uncertainty, quality


def cell_grid(data, n, magic, fields):
    raw = read(data, magic, n)
    # The last count finishes in the first 3*n bytes. Do not scan the whole year.
    head = np.frombuffer(raw, dtype="u1")[: 3 * n]
    ends = np.flatnonzero(head < 128)[:n] + 1
    if ends.size != n:
        raise ValueError("Truncated run lengths")
    starts = np.r_[0, ends[:-1]]
    sizes = ends - starts
    if sizes.max() > 3:
        raise ValueError("Invalid cell run")
    counts = (head[starts] & 127).astype(np.int64)
    for k in (1, 2):
        ix = sizes > k
        counts[ix] += (head[starts[ix] + k] & 127).astype(np.int64) << (7 * k)
    values = np.frombuffer(raw, dtype="u1", offset=int(ends[-1]))
    if counts.min() < 1 or counts.sum() * fields != values.size:
        raise ValueError("Incomplete or trailing cell bytes")
    return counts, values


def thermal_days(data, n):
    raw = read(data, b"FLH1", n)
    counts = np.frombuffer(raw, dtype="u1", count=n)
    values = np.frombuffer(raw, dtype=RECORD, offset=n)
    if counts.sum() != len(values):
        raise ValueError("Missing thermal observations")
    return counts, values


def select(counts, values, i):
    start = int(counts[:i].sum())
    return values[start : start + int(counts[i])]
