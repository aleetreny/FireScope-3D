"""Measure geographic BurnDate agreement with each final event. No interpolation."""

import argparse
import calendar
import gzip
import json

import numpy as np

from .acquire import OUT, digest
from .burn import BURN, WINDOWS
from .grid import GRID, geographic_cell, registry

SERIES = OUT / "series"
MISSING = 255
AMBIGUOUS = 254


def candidates(values, source, source_days, first, last, offset):
    # Allow more than one burn of the same pixel over a year. A date is
    # usable only if it lies in this specific event's closed date window.
    starts = np.searchsorted(source, values, "left")
    ends = np.searchsorted(source, values, "right")
    result = np.full(len(values), MISSING, dtype=np.uint8)
    for at in range(int((ends - starts).max(initial=0))):
        idx = np.flatnonzero(ends > starts + at)
        days = source_days[starts[idx] + at] + offset
        ok = (days >= first[idx]) & (days <= last[idx])
        idx = idx[ok]
        relative = days[ok] - first[idx]
        assert (relative < AMBIGUOUS).all()
        result[idx] = combine(result[idx], relative)
    return result


def combine(prev, new):
    return np.where((prev == MISSING) | (prev == new), new, np.where(new == MISSING, prev, AMBIGUOUS))


def observed_cells(pixels, window):
    width, _, left, top, dx = window
    x = left + ((pixels % width) + 0.5) * dx
    y = top - ((pixels // width) + 0.5) * dx
    # Preserve the measured centre, including at high-latitude grid shear.
    return geographic_cell(x, y)


def native(year):
    path = BURN / f"centres-{year}.npy"
    if path.exists():
        return np.load(path)
    pairs = []
    for w, window in WINDOWS.items():
        with np.load(BURN / f"{year}-{w:02}.npz") as obs:
            keys = observed_cells(obs["pixel"], window)
            pairs.append((keys.astype("uint64") << 9) + obs["day"])
    data = np.unique(np.concatenate(pairs))
    # Adjacent event years may prepare the same source year concurrently.
    from pathlib import Path
    from tempfile import NamedTemporaryFile

    with NamedTemporaryFile(dir=BURN, delete=False) as f:
        np.save(f, data)
    Path(f.name).replace(path)
    return data


def assemble(year):
    rows = registry(year)
    keys = np.fromfile(GRID / f"{year}.keys", dtype="<u4")
    counts = np.fromfile(GRID / f"{year}.counts", dtype="<u4")
    assert counts.sum() == len(keys)
    first = np.repeat(rows["start"], counts)
    last = np.repeat(rows["end"], counts)
    annual = 365 + int(calendar.isleap(year))

    def match(y, keys, first, last, offset):
        observations = native(y)
        return candidates(
            keys,
            (observations >> 9).astype("<u4"),
            (observations & 511).astype("int32"),
            first,
            last,
            offset,
        )

    dates = match(year, keys, first, last, -1)
    idx = np.flatnonzero(last >= annual)
    if len(idx):
        extra = match(year + 1, keys[idx], first[idx], last[idx], annual - 1)
        dates[idx] = combine(dates[idx], extra)
    assert ((dates >= AMBIGUOUS) | (dates <= last - first)).all()
    return rows, counts, dates


def statistics(rows, counts, dates):
    offsets = np.cumsum(counts, dtype=np.int64) - counts
    valid = dates < AMBIGUOUS
    dated = np.add.reduceat(valid, offsets)
    ambiguous = np.add.reduceat(dates == AMBIGUOUS, offsets)
    min_day = np.minimum.reduceat(np.where(valid, dates, MISSING), offsets)
    max_day = np.maximum.reduceat(np.where(valid, dates, 0), offsets)
    durations = rows["end"] - rows["start"]
    return dict(
        events=len(rows),
        cells=int(len(dates)),
        datedCells=int(valid.sum()),
        ambiguousCells=int(ambiguous.sum()),
        missingCells=int((dates == MISSING).sum()),
        anyDate=int((dated > 0).sum()),
        complete=int((dated == counts).sum()),
        multipleDates=int((max_day > min_day).sum()),
        bothEndpoints=int(((min_day == 0) & (max_day == durations)).sum()),
        singleDaySource=int((durations == 0).sum()),
    )


def varints(counts):
    n = np.ones(len(counts), dtype="int64") + (counts >= 128) + (counts >= 16384)
    if (counts >= 2097152).any():
        raise ValueError("cell count outside range")
    out = np.empty(n.sum(), dtype="uint8")
    starts = np.cumsum(n) - n
    for k in range(3):
        select = n > k
        out[starts[select] + k] = ((counts[select] >> (k * 7)) & 127) + 128 * (n[select] > k + 1)
    return out.tobytes()


def run(year):
    SERIES.mkdir(exist_ok=True, parents=True)
    rows, counts, days = assemble(year)
    result = dict(year=year, **statistics(rows, counts, days))
    np.save(SERIES / f"{year}.npy", days)
    blob = SERIES / f"{year}.bin"
    raw = b"FLC1" + len(rows).to_bytes(4, "little") + varints(counts) + days.tobytes()
    blob.write_bytes(gzip.compress(raw, compresslevel=8, mtime=0))
    assert gzip.decompress(blob.read_bytes()) == raw
    result.update(bytes=blob.stat().st_size, sha256=digest(blob))
    (SERIES / f"{year}.json").write_text(json.dumps(result, separators=(",", ":")))
    print(result, flush=True)


if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    parser.add_argument("years", nargs="+", type=int)
    for year in parser.parse_args().years:
        run(year)
