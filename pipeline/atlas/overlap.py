"""Recompute final footprint areas from the archived polygons, before viewer simplification."""

from __future__ import annotations

import hashlib
import json
import sqlite3
import subprocess
import tempfile
from collections import defaultdict
from concurrent.futures import ThreadPoolExecutor
from contextlib import closing
from pathlib import Path

import duckdb
import pyarrow as pa
import pyarrow.parquet as pq
import shapely as sh
from pyproj import Transformer

from pipeline.global_atlas.build import geometry, split_dateline

from .evidence import GIS, SOURCES, crosswalk

CACHE = Path("data/cache/evidence-v2")
PROJECT = Transformer.from_crs(4326, 6933, always_xy=True)
EXAMPLE = "effis-209585"


def sha(file):
    with file.open("rb") as stream:
        return hashlib.file_digest(stream, "sha256").hexdigest()


def archive(year, ids):
    """Read only the original GeoPackage polygons needed for this edition."""
    source = Path(f"data/raw/global-atlas/globfire_{year}.gpkg.gz")
    hashes = {
        s.split()[1]: s.split()[0]
        for s in Path("pipeline/global_atlas/SHA256SUMS").read_text().splitlines()
    }
    if sha(source) != hashes[source.name]:
        raise ValueError(f"GlobFire checksum mismatch {year}")
    target = CACHE / f"world-{year}.parquet"
    if (
        target.exists()
        and set(pq.read_table(target, columns=["event"])["event"].to_pylist()) == ids
    ):
        return
    with tempfile.TemporaryDirectory(dir=CACHE) as folder:
        tmp = Path(folder) / "raw.gpkg"
        with tmp.open("wb") as out:
            subprocess.run(["gzip", "-dc", str(source)], check=True, stdout=out)
        data = []
        with closing(
            sqlite3.connect(f"file:{tmp}?mode=ro&immutable=1", uri=True)
        ) as db:
            keys = ",".join(map(str, sorted(ids)))
            for k, lo, hi, blob in db.execute(
                f"SELECT id,initialdate,finaldate,geom FROM ba WHERE id IN ({keys})"
            ):
                shape = sh.from_wkb(geometry(blob))
                if shape.bounds[2] - shape.bounds[0] > 180:
                    shape = split_dateline(shape)
                data.append(
                    {
                        "event": k,
                        "year": year,
                        "start": lo[:10],
                        "end": hi[:10],
                        "geometry": shape.wkb,
                    }
                )
        if {d["event"] for d in data} != ids or len(data) != len(ids):
            raise ValueError(f"Incomplete event selection {year}")
        pq.write_table(pa.Table.from_pylist(data), target, compression="zstd")
        print(year, len(data), flush=True)


def sample(rows):
    """Fixed pre-outcome quotas. No optical availability or pixel values used."""
    groups = defaultdict(list)
    for src, key, year, event, _, _, iou, strict in rows:
        if year < 2014:
            continue
        group = "strict" if strict else "other_ge50" if iou >= 500000 else "lt50"
        digest = hashlib.sha256(
            f"atlas-v1/{src}/{key}/{year}/{event}".encode()
        ).hexdigest()
        groups[group, src].append((digest, key, year, event, iou))
    for batch in groups.values():
        batch.sort(reverse=True)
    chosen, records, events = [], set(), set()
    for group in ("strict", "other_ge50", "lt50"):
        count = 0
        while count < 100:
            prior = count
            for src in SOURCES:
                pool = groups[group, src]
                while pool and count < 100:
                    _, key, year, event, iou = pool.pop()
                    if key in records or (year, event) in events:
                        continue
                    records.add(key)
                    events.add((year, event))
                    chosen.append(
                        {
                            "group": group,
                            "source": src,
                            "record": key,
                            "year": year,
                            "event": event,
                            "iou": iou,
                        }
                    )
                    count += 1
                    break
            if count == prior:
                raise ValueError(f"Insufficient distinct records in {group}")
    return chosen


def prepare():
    CACHE.mkdir(exist_ok=True, parents=True)
    rows = crosswalk(duckdb.connect())
    chosen = sample(rows)
    if EXAMPLE not in {r["record"] for r in chosen}:
        chosen.append(
            {
                "group": "example",
                "source": "effis",
                "record": EXAMPLE,
                "year": 2022,
                "event": 18871634,
                "iou": 685033,
            }
        )
    (CACHE / "design.json").write_text(json.dumps(chosen, indent=2) + "\n")
    print("Selection", sha(CACHE / "design.json"), flush=True)
    ids = defaultdict(set)
    for _, _, year, event, *_ in rows:
        ids[year].add(event)
    with ThreadPoolExecutor(2) as threads:
        list(threads.map(lambda y: archive(y, ids[y]), sorted(ids, reverse=True)))


def projected(wkb):
    g = sh.transform(sh.from_wkb(wkb), PROJECT.transform, interleaved=False)
    if not g.is_valid:
        g = sh.make_valid(g, method="structure", keep_collapsed=False)
    if g.area <= 0:
        raise ValueError("Degenerate polygon in crosswalk")
    return g


def parts(g, r):
    common = g.intersection(r).area
    combined = g.area + r.area - common
    return (
        common / combined,
        (g.area - common) / 10000,
        (r.area - common) / 10000,
        common / 10000,
    )


def measure():
    db = duckdb.connect()
    db.execute("set threads=3")
    rows = crosswalk(db)
    grouped = defaultdict(list)
    for src, key, year, event, _, _, iou, _ in rows:
        grouped[src].append((key, year, event, iou))
    output = []
    for src, group in grouped.items():
        db.execute(
            "create or replace temp table wanted as select unnest(?) id",
            [sorted({r[0] for r in group})],
        )
        areas = {}
        for key, wkb in db.execute(
            "select id,geometry from read_parquet(?) semi join wanted using(id)",
            [str(GIS / f"{src}.parquet")],
        ).fetchall():
            areas[key] = projected(wkb)
        world = {}
        for key, year, event, iou in sorted(group, key=lambda r: r[1]):
            if year not in world:
                world = {
                    year: {
                        e: w
                        for e, w in db.execute(
                            "select event, geometry from read_parquet(?)",
                            [str(CACHE / f"world-{year}.parquet")],
                        ).fetchall()
                    }
                }
            score, gf, regional, common = parts(
                projected(world[year][event]), areas[key]
            )
            if abs(score - iou / 1e6) > 0.00000051 or min(gf, regional, common) < -1e-6:
                raise ValueError((src, key, year, event, iou, score))
            output.append(
                {
                    "source": src,
                    "record": key,
                    "year": year,
                    "event": event,
                    "iou": iou,
                    "only_world": max(0, gf),
                    "only_regional": max(0, regional),
                    "common": common,
                }
            )
        print(src, len(group), flush=True)
    pq.write_table(
        pa.Table.from_pylist(output), CACHE / "areas.parquet", compression="zstd"
    )


if __name__ == "__main__":
    prepare()
    measure()
