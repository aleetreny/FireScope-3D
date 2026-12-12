"""Make a complete, auditable edition from validated annual derivatives."""

import csv
import json
from collections import Counter
from functools import cache
from zipfile import ZIP_DEFLATED, ZIP_STORED, ZipFile, ZipInfo

import numpy as np
import pyarrow as pa
import pyarrow.parquet as pq
import shapely as sh

from .acquire import OUT, RAW, ROOT, digest
from .codec import checked, date_grid, thermal_days
from .grid import POINTS, SHAPES, YEARS, registry
from .validate import INDEX as CURRENT_INDEX
from .validate import aggregate, verify

INDEX = CURRENT_INDEX.with_name("v1.json")

RELEASE = "atlas-chronicle-v1"
URL = f"https://github.com/aleetreny/fireline-atlas/releases/download/{RELEASE}/"
META = {
    "version": "1.0.0",
    "primary_column": "geometry",
    "columns": {"geometry": {"encoding": "WKB", "geometry_types": ["Point"]}},
}


def load(path):
    return json.loads(path.read_bytes())


def encode(obj):
    return json.dumps(obj, separators=(",", ":"), sort_keys=True).encode()


def asset(path):
    return dict(bytes=path.stat().st_size, sha256=digest(path))


def member(z, name, data, compress=False):
    info = ZipInfo(name)
    info.external_attr = 0o100644 << 16
    z.writestr(info, data, compress_type=ZIP_DEFLATED if compress else ZIP_STORED)


def sources():
    windows = load(OUT / "umd/inventory.json")
    assert len(windows) == 6912
    assert {(w["year"], w["month"], w["window"]) for w in windows} == {
        (year, m, i) for year in YEARS for m in range(1, 13) for i in range(1, 25)
    }
    firms = load(OUT / "firms.json")
    assert not any(firms[k] for k in ["missing", "extra", "changed"])
    assert len(firms["archives"]) == 48 and digest(RAW / "firms.csv") == firms["indexSHA256"]
    totals = []
    for a in firms["archives"]:
        table = load(OUT / f"tables/{a['sensor']}_{a['year']}.json")
        assert table["sha256"] == a["sha256"] and table["countryRows"].keys() == a["files"].keys()
        assert (
            sum(table["countryRows"].values())
            == table["rows"]
            >= table["vegetation"]
            >= table["unique"]
        )
        a["counts"] = table
        totals.append(
            dict(
                files=len(a["files"]),
                bytes=a["bytes"],
                rows=table["rows"],
                vegetation=table["vegetation"],
                unique=table["unique"],
                nullFRP=table["nullFRP"],
            )
        )
    dest = OUT / "sources.zip"
    with ZipFile(dest, "w") as z:
        member(z, "firms.csv", (RAW / "firms.csv").read_bytes(), True)
        member(z, "firms.json", encode(firms), True)
        member(z, "mcd64.json", encode(windows), True)
        member(z, "globfire.sha256", (ROOT / "pipeline/global_atlas/SHA256SUMS").read_bytes(), True)
    return dict(archives=len(totals), **aggregate(totals)), dict(
        files=len(windows), bytes=sum(w["bytes"] for w in windows)
    )


@cache
def multiple():
    repeated = Counter()
    for y in YEARS:
        with (OUT / f"quality/{y}.csv").open() as f:
            for r in csv.DictReader(f):
                for key in r["events"].split("|"):
                    repeated[tuple(map(int, key.split("/")))] += 1
    return repeated


def instrument_flags(year, rows, total):
    records = pq.read_table(OUT / f"quality/{year}.parquet")
    order = rows["id"].argsort()
    events = records["event"].to_numpy()
    indices = order[np.searchsorted(rows["id"][order], events)]
    assert np.array_equal(rows["id"][indices], events)
    flags = {}
    for col in ("low_confidence", "negative_frp"):
        flags[col] = np.bincount(indices, weights=records[col].to_numpy(), minlength=len(rows)).astype(
            "u4"
        )
    for instrument in ("MODIS", "VIIRS"):
        valid = records["instrument"].to_numpy() == instrument
        flags[instrument.lower() + "_matches"] = np.bincount(
            indices[valid], weights=records["matches"].to_numpy()[valid], minlength=len(rows)
        ).astype("u4")
    assert np.array_equal(flags["modis_matches"] + flags["viirs_matches"], total)
    repeated = multiple()
    flags["shared_matches"] = np.asarray([repeated[year, int(i)] for i in rows["id"]], dtype="u4")
    assert (flags["shared_matches"] <= total).all()
    return flags


