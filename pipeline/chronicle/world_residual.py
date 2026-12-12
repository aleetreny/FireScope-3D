"""Recover positive MCD64A1 cell-days outside the complete event crosswalk."""

import json
from datetime import date, datetime
from hashlib import sha256
from zipfile import ZipFile

from .native import BASE, RESULT, path

EXTRA = BASE / "outside"
OUTPUT = RESULT / "outside"


def inventory():
    with ZipFile(RESULT / "world-audit.zip") as z, z.open("granules.jsonl") as f:
        for row in map(json.loads, f):
            if row["burned"] > row["matchedLocationDays"]:
                yield row


def fetch():
    import http.client
    import urllib.request
    from concurrent.futures import ThreadPoolExecutor
    from threading import local

    from .native_mirror import HOST, TOKEN

    EXTRA.mkdir(exist_ok=True)
    need = [r for r in inventory() if not r["eventSource"] and not (EXTRA / r["name"]).exists()]
    print("Extra prefixes", len(need), flush=True)
    if not need:
        return
    token = json.loads(urllib.request.urlopen(TOKEN, timeout=30).read())["token"]
    state = local()

    def worker(r):
        name = r["name"]
        t = name.split(".")[2]
        dest = EXTRA / name
        localfile = BASE / "hdf" / name
        if localfile.exists():
            with localfile.open("rb") as fd:
                raw = fd.read(r["prefixBytes"])
        else:
            endpoint = f"/modis-061/MCD64A1/{t[1:3]}/{t[4:6]}/{name[9:16]}/{name}"
            for attempt in range(3):
                try:
                    if not getattr(state, "conn", None):
                        state.conn = http.client.HTTPSConnection(HOST, timeout=45)
                    state.conn.request(
                        "GET",
                        endpoint + "?" + token,
                        headers={"Range": "bytes=0-" + str(r["prefixBytes"] - 1)},
                    )
                    response = state.conn.getresponse()
                    raw = response.read()
                    if response.status != 206:
                        raise ValueError(response.status)
                    break
                except (OSError, ValueError, http.client.HTTPException):
                    state.conn = None
                    if attempt == 2:
                        raise ValueError(name) from None
        if sha256(raw).hexdigest() != r["prefixSHA256"]:
            raise ValueError(name)
        dest.with_suffix(".part").write_bytes(raw)
        dest.with_suffix(".part").replace(dest)

    with ThreadPoolExecutor(8) as pool:
        for i, _ in enumerate(pool.map(worker, need), 1):
            if i % 100 == 0:
                print("downloaded", i, flush=True)


def packed_dates(year, tail=False):
    import numpy as np

    from .codec import date_grid
    from .grid import GRID, registry

    r = registry(year)
    counts, codes = date_grid((RESULT / f"days/{year}.bin").read_bytes(), len(r))
    start = np.repeat(r["start"], counts)
    span = (date(year + 1, 1, 1) - date(year, 1, 1)).days
    day = start + codes
    keep = (codes < 254) & ((day >= span) == tail)
    keys = np.fromfile(GRID / f"{year}.keys", dtype="<u4")
    return ((day[keep].astype("uint64") - int(tail) * span) << 32) | keys[keep]


