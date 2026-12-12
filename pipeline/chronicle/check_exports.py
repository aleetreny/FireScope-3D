"""Check frozen release hashes and cross-format agreement on difficult real cases."""

import argparse
import csv
import json
from datetime import timedelta
from io import TextIOWrapper
from pathlib import Path
from tempfile import TemporaryDirectory
from zipfile import ZipFile

import numpy as np
from rasterio.io import MemoryFile

from .acquire import OUT, ROOT, digest
from .case import export
from .codec import select
from .grid import GRID, registry
from .native import RESULT
from .thermal import connect

# All dates conflicting, single date, before VIIRS, leap day,
# calendar boundary, high latitude, worked example, complex overlapping record.
CASES = [
    (2005, 3730379),
    (2006, 4938035),
    (2014, 12135916),
    (2021, 17763560),
    (2002, 457287),
    (2002, 360351),
    (2002, 686962),
    (2011, 9537969),
    (2012, 9896933),
    (2024, 20977895),
    (2025, 21353623),
    (2025, 21391187),
    (2016, 14114846),
]


def frozen():
    checks = ROOT / "docs/chronicle/SHA256SUMS"
    pins = {file: h for h, file in (line.split() for line in checks.read_text().splitlines())}
    assert len(pins) == 31
    for name, h in pins.items():
        file = (RESULT / "flags" / name[3:]) if name.startswith("qa-") else RESULT / name
        if digest(file) != h:
            raise ValueError("Release checksum mismatch: " + name)


def read_csv(z, name):
    with z.open(name + ".csv") as f, TextIOWrapper(f, encoding="utf-8") as src:
        yield from csv.DictReader(src)


def check(source, year, event, path):
    export(year, event, path, observations=True, candidates=True)
    with ZipFile(path) as z:
        assert z.testzip() is None
        meta = json.loads(z.read("event.json"))
        assert source[:5] == tuple(
            meta[k] for k in ["distinct_dates", "cells", "dated", "matches", "shared_measurements"]
        )
        daily = list(read_csv(z, "daily"))
        assert len(daily) == (source[7] - source[6]).days + 1
        assert [r["utc_day"] for r in daily] == [
            (source[6] + timedelta(days=k)).isoformat() for k in range(len(daily))
        ]
        assert sum(int(r["dated_cells"]) for r in daily) == source[2]
        assert sum(int(r["matched_detections"]) for r in daily) == source[3]
        assert sum(row["low_confidence"] == "True" for row in read_csv(z, "detections")) == source[5]
        shapes = json.loads(z.read("cells.geojson"))["features"]
        assert len(shapes) == source[1]
        conflicts = {i for i, s in enumerate(shapes) if s["properties"]["status"] == "conflict"}
        assert len(conflicts) == meta["conflicting"]
        assert ("date-candidates.csv" in z.namelist()) == bool(conflicts)
        dates = list(read_csv(z, "date-candidates")) if conflicts else []
        assert len(dates) == meta["alternative_dates"]
        assert {int(r["ordinal"]) for r in dates} == conflicts
        assert len({(r["ordinal"], r["candidate_date"]) for r in dates}) == len(dates)
        for r in dates:
            assert int(r["grid_key"]) == shapes[int(r["ordinal"])]["properties"]["grid_key"]
        for shape in shapes:
            props = shape["properties"]
            if props["status"] == "dated":
                assert 0 < props["uncertainty_days"] <= 100 and (props["qa"] & 3) == 3
            else:
                assert props["uncertainty_days"] is None and props["qa"] is None
        if event == 21391187:
            assert [int(r["dated_cells"]) for r in daily] == [
                16,
                44,
                98,
                585,
                677,
                191,
                109,
                8,
                10,
                23,
                0,
                3,
                0,
                3,
            ]
            assert sum(int(r["context_relabeled_cells"]) for r in daily) == 13
        index = int(np.flatnonzero(registry(year)["id"] == event)[0])
        keys = select(
            np.fromfile(GRID / f"{year}.counts", "<u4"),
            np.fromfile(GRID / f"{year}.keys", "<u4"),
            index,
        )
        assert np.array_equal([r["properties"]["grid_key"] for r in shapes], keys)
        if "days.tif" in z.namelist():
            with MemoryFile(z.read("days.tif")) as f, f.open() as ds:
                data = ds.read(1)
                assert int((data < 254).sum()) == source[2] and int((data != 65535).sum()) == source[1]
                assert np.array_equal(
                    np.bincount(data[data < 254], minlength=len(daily)),
                    [int(r["dated_cells"]) for r in daily],
                )


def main():
    samples = list(CASES)
    for y, rows in json.loads((ROOT / "data/processed/dateline.json").read_bytes()).items():
        samples.extend((int(y), int(r["id"])) for r in rows)
    assert len(samples) == 26
    with TemporaryDirectory(dir=OUT) as temp, connect("verify_exports") as db:
        for y, event in samples:
            source = db.execute(
                f"""SELECT mapped_days,cells,dated_cells,thermal_matches,shared_matches,low_confidence,start,end_date
                FROM '{RESULT}/catalogue.parquet' WHERE event=? AND year=?""",
                [event, y],
            ).fetchone()
            check(source, y, event, Path(temp) / f"{y}-{event}.zip")
            print(y, event, "verified", flush=True)


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument(
        "--frozen", action="store_true", help="Also require byte identity to the published release"
    )
    if parser.parse_args().frozen:
        frozen()
    main()