def catalogue(year, rows, counts, dates, n, thermal):
    # All rows stay in register order, including records with zero resolved dates.
    grid = np.array(load(ROOT / f"data/processed/global-atlas/{year}.json")["grid"])
    xy = np.repeat(grid[:, :2], grid[:, 2].astype(int), axis=0) - 0.5
    xy += np.column_stack([rows["lon"] / 65535, rows["lat"] / 65535])
    locations = sh.to_wkb(sh.points(xy), byte_order=1)
    codes = np.array(load(ROOT / "data/processed/geography/countries.json"))
    countries = np.fromfile(POINTS.parent / f"countries/{year}.bin", dtype="u1")
    ambiguous = np.add.reduceat(dates == 254, counts.cumsum() - counts)
    dated = np.add.reduceat(dates < 254, counts.cumsum() - counts)
    distinct = np.repeat(np.arange(len(rows), dtype="u4") * 256, counts) + dates
    day_ids = np.unique(distinct[dates < 254]) // 256
    day_count = np.bincount(day_ids, minlength=len(rows))
    take = n > 0
    starts = (n.cumsum() - n)[take].astype(int)
    total = np.zeros(len(rows), dtype="u4")
    total[take] = np.add.reduceat(thermal["count"], starts)
    peak = np.full(len(rows), -1, dtype="i4")
    peak[take] = np.maximum.reduceat(
        np.where(thermal["peak"] == 65535, -1, thermal["peak"].astype("i4")), starts
    )
    mask = np.zeros(len(rows), dtype="u1")
    mask[take] = np.bitwise_or.reduceat(thermal["platforms"], starts)
    origin = np.datetime64(f"{year}-01-01", "D")
    return pa.table(
        dict(
            year=np.full(len(rows), year, dtype="i2"),
            event=rows["id"],
            country=codes[countries],
            ha=rows["ha"],
            start=pa.array(origin + rows["start"]),
            end_date=pa.array(origin + rows["end"]),
            cells=counts.astype("u4"),
            dated_cells=dated.astype("u4"),
            ambiguous_cells=ambiguous.astype("u4"),
            missing_cells=(counts - dated - ambiguous).astype("u4"),
            mapped_days=day_count.astype("u1"),
            thermal_days=n,
            thermal_matches=total,
            **instrument_flags(year, rows, total),
            platform_mask=mask,
            peak_mw=pa.array(peak, mask=peak < 0),
            longitude=xy[:, 0],
            latitude=xy[:, 1],
            geometry=pa.array(locations, type=pa.binary()),
        )
    ).replace_schema_metadata(
        {
            b"geo": encode(META),
            b"source": b"JRC GWIS / MODIS MCD64A1 C6.1 / NASA FIRMS / Natural Earth. Retrospective. Representative point, not ignition.",
        }
    )


def annual(geom):
    year = geom["year"]
    rows = registry(year)
    assert len(rows) == geom["count"] and digest(POINTS / f"{year}.bin") == geom["pointsSHA256"]
    day = load(OUT / f"series/{year}.json")
    heat = load(OUT / f"heat/{year}.json")
    sig = load(OUT / f"signals/{year}.json")
    assert year == day["year"] == heat["year"] == sig["year"]
    path = OUT / f"heat/{year}.parquet"
    assert digest(path) == heat["sha256"] and pq.ParquetFile(path).metadata.num_rows == heat["records"]
    a = checked((OUT / f"series/{year}.bin").read_bytes(), day["sha256"])
    b = checked((OUT / f"signals/{year}.bin").read_bytes(), sig["sha256"])
    arrays = (*date_grid(a, len(rows)), *thermal_days(b, len(rows)))
    coverage = verify(rows, *arrays)
    for k in coverage.keys() & day.keys():
        assert coverage[k] == day[k], (year, k, coverage[k], day[k])
    assert (
        coverage["thermalMatches"] == heat["records"] and coverage["thermalDays"] == heat["eventDays"]
    )
    assert coverage["thermalEvents"] == heat["events"]
    meta = dict(
        year=year,
        pointsSHA256=geom["pointsSHA256"],
        shapesSHA256=geom["sha256"],
        coverage=coverage,
        days=day,
        heat=heat,
        signals=sig,
    )
    return meta, catalogue(year, rows, *arrays)


def main():
    INDEX.parent.mkdir(parents=True, exist_ok=True)
    firms, umd = sources()
    years = []
    groups = load(SHAPES / "index.json")["years"]
    assert [g["year"] for g in groups] == list(YEARS)
    for geom in groups:
        meta, table = annual(geom)
        if not years:
            writer = pq.ParquetWriter(OUT / "catalogue.parquet", table.schema, compression="zstd")
        writer.write_table(table, row_group_size=65536)
        years.append(meta)
        print(meta["year"], meta["coverage"]["multipleDates"], flush=True)
    writer.close()
    total = aggregate([y["coverage"] for y in years])
    assert pq.ParquetFile(OUT / "catalogue.parquet").metadata.num_rows == total["events"] == 12567011
    index = dict(
        release=RELEASE,
        download=URL,
        firms=firms,
        mcd64=umd,
        coverage=total,
        years=years,
        overlap=dict(**asset(OUT / "overlap.zip"), **load(OUT / "overlap.json")),
        quality=dict(**asset(OUT / "quality.zip"), **load(OUT / "quality.json")),
        instruments=asset(OUT / "instruments.parquet"),
        catalogue=asset(OUT / "catalogue.parquet"),
        sources=asset(OUT / "sources.zip"),
    )
    INDEX.write_bytes(encode(index) + b"\n")
    (OUT / "index.json").write_bytes(INDEX.read_bytes())
    for source, name in [("series", "days"), ("signals", "signals")]:
        path = OUT / (name + ".zip")
        with ZipFile(path, "w") as z:
            for year in YEARS:
                member(z, f"{year}.bin", (OUT / f"{source}/{year}.bin").read_bytes())
            if name == "days":
                member(z, "index.json", INDEX.read_bytes(), True)
        print(name, asset(path))
    print(firms, umd, total)


if __name__ == "__main__":
    main()
