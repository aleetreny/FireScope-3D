"""Conservative, date-bounded spatial linkage of FIRMS pixel centres to final perimeters."""

import argparse
import calendar
import csv
import fcntl
import json
from pathlib import Path
from zipfile import ZipFile

import duckdb
import numpy as np
import pyarrow as pa
import pyarrow.parquet as pq

from .acquire import MIRROR, OUT, digest
from .grid import GRID, registry

HEAT = OUT / "heat"
RAW_TABLES = OUT / "tables"


def connect(name):
    spills = OUT / "spill" / name
    spills.mkdir(exist_ok=True, parents=True)
    conn = duckdb.connect(config={"threads": 4, "memory_limit": "5GB", "temp_directory": str(spills)})
    conn.execute("SET preserve_insertion_order=false")
    return conn


def validate_header(header, sensor):
    thermal, infrared = (
        ("brightness", "bright_t31") if sensor == "modis" else ("bright_ti4", "bright_ti5")
    )
    expected = f"latitude,longitude,{thermal},scan,track,acq_date,acq_time,satellite,instrument,confidence,version,{infrared},frp,daynight,type"
    if header.strip() != expected.encode():
        raise ValueError("Unexpected schema for " + sensor)


def convert(file):
    RAW_TABLES.mkdir(parents=True, exist_ok=True)
    with (RAW_TABLES / (file.name + ".lock")).open("a") as lock:
        fcntl.flock(lock, fcntl.LOCK_EX)
        convert_locked(file)


def convert_locked(file):
    RAW_TABLES.mkdir(parents=True, exist_ok=True)
    sensor, y, _ = file.name.split("_", 2)
    prefix = f"{sensor}_{y}"
    parquet = RAW_TABLES / (prefix + ".parquet")
    meta = RAW_TABLES / (prefix + ".json")
    if meta.is_file() and parquet.is_file():
        saved = json.loads(meta.read_bytes())
        if (
            saved["sha256"] != digest(file)
            or pq.ParquetFile(parquet).metadata.num_rows != saved["unique"]
        ):
            raise ValueError("Mismatched source cache: " + prefix)
        return
    tmp = parquet.with_suffix(".partial")
    # Exhaust each member, triggering the ZIP CRC check. Never unpack arbitrary paths.
    csv_path = RAW_TABLES / (prefix + ".csv")
    counts = {}
    with ZipFile(file) as z, csv_path.open("wb") as out:
        for info in z.infolist():
            if not info.filename.endswith(".csv"):
                continue
            name = Path(info.filename).name
            if name in counts:
                raise ValueError(name)
            with z.open(info) as src:
                validate_header(src.readline(), sensor)
                n = 0
                last = None
                while block := src.read(1024 * 1024):
                    n += block.count(b"\n")
                    last = block[-1]
                    out.write(block)
                if last is not None and last != 10:
                    n += 1
                    out.write(b"\n")
                counts[name] = n
    columns = dict(
        lat="DOUBLE",
        lon="DOUBLE",
        bright="FLOAT",
        scan="FLOAT",
        track="FLOAT",
        day="DATE",
        hhmm="USMALLINT",
        satellite="VARCHAR",
        instrument="VARCHAR",
        confidence="VARCHAR",
        version="VARCHAR",
        thermal="FLOAT",
        frp="FLOAT",
        daynight="VARCHAR",
        kind="UTINYINT",
    )
    with connect(prefix) as db:
        db.execute(f"""CREATE TEMP TABLE samples AS SELECT * FROM read_csv('{csv_path}',
          auto_detect=false,columns={columns},delim=',',header=false)""")
        qc = db.execute(f"""SELECT count(*),countif(kind=0),countif(day IS NULL OR year(day)!={int(y)}
            OR lat IS NULL OR lon IS NULL OR abs(lat)>=90 OR lon < -180 OR lon >= 180 OR hhmm IS NULL
            OR hhmm>=2400 OR hhmm%100>59 OR kind IS NULL),countif(frp IS NULL) FROM samples""").fetchone()
        if qc[0] != sum(counts.values()) or qc[2]:
            raise ValueError((prefix, qc, sum(counts.values())))
        # Global deduplication within this platform archive, including all 15 fields.
        db.execute(f"""COPY (SELECT DISTINCT * FROM samples WHERE kind=0)
            TO '{tmp}' (FORMAT parquet, COMPRESSION zstd)""")
    exported = pq.ParquetFile(tmp).metadata.num_rows
    tmp.replace(parquet)
    stats = dict(
        archive=file.name,
        sha256=digest(file),
        year=int(y),
        platform=sensor,
        countryRows=counts,
        rows=qc[0],
        vegetation=qc[1],
        nullFRP=qc[3],
        unique=exported,
    )
    meta.write_text(json.dumps(stats, separators=(",", ":")))
    csv_path.unlink()
    print(prefix, qc, exported, flush=True)


