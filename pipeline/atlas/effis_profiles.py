"""Full EFFIS attributes and within-footprint FIRMS samples, separately timed."""

import calendar
import csv
import gzip
import json
from collections import defaultdict
from datetime import date, timedelta
from zipfile import ZIP_STORED, ZipFile, ZipInfo

import numpy as np
import pyogrio
import shapely as sh
from pyproj import Geod

from pipeline.chronicle.thermal import connect, inputs
from pipeline.spain_atlas.catalogue import COVER, projected
from pipeline.spain_atlas.sources import DATA, RAW, digest

CHECK = "01211e2308df1fdeeb9a292af65551ea68fb8fa7e8e003a822f20681c6bce541"
SATELLITES = {"Terra": "T", "Aqua": "A", "N": "N", "N20": "1"}
OUT = DATA / "cache/effis-profiles"
CUTOFF = date(2025, 12, 31)
WGS = Geod(ellps="WGS84")


def sample_year(year, shapes, starts, ends):
    """Seven prior calendar dates and the original mapping interval are disjoint."""
    dest = OUT / f"{year}.csv"
    if dest.exists():
        return
    sources = inputs(year)
    print(year, len(sources), flush=True)
    with connect(f"effis-{year}") as db, dest.with_suffix(".tmp").open("w") as out:
        writer = csv.writer(out, lineterminator="\n")
        for month in range(1, 13):
            first = date(year, month, 1)
            last = first + timedelta(days=calendar.monthrange(year, month)[1] - 1)
            idx = np.flatnonzero((starts <= last.toordinal() + 7) & (ends >= first.toordinal()))
            if not idx.size:
                continue
            sub = shapes[idx]
            tree = sh.STRtree(sub)
            w, s, e, n = sh.total_bounds(sub)
            tab = db.execute(f"""SELECT lon,lat,day,hhmm,satellite,frp,confidence FROM read_parquet({sources})
              WHERE day BETWEEN '{first}' AND '{last}' AND lon BETWEEN {w} AND {e} AND lat BETWEEN {s} AND {n}
              ORDER BY day,hhmm,satellite,lon,lat,frp,confidence""").fetchnumpy()
            pos, hits = tree.query(sh.points(tab["lon"], tab["lat"]), predicate="covered_by")
            for j, row in zip(pos, idx[hits]):
                day = tab["day"][j].astype("datetime64[D]").item()
                if starts[row] - 7 <= day.toordinal() <= ends[row]:
                    writer.writerow(
                        [
                            row,
                            day,
                            int(tab["hhmm"][j]),
                            tab["satellite"][j],
                            round(float(tab["frp"][j]), 3),
                            tab["confidence"][j],
                        ]
                    )
    dest.with_suffix(".tmp").replace(dest)


def daily(rows):
    if not rows:
        return []
    times = defaultdict(list)
    for day, hhmm, satellite, frp, conf in rows:
        times[day].append((hhmm, satellite, frp, conf))
    return [
        [
            day,
            len(t),
            min(r[0] for r in t),
            max(r[0] for r in t),
            "".join(sorted(set(SATELLITES[r[1]] for r in t))),
            max(r[2] for r in t),
        ]
        for day, t in sorted(times.items())
    ]


def dumps(data):
    return json.dumps(data, separators=(",", ":"), ensure_ascii=False, allow_nan=False).encode()


def run():
    OUT.mkdir(exist_ok=True, parents=True)
    path = RAW / "effis.zip"
    if digest(path) != CHECK:
        raise ValueError("Check the source edition")
    d = pyogrio.read_dataframe(f"{path}!effis_layer/modis.ba.poly.shp")
    original = json.loads((DATA / "cache/context/effis/index.json").read_bytes())
    assert d.id.tolist() == [r[0] for r in original] and len(d) == 109675
    start = np.array([date.fromisoformat(t[:10]).toordinal() for t in d.FIREDATE])
    end = np.array([date.fromisoformat(t[:10]).toordinal() for t in d.FINALDATE])
    shape = sh.force_2d(d.geometry.to_numpy())
    invalid = ~sh.is_valid(shape)
    shape[invalid] = sh.make_valid(shape[invalid])
    planar = projected(d)
    valid = sh.area(planar) >= 1
    shape[~valid] = sh.Polygon()
    by_record = defaultdict(list)
    for year in range(2016, 2026):
        sample_year(year, shape, start, end)
        with (OUT / f"{year}.csv").open() as f:
            for i, day, h, sat, frp, confidence in csv.reader(f):
                by_record[int(i)].append((day, int(h), sat, float(frp), confidence))
    summary = defaultdict(int)
    coverage = d[list(COVER)].to_numpy(dtype=float)
    dest = OUT / "profiles"
    dest.mkdir(exist_ok=True)
    with (
        ZipFile(OUT / "effis-profiles.zip", "w") as archive,
        (OUT / "profiles.jsonl").open("wb") as table,
    ):
        for i, row in enumerate(d.itertuples()):
            if i % 300 == 0:
                batch = {}
            entry = original[i]
            assert entry[-1] == i // 300
            total = 0
            prior = 0
            complete = end[i] <= CUTOFF.toordinal() and bool(valid[i])
            seen = daily(by_record.get(i, [])) if complete else []
            for day, n, *_ in seen:
                if day < row.FIREDATE[:10]:
                    prior += n
                else:
                    total += n
            summary["records"] += 1
            summary["completeInterval"] += int(complete)
            summary["linkedInterval"] += int(total > 0)
            summary["linkedPrior"] += int(prior > 0)
            summary["detectionsInterval"] += total
            summary["detectionsPrior"] += prior
            cover = [None if np.isnan(x) else round(float(x), 3) for x in coverage[i]]
            if all(x is None for x in cover):
                summary["missingCover"] += 1
            profile = dict(
                first=row.FIREDATE,
                last=row.FINALDATE,
                updated=row.LASTUPDATE,
                category=row.CLASS,
                areaHa=round(float(planar[i].area) / 10000, 5) if valid[i] else None,
                perimeterM=round(WGS.geometry_length(shape[i]), 1) if valid[i] else None,
                components=int(sh.get_num_geometries(planar[i])) if valid[i] else 0,
                cover=cover,
                naturaPct=round(float(row.PERCNA2K), 5),
                firms=seen if complete else None,
                id=row.id,
            )
            batch[row.id] = profile
            table.write(dumps(profile) + b"\n")
            if i % 300 == 299 or i == len(d) - 1:
                name = f"{i // 300}.json"
                data = gzip.compress(dumps(batch), compresslevel=9, mtime=0)
                (dest / name).write_bytes(data)
                archive.writestr(ZipInfo(name, (2026, 12, 12, 0, 0, 0)), data, compress_type=ZIP_STORED)
    summary.update(
        cover=list(COVER.values()), cutoff=str(CUTOFF), sha256=digest(OUT / "effis-profiles.zip")
    )
    (OUT / "summary.json").write_bytes(dumps(summary) + b"\n")
    print(summary, flush=True)


if __name__ == "__main__":
    run()
