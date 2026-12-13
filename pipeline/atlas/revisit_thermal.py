"""FIRMS dates relative to the regional record, including different-year controls."""

from __future__ import annotations

import json
import math
from collections import Counter, defaultdict
from datetime import date, timedelta
from pathlib import Path

import duckdb
import shapely as sh

from pipeline.chronicle.thermal import inputs
from pipeline.effis_export.schema import is_low_confidence

from .revisit import DESIGN, GIS, OUT, frame, geometries, sha

WIDTH = 7
START = date(2002, 1, 1)
END = date(2025, 12, 31)


def roster():
    jobs = [
        dict(r, job=r["record"], reference=r["record"])
        for r in json.loads(DESIGN.read_text())
    ]
    jobs.extend(t for t in frame() if "other" in t["flags"])
    return jobs


def offsets(day):
    if day - timedelta(days=WIDTH) < START or day + timedelta(days=WIDTH) > END:
        return []
    return [(day + timedelta(days=i), i) for i in range(-WIDTH, WIDTH + 1)]


def references(db, jobs):
    out = {}
    for src in sorted({j["source"] for j in jobs}):
        keys = [r["reference"] for r in jobs if r["source"] == src]
        for key, day, properties in db.execute(
            "select id,start,properties from read_parquet(?) where id in (select unnest(?))",
            [str(GIS / f"{src}.parquet"), keys],
        ).fetchall():
            info = json.loads(properties)
            out[key] = {
                "date": day[:10],
                "category": info.get("category"),
                "code": info.get("code") or info.get("effis_id"),
            }
    return out


def select_year(db, sources, rows):
    # Equijoin on date and occupied 1-degree bins. Use exact unsimplified polygons below.
    db.execute(
        "create or replace temp table windows (key varchar, day date, dx int, x int, y int, w double, s double, e double, n double)"
    )
    db.executemany("insert into windows values (?,?,?,?,?,?,?,?,?)", rows)
    return db.execute(
        """
      select w.key,w.dx,h.lon,h.lat,h.instrument,h.confidence
      from read_parquet(?) h join windows w
      on h.day=w.day and floor(h.lon)::int=w.x and floor(h.lat)::int=w.y
      and h.lon between w.w and w.e and h.lat between w.s and w.n
      order by w.key, w.dx
    """,
        [sources],
    ).fetchall()


def run():
    jobs = roster()
    original = geometries(jobs)
    polygons = {}
    queries = defaultdict(list)
    results = {}
    signatures = {}
    with duckdb.connect(config={"threads": 4, "memory_limit": "2GB"}) as db:
        refs = references(db, jobs)
        for t in jobs:
            k = t["job"]
            ref = refs[t["reference"]]
            when = date.fromisoformat(ref["date"])
            windows = offsets(when)
            record = dict(ref, counts=None)
            results[k] = record
            if not windows:
                continue
            poly = sh.intersection(*(sh.from_wkb(wkb) for wkb in original[k]))
            if poly.is_empty or poly.area <= 0:
                raise ValueError(k)
            sh.prepare(poly)
            polygons[k] = poly
            record["counts"] = [[0, 0, 0] for _ in windows]
            w, s, e, n = poly.bounds
            for x in range(math.floor(w), math.floor(e) + 1):
                for y in range(math.floor(s), math.floor(n) + 1):
                    for day, i in windows:
                        queries[day.year].append([k, day, i, x, y, w, s, e, n])
        for y, rows in sorted(queries.items()):
            sources = inputs(y)
            signatures.update({Path(p).name: sha(Path(p)) for p in sources})
            hits = select_year(db, sources, rows)
            print(y, len(hits), flush=True)
            for key, i, x, y0, instrument, confidence in hits:
                if not sh.intersects_xy(polygons[key], x, y0):
                    continue
                counts = results[key]["counts"][i + WIDTH]
                counts[0 if instrument == "MODIS" else 1] += 1
                counts[2] += int(is_low_confidence(instrument, confidence))
    payload = {"tables": signatures, "records": results}
    text = (
        json.dumps(payload, sort_keys=True, ensure_ascii=False, separators=(",", ":"))
        + "\n"
    )
    dest = OUT / "thermal.json"
    if dest.is_file() and text != dest.read_text():
        raise ValueError("Changed thermal checks")
    dest.write_text(text)
    print(len(results), sha(dest))
    print(
        Counter(
            "missing"
            if o["counts"] is None
            else "hit"
            if sum(m + v for m, v, _ in o["counts"])
            else "empty"
            for o in results.values()
        )
    )


if __name__ == "__main__":
    run()
