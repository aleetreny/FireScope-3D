"""Reconcile all Parquet links with original grid cells and annual counts, independently of SQL."""

import csv
import json
from collections import Counter

import numpy as np
import pyarrow.parquet as pq

from .acquire import OUT, digest
from .codec import thermal_days
from .grid import GRID, geographic_cell, registry
from .validate import INDEX


def verify_heat(meta):
    year = meta["year"]
    points = registry(year)
    grid = np.fromfile(GRID / f"{year}.keys", dtype="<u4")
    ends = np.fromfile(GRID / f"{year}.counts", dtype="<u4").cumsum()
    path = OUT / f"heat/{year}.parquet"
    if digest(path) != meta["heat"]["sha256"]:
        raise ValueError(path)
    base = np.datetime64(f"{year}-01-01", "D").astype("int64")
    day_counts, groups = thermal_days((OUT / f"signals/{year}.bin").read_bytes(), len(points))
    # Distinct lookup by event ordinal and relative UTC day.
    combined = np.repeat(np.arange(len(points), dtype="int64") * 256, day_counts) + groups["day"]
    counts = np.zeros(len(groups), dtype="int64")
    low = np.full(len(groups), 1440, dtype="int32")
    high = np.full(len(groups), -1, dtype="int32")
    for batch in pq.ParquetFile(path).iter_batches(
        columns=["cell_index", "event", "acquired_utc", "lon", "lat", "day_offset"], batch_size=262144
    ):
        idx, event, t, lon, lat, d = [a.to_numpy() for a in batch.columns]
        ordinal = ends.searchsorted(idx, side="right")
        assert np.array_equal(points["id"][ordinal], event)
        assert np.array_equal(geographic_cell(lon, lat), grid[idx])
        offset = t.astype("datetime64[D]").astype("int64") - base - points["start"][ordinal]
        assert np.array_equal(offset, d)
        code = ordinal * 256 + d
        rows = combined.searchsorted(code)
        assert np.array_equal(combined[rows], code)
        times = t.astype("datetime64[m]").astype("int64") % 1440
        np.add.at(counts, rows, 1)
        np.minimum.at(low, rows, times)
        np.maximum.at(high, rows, times)
    assert np.array_equal(counts, groups["count"])
    assert np.array_equal(low, groups["first"]) and np.array_equal(high, groups["last"])
    print(year, counts.sum(), flush=True)


def coverage(directory=OUT):
    rows = []
    data = pq.ParquetFile(directory / "catalogue.parquet")
    for g in range(data.num_row_groups):
        table = data.read_row_group(
            g,
            columns=[
                "year",
                "ha",
                "thermal_matches",
                "mapped_days",
                "cells",
                "dated_cells",
                "shared_matches",
                "low_confidence",
            ],
        )
        year, ha, n, ds, cells, known, shared, low = [a.to_numpy() for a in table.columns]
        assert year.min() == year.max()
        good = (ds > 1) & (cells == known) & (shared == 0) & (n > low)
        for a, b in [(0, 200), (200, 1000), (1000, 10000), (10000, 2**32)]:
            group = (ha >= a) & (ha < b)
            rows.append(
                dict(
                    year=int(year[0]),
                    min_ha=a,
                    events=int(group.sum()),
                    mapped_days_gt1=int((group & (ds > 1)).sum()),
                    sum_record_ha=int(ha[group].sum()),
                    thermal_events=int((group & (n > 0)).sum()),
                    thermal_record_ha=int(ha[group & (n > 0)].sum()),
                    multi_full_unshared_above_low=int((group & good).sum()),
                )
            )
    lookup = {}
    for r in rows:
        key = r.pop("year"), r.pop("min_ha")
        lookup.setdefault(key, Counter()).update(r)
    with (directory / "coverage.csv").open("w") as f:
        writer = csv.DictWriter(f, fieldnames=["year", "min_ha", *rows[0]])
        writer.writeheader()
        for (y, a), values in sorted(lookup.items()):
            writer.writerow(dict(year=y, min_ha=a, **values))
    return sum((r["events"] for r in rows))


if __name__ == "__main__":
    index = json.loads(INDEX.read_bytes())
    assert (
        coverage(OUT / "native" if "thermalDownload" in index else OUT) == index["coverage"]["events"]
    )
    for meta in index["years"]:
        verify_heat(meta)