def extract(params):
    import calendar

    import numpy as np
    import pyarrow as pa
    import pyarrow.parquet as pq

    from .grid import positions
    from .hdf_layout import fields

    year, records, alternatives = params
    dest = OUTPUT / f"outside-{year}.parquet"
    expected = sum(r["burned"] - r["matchedLocationDays"] for r in records)
    if dest.exists() and pq.ParquetFile(dest).metadata.num_rows == expected:
        return expected
    annual = [packed_dates(year), np.asarray(alternatives, dtype="uint64")]
    if year > 2002:
        annual.append(packed_dates(year - 1, True))
    matched = np.concatenate(annual)
    del annual
    matched.sort()
    n = 0
    schema = pa.schema(
        [
            ("grid_key", pa.uint32()),
            ("burn_date", pa.date32()),
            ("uncertainty_days", pa.uint8()),
            ("qa", pa.uint8()),
            ("lon", pa.float32()),
            ("lat", pa.float32()),
            ("granule", pa.string()),
        ]
    )
    tmp = dest.with_suffix(".partial")
    with pq.ParquetWriter(tmp, schema, compression="zstd") as writer:
        chunks = []
        for r in records:
            name = r["name"]
            d = datetime.strptime(name.split(".")[1], "A%Y%j").date()
            t = name.split(".")[2]
            src = path(year, d.month, t) if r["eventSource"] else EXTRA / name
            data = src.read_bytes()
            if sha256(data).hexdigest() != r["prefixSHA256"]:
                raise ValueError(name)
            burn, uncert, qa = fields(data)
            i = np.flatnonzero(burn > 0)
            days = burn[i].astype("uint64") - 1
            first = (d - date(year, 1, 1)).days
            if (
                len(i) != r["burned"]
                or days.min() < first
                or days.max() >= first + calendar.monthrange(year, d.month)[1]
            ):
                raise ValueError(name)
            keys = (
                (43199 - int(t[4:]) * 2400 - i // 2400) * 86400 + int(t[1:3]) * 2400 + i % 2400
            ).astype("<u4")
            packed = (days << 32) | keys
            ix = matched.searchsorted(packed)
            outside = matched[np.minimum(ix, len(matched) - 1)] != packed
            if int((~outside).sum()) != r["matchedLocationDays"]:
                raise ValueError("Support mismatch " + name)
            k = keys[outside]
            pixel = i[outside]
            lon, lat = positions(k)
            if (abs(lon) > 180.0001).any():
                raise ValueError("Invalid coordinates " + name)
            dates = days[outside].astype(np.int32) + (date(year, 1, 1) - date(1970, 1, 1)).days
            chunks.append(
                pa.Table.from_arrays(
                    [
                        k,
                        dates,
                        uncert[pixel],
                        qa[pixel],
                        lon.astype("float32"),
                        lat.astype("float32"),
                        [name] * len(k),
                    ],
                    schema=schema,
                )
            )
            n += len(k)
            if len(chunks) >= 128:
                writer.write_table(pa.concat_tables(chunks))
                chunks = []
        if chunks:
            writer.write_table(pa.concat_tables(chunks))
    if n != expected:
        raise ValueError(year)
    tmp.replace(dest)
    print(year, n, flush=True)
    return n


def run():
    import csv
    from collections import defaultdict
    from concurrent.futures import ProcessPoolExecutor
    from io import TextIOWrapper

    from .grid import YEARS

    fetch()
    OUTPUT.mkdir(exist_ok=True)
    records = defaultdict(list)
    alternatives = defaultdict(list)
    for r in inventory():
        records[int(r["name"][9:13])].append(r)
    with ZipFile(RESULT / "date-review.zip") as z, z.open("date-review.csv") as f:
        for row in csv.DictReader(TextIOWrapper(f)):
            if row["v2"] == "conflict":
                d = date.fromisoformat(row["candidate_date"])
                alternatives[d.year].append(
                    ((d - date(d.year, 1, 1)).days << 32) | int(row["grid_key"])
                )
    with ProcessPoolExecutor(6) as pool:
        n = sum(pool.map(extract, [(y, records[y], alternatives[y]) for y in YEARS]))
    if n != 21332437:
        raise ValueError(n)
    with ZipFile(RESULT / "outside.zip", "w") as z:
        from zipfile import ZipInfo

        for y in YEARS:
            file = OUTPUT / f"outside-{y}.parquet"
            z.writestr(ZipInfo(file.name, (2026, 12, 12, 0, 0, 0)), file.read_bytes())
    verify_export()
    print(n, flush=True)


def verify_export():
    import duckdb

    from .world_report import PUBLIC

    summary = json.loads((PUBLIC / "index.json").read_bytes())
    with ZipFile(RESULT / "outside.zip") as z, duckdb.connect() as con:
        for y, m in summary["years"].items():
            f = OUTPUT / f"outside-{y}.parquet"
            if f.read_bytes() != z.read(f.name):
                raise ValueError("Damaged output " + y)
            row = con.execute(
                """SELECT count(*), count(DISTINCT (grid_key,burn_date)),
                min(year(burn_date)), max(year(burn_date)),
                countif((qa & 3) <> 3 OR abs(lat)>90 OR abs(lon)>180 OR uncertainty_days>=?)
                FROM read_parquet(?)""",
                [len(summary["uncertaintyByDay"]), str(f)],
            ).fetchone()
            if row != (m["outside"], m["outside"], int(y), int(y), 0):
                raise ValueError((y, row))


if __name__ == "__main__":
    run()
