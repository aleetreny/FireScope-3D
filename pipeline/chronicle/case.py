"""Export any one global event for a GIS or spreadsheet. No raw source mirror required."""

import argparse
import csv
import json
import subprocess
from collections import defaultdict
from datetime import date, timedelta
from io import StringIO
from pathlib import Path
from zipfile import ZipFile

import numpy as np
import pyarrow.parquet as pq
from rasterio.io import MemoryFile
from rasterio.transform import from_origin

from .acquire import OUT, ROOT, digest
from .codec import (
    PLATFORMS,
    checked,
    date_grid,
    points,
    quality_grid,
    read,
    select,
    thermal_days,
)
from .grid import YEARS, positions, seam_cells
from .publish import encode, member
from .validate import INDEX, SITE

BASE = json.loads((ROOT / "infra/data-base.json").read_bytes())["base"] + "atlas/"
METRES = np.pi * 6371007.181 / 43200


def download(url, file, checksum=None):
    file.parent.mkdir(exist_ok=True, parents=True)
    tmp = file.with_suffix(file.suffix + ".part")
    subprocess.run(["curl", "-fsSL", "--retry", "3", "-o", str(tmp), url], check=True)
    if checksum and digest(tmp) != checksum:
        raise ValueError("Download failed checksum")
    tmp.replace(file)
    return file


def asset(year, folder, sha):
    key = f"{folder}/{year}.bin"
    for file in (OUT / "native" / key, SITE / key, OUT / "public" / key):
        if file.exists():
            raw = file.read_bytes()
            if folder == "points":
                raw = points(raw).tobytes()
            if digest_bytes(raw) == sha:
                return raw
    file = download(BASE + key, OUT / "public" / key)
    raw = file.read_bytes()
    return checked(points(raw).tobytes() if folder == "points" else raw, sha)


def digest_bytes(data):
    from hashlib import sha256

    return sha256(data).hexdigest()


def quality(index, annual, n, counts, i, dates):
    year = annual["year"]
    file = OUT / "native/flags" / f"{year}.bin"
    expected = annual["flags"]["sha256"]
    if not file.exists() or digest(file) != expected:
        download(index["download"] + f"qa-{year}.bin", file, expected)
    sizes, uncertainty, bits = quality_grid(checked(file.read_bytes(), expected), n)
    if not np.array_equal(sizes, counts):
        raise ValueError("Native date and quality grid sizes disagree")
    u, q = select(sizes, uncertainty, i), select(sizes, bits, i)
    if not (np.array_equal(u != 255, dates < 254) and np.array_equal(q != 255, dates < 254)):
        raise ValueError("Missing native quality data")
    return u, q


