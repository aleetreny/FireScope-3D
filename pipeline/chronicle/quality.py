"""Audit calendar support, confidence, repeat links and instrument comparability."""

import argparse
import csv
import json
from datetime import date, timedelta

import pyarrow.parquet as pq

from .acquire import OUT
from .grid import YEARS
from .thermal import HEAT, RAW_TABLES, connect

QA = OUT / "quality"


def year_checks(year):
    QA.mkdir(parents=True, exist_ok=True)
    heat = HEAT / f"{year}.parquet"
    target = QA / f"{year}.parquet"
    with connect(f"qa-{year}") as db:
        db.execute(f"""COPY (
           SELECT {year}::SMALLINT year_key,event,satellite,instrument,
             count(*)::UINTEGER AS matches,
             count(distinct day_offset)::USMALLINT AS days,
             min(acquired_utc) first_utc,max(acquired_utc) last_utc,
             max(frp) FILTER(frp>=0) peak_pixel_mw,
             countif(frp<0)::UINTEGER AS negative_frp,
             countif(CASE WHEN instrument='VIIRS' THEN confidence='l'
                   ELSE cast(confidence AS INTEGER)<30 END)::UINTEGER AS low_confidence
           FROM '{heat}' GROUP BY ALL ORDER BY event,satellite
         ) TO '{target}' (FORMAT PARQUET,COMPRESSION zstd)""")
        # Count the exact same measurement across all candidate events, even on
        # opposite sides of New Year's Day. Retain distinct radiances at one point.
        inputs = [heat] if year == 2002 else [HEAT / f"{year - 1}.parquet", heat]
        sources = " UNION ALL ".join(
            f"SELECT {f.stem} season,* FROM '{f}' WHERE year(acquired_utc)={year}" for f in inputs
        )
        shared = QA / f"{year}.csv"
        with shared.open("w") as out:
            writer = csv.writer(out)
            writer.writerow(["utc", "satellite", "lon", "lat", "frp", "links", "events"])
            columns = "acquired_utc,satellite,lon,lat,frp,instrument,confidence,scan,track,bright,thermal,daynight,version"
            for a in [1, 4, 7, 10]:
                db.execute(f"""CREATE OR REPLACE TEMP TABLE subset AS
                  SELECT * FROM ({sources}) WHERE month(acquired_utc) BETWEEN {a} AND {a + 2}""")
                # Restrict the expensive multi-column match to repeated pixel centres.
                data = db.execute(f"""WITH duplicated AS (
                  SELECT acquired_utc,satellite,lon,lat FROM subset GROUP BY ALL HAVING count(*)>1)
                  SELECT {columns},count(*) links,
                  string_agg(season::VARCHAR || '/' || event::VARCHAR,'|' ORDER BY season,event) events
                  FROM subset SEMI JOIN duplicated USING(acquired_utc,satellite,lon,lat)
                  GROUP BY ALL HAVING count(*)>1 ORDER BY ALL""").fetchall()
                writer.writerows([(*row[:5], *row[-2:]) for row in data])
        totals = db.execute(
            f"SELECT sum(matches),sum(low_confidence),sum(negative_frp) FROM '{target}'"
        ).fetchone()
        assert totals[0] == json.loads(heat.with_suffix(".json").read_bytes())["records"]
        assert totals[2] == json.loads((OUT / f"signals/{year}.json").read_bytes())["negativeFRP"]
        print(year, totals, flush=True)


def report():
    from zipfile import ZipFile

    from .case import csv_bytes
    from .publish import encode, member

    calendars = []
    shared = []
    with connect("calendars") as db:
        files = sorted(RAW_TABLES.glob("*.parquet"))
        assert len(files) == 48
        for file in files:
            sensor, y = file.stem.split("_")
            counts = db.execute(
                f"SELECT satellite,day,count(*) FROM '{file}' GROUP BY ALL ORDER BY ALL"
            ).fetchall()
            table = {(s, d): n for s, d, n in counts}
            assert sum(table.values()) == json.loads(file.with_suffix(".json").read_bytes())["unique"]
            for sat in sorted({r[0] for r in counts}):
                d = date(int(y), 1, 1)
                while d.year == int(y):
                    calendars.append(
                        dict(
                            date=d, archive=sensor, satellite=sat, type0_csv_rows=table.get((sat, d), 0)
                        )
                    )
                    d += timedelta(days=1)
    writer = None
    for y in YEARS:
        with (QA / f"{y}.csv").open() as f:
            shared.extend(csv.DictReader(f))
        table = pq.read_table(QA / f"{y}.parquet")
        if writer is None:
            writer = pq.ParquetWriter(OUT / "instruments.parquet", table.schema, compression="zstd")
        writer.write_table(table)
    writer.close()
    stats = dict(
        sharedMeasurements=len(shared),
        extraLinks=sum(int(r["links"]) - 1 for r in shared),
        calendarRows=len(calendars),
        zeroRows=sum(r["type0_csv_rows"] == 0 for r in calendars),
    )
    with ZipFile(OUT / "quality.zip", "w") as z:
        for name, rows in [("archive_days", calendars), ("shared", shared)]:
            member(z, name + ".csv", csv_bytes(rows, rows[0].keys()), True)
        member(z, "summary.json", encode(stats), True)
        member(
            z,
            "README.txt",
            (
                "NASA FIRMS country files. UTC calendar. Archive days count distinct type 0 measurements in files for platforms present that year, including zero-count days before the first data. "
                "A zero is not proof of a satellite outage or absence of fire. Shared lists measurements linked to several GlobFire events after comparing all instrument fields. Each row is one repeated measurement. "
                "The events column lists annual year/id keys. Daily aggregate counts in the atlas include every association."
            ).encode(),
            True,
        )
    (OUT / "quality.json").write_bytes(encode(stats))
    print(stats, flush=True)


if __name__ == "__main__":
    p = argparse.ArgumentParser()
    p.add_argument("years", type=int, nargs="*")
    p.add_argument("--report", action="store_true")
    args = p.parse_args()
    for y in args.years:
        year_checks(y)
    if args.report:
        report()