def support(year):
    counts = np.fromfile(GRID / f"{year}.counts", dtype="<u4")
    source = registry(year)
    slots = np.fromfile(GRID / f"{year}.keys", dtype="<u4")
    row = np.repeat(np.arange(len(source), dtype="<u4"), counts)
    base = np.datetime64(f"{year}-01-01", "D").astype(int)
    a = (source["start"] + base).astype("int32")
    b = (source["end"] + base).astype("int32")
    return pa.table(
        dict(
            cell=slots,
            event=source["id"][row],
            first_day=pa.array(a[row], type=pa.date32()),
            last_day=pa.array(b[row], type=pa.date32()),
            ordinal=np.arange(len(row), dtype="<u4"),
        )
    )


def inputs(year):
    archives = sorted(MIRROR.glob(f"*_{year}_all_countries.zip"))
    with (MIRROR.parent / "firms.csv").open() as f:
        required = sorted(
            r["filename"]
            for r in csv.DictReader(f)
            if r["filename"].endswith(f"_{year}_all_countries.zip")
        )
    if not required or [file.name for file in archives] != required:
        raise ValueError(f"Incomplete sources for {year}")
    result = []
    for path in archives:
        convert(path)
        result.append(str(RAW_TABLES / (path.name.split("_all")[0] + ".parquet")))
    return result


def link(year):
    HEAT.mkdir(parents=True, exist_ok=True)
    path = HEAT / f"{year}.parquet"
    tmp = path.with_suffix(".partial")
    files = inputs(year)
    last = registry(year)["end"].max()
    days = 365 + int(calendar.isleap(year))
    if last >= days:
        files.extend(inputs(year + 1))
    cells = support(year)
    with connect(str(year)) as db:
        db.register("support", cells)
        db.execute(f"""COPY (
          WITH points AS (
            SELECT *,cast(86400*(21600+floor(240*lat))+(43200+floor(240*lon*cos(radians(lat)))) AS UINTEGER) cell
            FROM read_parquet({files}) WHERE day<=DATE '{year}-01-01' + {int(last)}
          )
          SELECT s.event,s.ordinal AS cell_index,p.day-s.first_day AS day_offset,
                 p.day + to_minutes(cast(p.hhmm//100 * 60+p.hhmm%100 AS INTEGER)) AS acquired_utc,
                 p.lon,p.lat,p.satellite,p.instrument,p.frp,p.confidence,p.scan,p.track,
                 p.bright,p.thermal,p.daynight,p.version
          FROM points p JOIN support s ON p.cell=s.cell AND p.day BETWEEN s.first_day AND s.last_day
          ORDER BY event,acquired_utc,satellite,cell_index,lon,lat,frp,confidence,version,scan,track,bright,thermal,daynight
          ) TO '{tmp}' (FORMAT PARQUET, COMPRESSION zstd, ROW_GROUP_SIZE 65536)""")
        stats = db.execute(f"""SELECT count(*),count(distinct event),count(distinct (event,day_offset)),
            count(distinct (event,acquired_utc,satellite)) FROM read_parquet('{tmp}')""").fetchone()
    tmp.replace(path)
    summary = dict(
        year=year,
        records=stats[0],
        events=stats[1],
        eventDays=stats[2],
        eventTimes=stats[3],
        bytes=path.stat().st_size,
        sha256=digest(path),
    )
    (HEAT / f"{year}.json").write_text(json.dumps(summary, separators=(",", ":")))
    print(summary, flush=True)


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("mode", choices=["prepare", "link"])
    parser.add_argument("years", nargs="+", type=int)
    args = parser.parse_args()
    for year in args.years:
        if args.mode == "prepare":
            inputs(year)
        else:
            link(year)


if __name__ == "__main__":
    main()