def decode_cells(data, n, index, year, event):
    # Seek to one FLA1 geometry without processing the vertices of other events.
    buf = read(data, b"FLA1", n)
    pos = 0

    def var():
        nonlocal pos
        value = 0
        for shift in range(0, 35, 7):
            u = buf[pos]
            pos += 1
            value |= (u & 127) << shift
            if u < 128:
                return value
        raise ValueError("Invalid varint")

    def signed(u):
        return (u >> 1) ^ -(u & 1)

    pairs = defaultdict(list)
    for ordinal in range(index + 1):
        rings = var()
        if rings == 0:
            length = var()
            pos += length
            if ordinal == index:
                entries = json.loads((ROOT / "data/processed/dateline.json").read_bytes())[str(year)]
                return seam_cells(next(r for r in entries if int(r["id"]) == event))
            continue
        x = y = 0
        for _ in range(rings):
            x += signed(var())
            y += signed(var())
            edges = (var() & ~1) + 4
            if ordinal == index:
                a, b = x, y
                for k in range(edges):
                    d = (buf[pos + k // 4] >> (2 * (k % 4))) & 3
                    if d == 1 or d == 3:
                        z = b + (1 if d == 1 else -1)
                        pairs[min(b, z)].append(a)
                        b = z
                    else:
                        a += 1 if d == 0 else -1
                if (a, b) != (x, y):
                    raise ValueError("Open perimeter")
            pos += (edges + 3) // 4
    keys = []
    for y, xs in sorted(pairs.items()):
        xs.sort()
        if len(xs) % 2:
            raise ValueError("Unpaired crossing")
        for a, b in zip(xs[::2], xs[1::2]):
            keys.extend((y + 21600) * 86400 + x + 43200 for x in range(a, b))
    return np.asarray(keys, dtype="<u4")


def minute(v):
    return f"{v // 60:02}:{v % 60:02}"


def calendar_rows(first, days, dates, signals):
    mapped = np.bincount(dates[dates < 254], minlength=days)
    hot = {int(s["day"]): s for s in signals}
    if len(mapped) != days or len(hot) != len(signals) or any(k >= days for k in hot):
        raise ValueError("Date outside this event")
    for d, acc in enumerate(mapped.cumsum()):
        h = hot.get(d)
        yield dict(
            utc_day=(first + timedelta(days=d)).isoformat(),
            day_offset=d,
            dated_cells=int(mapped[d]),
            cumulative_dated_cells=int(acc),
            share_of_final_cells=round(float(acc) / len(dates), 6),
            matched_detections=int(h["count"]) if h is not None else 0,
            first_utc=minute(int(h["first"])) if h is not None else None,
            last_utc=minute(int(h["last"])) if h is not None else None,
            platforms="|".join(v for k, v in PLATFORMS.items() if k & int(h["platforms"]))
            if h is not None
            else None,
            peak_pixel_mw_rounded=int(h["peak"]) if h is not None and h["peak"] < 65535 else None,
        )


def csv_bytes(rows, columns):
    out = StringIO()
    writer = csv.DictWriter(out, fieldnames=columns, lineterminator="\n")
    writer.writeheader()
    writer.writerows(rows)
    return out.getvalue().encode()


def feature(lon, lat, props):
    return dict(
        type="Feature",
        geometry=dict(type="Point", coordinates=[float(lon), float(lat)]),
        properties=props,
    )


def features(points):
    return b'{"type":"FeatureCollection","features":[' + b",".join(map(encode, points)) + b"]}"


def image(keys, dates, first):
    x = (keys % 86400).astype(int) - 43200
    y = (keys // 86400).astype(int) - 21600
    w, h = int(np.ptp(x)) + 1, int(np.ptp(y)) + 1
    # Avoid a near-global raster over the date line. The accompanying point layer
    # includes each cell in all cases and is independent of the image extent.
    if w > 43200 or w * h > 30000000:
        return None
    grid = np.full((h, w), 65535, dtype="<u2")
    grid[y.max() - y, x - x.min()] = dates
    with MemoryFile() as f:
        with f.open(
            driver="GTiff",
            width=w,
            height=h,
            count=1,
            dtype="uint16",
            nodata=65535,
            crs="+proj=sinu +R=6371007.181 +units=m +no_defs",
            transform=from_origin(x.min() * METRES, (y.max() + 1) * METRES, METRES, METRES),
            compress="deflate",
        ) as ds:
            ds.write(grid, 1)
            ds.update_tags(
                start_date=first.isoformat(),
                day_254="conflicting",
                day_255="unresolved",
                units="estimated calendar days after start_date",
                product="GlobFire x MCD64A1.061 native sinusoidal",
            )
        return f.read()


def supporting_rows(index, name, member_name):
    file = OUT / (name + ".zip")
    if not file.exists():
        download(index["thermalDownload"] + file.name, file, index[name]["sha256"])
    if digest(file) != index[name]["sha256"]:
        raise ValueError("Evidence file mismatch")
    with ZipFile(file) as src:
        yield from csv.DictReader(StringIO(src.read(member_name).decode()))


def enrich(index, archive, year, event, records, meta):
    # Count each detection as a link, and expose alternative event assignments.
    token = f"{year}/{event}"
    alternatives = [
        r for r in supporting_rows(index, "quality", "shared.csv") if token in r["events"].split("|")
    ]
    overlap = [
        r
        for r in supporting_rows(index, "overlap", "pairs.csv")
        if r["year"] == str(year) and r["event"] == str(event)
    ]
    names = {r["effis"] for r in overlap}
    if names:
        for item in supporting_rows(index, "overlap", "effis.csv"):
            if item["effis"] in names:
                for r in overlap:
                    if r["effis"] == item["effis"]:
                        r.update({k: item[k] for k in ["commune", "province", "country"]})
    meta.update(
        shared_measurements=len(alternatives),
        candidate_effis_pairs=len(overlap),
        shared_note="Shared measurements can also be attributed to another event. Count once in global totals.",
        overlap_note="EFFIS candidates have intersecting areas and date windows within seven days. Identity is unconfirmed.",
    )
    grouped = {}
    for r in records:
        r["low_confidence"] = (
            r["confidence"] == "l" if r["instrument"] == "VIIRS" else int(r["confidence"]) < 30
        )
        d = r["acquired_utc"][:10]
        key = d, r["satellite"]
        t = grouped.setdefault(
            key,
            dict(
                utc_day=d,
                satellite=r["satellite"],
                instrument=r["instrument"],
                count=0,
                low_confidence=0,
                negative_frp=0,
                first_utc=r["acquired_utc"],
                last_utc=r["acquired_utc"],
                peak_pixel_mw=None,
            ),
        )
        t["count"] += 1
        t["low_confidence"] += int(r["low_confidence"])
        t["negative_frp"] += int(not r["valid_frp"])
        t["last_utc"] = max(t["last_utc"], r["acquired_utc"])
        if r["valid_frp"] and (t["peak_pixel_mw"] is None or r["frp"] > t["peak_pixel_mw"]):
            t["peak_pixel_mw"] = r["frp"]
    for name, rows in [
        ("shared", alternatives),
        ("effis_candidates", overlap),
        ("by_satellite", [grouped[k] for k in sorted(grouped)]),
    ]:
        if rows:
            member(archive, name + ".csv", csv_bytes(rows, rows[0].keys()), True)
    if overlap:
        meta["sources"].append(
            "EFFIS/WILDFIRE Database © European Union, EC JRC, CC BY 4.0. Derived overlap. https://forest-fire.emergency.copernicus.eu/about-effis/data-license"
        )


def alternatives(year, event, keys, dates, first, days):
    source = OUT / "candidate-evidence/candidate-evidence.parquet"
    info = json.loads((ROOT / "data/processed/modis-audit/candidate-evidence.json").read_bytes())
    url = "https://github.com/aleetreny/fireline-atlas/releases/download/atlas-date-support-v1/"
    if not source.exists():
        download(url + source.name, source, info["sha256"])
    if digest(source) != info["sha256"]:
        raise ValueError("Candidate date register differs from the release")
    rows = pq.read_table(source, filters=[("start_year", "=", year), ("event", "=", event)])
    expected = set(np.flatnonzero(dates == 254).tolist())
    unique = {}
    records = rows.to_pylist()
    for r in records:
        i = r["ordinal"]
        if i not in expected or r["grid_key"] != int(keys[i]):
            raise ValueError("Unexpected candidate cell")
        d = r["candidate_date"]
        if not 0 <= (d - first).days < days:
            raise ValueError("Candidate date outside event")
        unique.setdefault(i, set()).add(d)
        for field in ["first_utc", "last_utc"]:
            if r[field] is not None:
                r[field] = r[field].isoformat(timespec="minutes") + "Z"
    if unique.keys() != expected or any(
        len(unique[r["ordinal"]]) != r["candidate_count"] or r["candidate_count"] < 2 for r in records
    ):
        raise ValueError("Incomplete alternatives for event")
    return csv_bytes(records, rows.column_names), len(records)


def export(year, event, output, observations=False, candidates=False):
    index = json.loads(INDEX.read_bytes())
    r = next(r for r in index["years"] if r["year"] == year)
    registry = points(asset(year, "points", r["pointsSHA256"]))
    match = np.flatnonzero(registry["id"] == event)
    if len(match) != 1:
        raise ValueError("Unknown event in annual register")
    i = int(match[0])
    row = registry[i]
    n = len(registry)
    first = date(year, 1, 1) + timedelta(days=int(row["start"]))
    days = int(row["end"]) - int(row["start"]) + 1
    a, all_dates = date_grid(asset(year, "days", r["days"]["sha256"]), n)
    dates = select(a, all_dates, i)
    uncertainty, qa = quality(index, r, n, a, i, dates)
    keys = decode_cells(asset(year, "shapes", r["shapesSHA256"]), n, i, year, event)
    if len(keys) != len(dates):
        raise ValueError("Perimeter and dates have different cell counts")
    signals = select(*thermal_days(asset(year, "signals", r["signals"]["sha256"]), n), i)
    daily = list(calendar_rows(first, days, dates, signals))
    for k, day in enumerate(daily):
        mask = dates == k
        day["median_uncertainty_days"] = float(np.median(uncertainty[mask])) if mask.any() else None
        day["shortened_cells"] = int(np.count_nonzero(qa[mask] & 4))
        day["context_relabeled_cells"] = int(np.count_nonzero(qa[mask] & 8))
    lon, lat = positions(keys)
    cells = (
        feature(
            x,
            y,
            dict(
                ordinal=j,
                grid_key=int(k),
                estimated_day=daily[d]["utc_day"] if d < 254 else None,
                uncertainty_days=int(uncertainty[j]) if d < 254 else None,
                qa=int(qa[j]) if d < 254 else None,
                status="dated" if d < 254 else "conflict" if d == 254 else "unresolved",
            ),
        )
        for j, (x, y, k, d) in enumerate(zip(lon, lat, keys, dates))
    )
    meta = dict(
        year=year,
        event=event,
        source_area_ha=int(row["ha"]),
        start=daily[0]["utc_day"],
        end=daily[-1]["utc_day"],
        cells=len(keys),
        dated=int((dates < 254).sum()),
        conflicting=int((dates == 254).sum()),
        unresolved=int((dates == 255).sum()),
        distinct_dates=len(set(dates[dates < 254])),
        matches=int(signals["count"].sum()),
        with_individual_detections=observations,
        release=index["release"],
        manifest=index["download"] + "index.json",
        sources=[
            "European Commission JRC GWIS GlobFire",
            "NASA MODIS MCD64A1 C6.1 via UMD",
            "NASA FIRMS MODIS and VIIRS",
        ],
        methods="https://github.com/aleetreny/fireline-atlas/blob/"
        + index["release"]
        + "/docs/CHRONICLE.md",
        interpretation="Retrospective native MODIS grid match. Estimated dates share source data with the final perimeter. Never infer ignition, flame position, exact arrival or forecast skill. Zero matches means no matching samples.",
        quality="MCD64A1.061 Burn Date Uncertainty in days, not a calibrated interval. Raw QA bit 2 means shortened mapping period and bit 3 contextual relabeling. Bits numbered from 0. Dates and QA are null when conflicting or missing.",
        raster="Sinusoidal MODIS cell grid. Days since start, 254 conflict, 255 unresolved, 65535 exterior. Cell points carry the same data.",
        thermal="UTC pixel centres inside event cells and date range. Associations can be ambiguous. FRP in MW per detection. Negative FRP is invalid. Do not sum. Confidence codes differ by instrument.",
    )
    raster = image(keys, dates, first)
    output.parent.mkdir(parents=True, exist_ok=True)
    tmp = output.with_suffix(".part")
    with ZipFile(tmp, "w") as archive:
        member(archive, "daily.csv", csv_bytes(daily, daily[0].keys()), True)
        member(archive, "cells.geojson", features(cells), True)
        if raster is not None:
            member(archive, "days.tif", raster)
        meta["includes_raster"] = raster is not None
        if candidates:
            meta["alternative_dates"] = 0
            if meta["conflicting"]:
                data, total = alternatives(year, event, keys, dates, first, days)
                member(archive, "date-candidates.csv", data, True)
                meta.update(
                    alternative_dates=total,
                    candidate_source="atlas-date-support-v1",
                    candidate_note="All alternative dates retained. Coincident FIRMS pixels do not resolve the date.",
                )
        if observations:
            source = OUT / f"heat/{year}.parquet"
            if not source.exists():
                download(index["thermalDownload"] + source.name, source, r["heat"]["sha256"])
            if digest(source) != r["heat"]["sha256"]:
                raise ValueError("Wrong observation archive")
            found = pq.read_table(source, filters=[("event", "=", event)])
            recs = found.to_pylist()
            if len(recs) != meta["matches"]:
                raise ValueError("Observation count mismatch")
            start = int(a[:i].sum())
            for rec in recs:
                rec["acquired_utc"] = rec["acquired_utc"].isoformat(timespec="minutes") + "Z"
                rec["ordinal"] = rec.pop("cell_index") - start
                if not 0 <= rec["ordinal"] < len(keys):
                    raise ValueError("Invalid referenced cell")
                rec["valid_frp"] = rec["frp"] is not None and rec["frp"] >= 0
            enrich(index, archive, year, event, recs, meta)
            fields = [c for c in found.column_names if c != "cell_index"] + [
                "ordinal",
                "valid_frp",
                "low_confidence",
            ]
            member(archive, "detections.csv", csv_bytes(recs, fields), True)
            member(
                archive,
                "detections.geojson",
                features(feature(r["lon"], r["lat"], r) for r in recs),
                True,
            )
        member(archive, "event.json", json.dumps(meta, indent=2).encode(), True)
    tmp.replace(output)
    return meta


def main():
    p = argparse.ArgumentParser(description=__doc__)
    p.add_argument("year", type=int, choices=YEARS)
    p.add_argument("event", type=int)
    p.add_argument(
        "--detections",
        action="store_true",
        help="Include individual observations. Downloads one annual Parquet file.",
    )
    p.add_argument(
        "--candidates",
        action="store_true",
        help="Include all competing dates and coincident thermal evidence when dates conflict.",
    )
    p.add_argument("--out", type=Path)
    args = p.parse_args()
    out = args.out or OUT / f"event-{args.year}-{args.event}.zip"
    print(export(args.year, args.event, out, args.detections, args.candidates))
    print(out)


if __name__ == "__main__":
    main()
