"""Keep all EFFIS/GlobFire overlap candidates, including many-to-many links."""

import gzip
import shutil
import sqlite3
from collections import Counter
from contextlib import closing
from datetime import date
from tempfile import TemporaryDirectory
from zipfile import ZipFile

import numpy as np
import pyogrio
import shapely as sh
from pyproj import Transformer

from pipeline.global_atlas.build import acquire, geometry
from pipeline.spain_atlas.catalogue import projected

from .acquire import OUT, digest
from .case import csv_bytes
from .grid import YEARS
from .publish import encode, member

PROJECT = Transformer.from_crs(4326, 3035, always_xy=True)
MARGIN = 7
CHECK = "01211e2308df1fdeeb9a292af65551ea68fb8fa7e8e003a822f20681c6bce541"


def search(db, tree, eu, dates, ids, year):
    # Query envelopes first. Only transform geometries that are spatial candidates.
    rows = db.execute("SELECT id,initialdate,finaldate,geom FROM ba")
    count = 0
    while batch := rows.fetchmany(8192):
        count += len(batch)
        gf = sh.from_wkb([geometry(r[3]) for r in batch])
        bounds = sh.bounds(gf)
        take = (
            (bounds[:, 0] < 46)
            & (bounds[:, 1] < 71)
            & (bounds[:, 2] > -30)
            & (bounds[:, 3] > 26)
            & (bounds[:, 2] - bounds[:, 0] < 180)
        )
        if not take.any():
            continue
        subset = np.flatnonzero(take)
        transformed = sh.transform(gf[take], PROJECT.transform, interleaved=False)
        gi, ei = tree.query(transformed)
        for g, e in zip(gi, ei):
            event, start, end, _ = batch[subset[g]]
            first, last = date.fromisoformat(start[:10]), date.fromisoformat(end[:10])
            a, b = dates[e]
            gap = max((first - b).days, (a - last).days, 0)
            poly = eu[e]
            if gap > MARGIN or poly.area < 1:
                continue
            shape = transformed[g]
            if not shape.is_valid:
                shape = sh.make_valid(shape, method="structure", keep_collapsed=False)
            overlap = shape.intersection(poly).area
            if overlap < 1:
                continue
            yield dict(
                effis=str(ids[e]),
                year=year,
                event=event,
                effis_start=a,
                effis_end=b,
                global_start=first,
                global_end=last,
                gap_days=gap,
                overlap_ha=overlap / 1e4,
                effis_share=overlap / poly.area,
                global_share=overlap / shape.area,
                iou=overlap / (poly.area + shape.area - overlap),
            )
    print(year, count, flush=True)


def classify(pairs):
    def passes(r):
        return r["gap_days"] == 0 and r["iou"] >= 0.5

    per_id = Counter(r["effis"] for r in pairs if passes(r))
    per_event = Counter((r["year"], r["event"]) for r in pairs if passes(r))
    for r in pairs:
        r["unique_half_overlap"] = int(
            passes(r) and per_id[r["effis"]] == 1 and per_event[r["year"], r["event"]] == 1
        )
        for k in ("iou", "effis_share", "global_share", "overlap_ha"):
            r[k] = round(r[k], 8)


def main():
    OUT.mkdir(exist_ok=True, parents=True)
    source = OUT.parent / "context/effis_layer.zip"
    if digest(source) != CHECK:
        raise ValueError("EFFIS snapshot mismatch")
    frame = pyogrio.read_dataframe(
        str(source) + "!effis_layer/modis.ba.poly.shp",
        columns=["id", "FIREDATE", "FINALDATE", "COUNTRY", "COMMUNE", "PROVINCE"],
    )
    eu = projected(frame)
    dates = [
        (date.fromisoformat(r.FIREDATE[:10]), date.fromisoformat(r.FINALDATE[:10]))
        for r in frame.itertuples()
    ]
    tree = sh.STRtree(eu)
    ids = frame.id.to_numpy()
    assert len(ids) == len(set(ids)) == 109675
    pairs = []
    for year in reversed(YEARS):
        with TemporaryDirectory(dir=OUT) as temp:
            from pathlib import Path

            file = Path(temp) / "annual.gpkg"
            with gzip.open(acquire(f"globfire_{year}.gpkg.gz")) as src, file.open("wb") as dst:
                shutil.copyfileobj(src, dst, 1024 * 1024)
            with closing(sqlite3.connect(f"{file.as_uri()}?mode=ro", uri=True)) as db:
                pairs.extend(search(db, tree, eu, dates, ids, year))
    classify(pairs)
    pairs.sort(key=lambda r: (r["effis"], -r["iou"], r["year"], r["event"]))
    high = [r for r in pairs if r["unique_half_overlap"]]
    flags = {r["effis"]: r for r in high}
    all_counts = Counter(p["effis"] for p in pairs)
    rows = []
    for r, (first, last) in zip(frame.itertuples(), dates):
        key = str(r.id)
        hit = flags.get(key, {})
        rows.append(
            dict(
                effis=key,
                country=r.COUNTRY,
                commune=r.COMMUNE,
                province=r.PROVINCE,
                effis_start=first,
                effis_end=last,
                candidates=all_counts[key],
                half_overlap_year=hit.get("year"),
                half_overlap_event=hit.get("event"),
                iou=hit.get("iou"),
            )
        )
    stats = dict(
        sourceIDs=len(rows),
        candidates=len(pairs),
        effisWithCandidate=len(all_counts),
        exactCalendar=sum(p["gap_days"] == 0 for p in pairs),
        uniqueHalf=len(high),
        outsideYears=sum(a.year > 2025 or b.year < 2002 for a, b in dates),
    )
    with ZipFile(OUT / "overlap.zip", "w") as z:
        for name, body in [("effis", rows), ("pairs", pairs)]:
            member(z, name + ".csv", csv_bytes(body, body[0].keys()), True)
        member(z, "coverage.json", encode(stats), True)
        member(
            z,
            "README.txt",
            (
                "EFFIS/WILDFIRE Database © European Union, 1995–2026, EC JRC (CC BY 4.0). "
                "Derived by Fireline Atlas with JRC GWIS GlobFire, 2002–2025. Geometric association only. "
                "Pairs have >=1 square metre of shared EPSG:3035 area and date intervals at most 7 days apart. "
                "Unique half overlap requires intersecting dates and IoU >= 0.5 with no other qualifying partner on either side. "
                "Multiple and unmatched records are retained. No confirmed identity, fire attribution or temporal transfer. "
                "https://forest-fire.emergency.copernicus.eu/about-effis/data-license"
            ).encode(),
            True,
        )
    (OUT / "overlap.json").write_bytes(encode(stats))
    print(stats, flush=True)


if __name__ == "__main__":
    main()
