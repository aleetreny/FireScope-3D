"""Regenerate the edition-specific supplement without changing the content-addressed atlas.

python -m pipeline.expanded.corrections --gis PATH/v2/gis
By default reproduce the exact committed ID selection. Supply --audit PATH/qa-regions
to select the records afresh from the independent census of the base edition.
"""
from __future__ import annotations

import argparse
import csv
import gzip
import hashlib
import json
import os
from concurrent.futures import ProcessPoolExecutor
from itertools import islice
from pathlib import Path

import numpy as np
import pyarrow.parquet as pq
import pyproj
import shapely as sh

from .catalog import SOURCES
from .geometry import encode, simplify

FRONTEND = Path(__file__).resolve().parents[2] / "frontend"
EDITION = "2026-12-12T15:32:21Z"


def selected(audit, gis):
    if audit is None:
        # The checked-in routing table records the exact ID selection independently
        # of the larger per-feature comparison tables. Never evaluate TypeScript.
        index = FRONTEND / "src/atlas/expanded/correctionIndex.ts"
        wanted = {}
        sources = [s for s in SOURCES if s.has_polygons and s.id_prefix]
        for line in index.read_text().splitlines():
            if not line.startswith("  ["):
                continue
            _, prefix, suffixes = json.loads(line.strip().removesuffix(","))
            for suffix in suffixes.split(" "):
                rid = prefix + suffix
                source = next(s.id for s in sources if rid.startswith(s.id_prefix))
                wanted.setdefault(source, set()).add(rid)
        if not wanted:
            raise ValueError("Missing published outline IDs")
        return wanted
    # All invalid aggregates (includes every invalid individual polygon), omitted
    # footprints, material area/span discrepancies and newly displaced markers.
    wanted = {}
    with (audit / "cases.csv").open() as f:
        for r in csv.DictReader(f):
            if not r["raw_ha"]:
                continue
            if (float(r["valid"]) == 0 or float(r["lost_span_m"]) > 10000
                    or abs(float(r["projected_ratio"] or 1) - 1) > .2
                    or float(r["web_pin_m"] or 0) > float(r["raw_pin_m"] or 0) + 500):
                wanted.setdefault(r["src"], set()).add(r["id"])
    candidates = {}
    for src, ids in wanted.items():
        candidates[src] = set()
        with (audit / f"{src}.geo.csv").open() as f:
            for r in csv.DictReader(f):
                # Small fires can lose most of their footprint under fixed rounding.
                # Screen every area with margin for the equal-area check.
                # Float32 map pins can sit just outside the original boundary.
                # Include near-edge pins displaced by more than one metre as well.
                raw_gap, web_gap = float(r["pin_raw_m"]), float(r["pin_web_m"])
                if (abs(float(r["ratio"] or 1) - 1) > .17
                        or (raw_gap == 0 and web_gap > 0)
                        or (raw_gap <= 2.5 and web_gap > 1)):
                    ids.add(r["id"])
                elif (r["id"] not in ids and float(r["raw_ha"] or 0) >= 95
                      and (float(r["parts"]) > 16 or float(r["parts"]) > float(r["shells"]))):
                    candidates[src].add(r["id"])
    # Reproduce the old 16-part / 99.5% cutoff on census candidates. Even a
    # valid aggregate with nearly perfect total area can omit a large island.
    project = pyproj.Transformer.from_crs(4326, 6933, always_xy=True).transform
    for src, ids in candidates.items():
        for rid, wkb, _, _ in read(gis, {src: ids}):
            parts = sh.get_parts(sh.from_wkb(wkb))
            areas = sh.area(parts)
            order = np.argsort(-areas, kind="stable")
            n = min(16, max(4, np.searchsorted(areas[order].cumsum(), areas.sum() * .995) + 1))
            for i in order[n:]:
                if areas[i] < .00008:
                    break
                if sh.transform(parts[i], project, interleaved=False).area >= 1_000_000:
                    wanted[src].add(rid)
                    break
    return wanted


def process(item):
    rid, wkb, x, y = item
    try:
        src = sh.from_wkb(wkb)
        pin = sh.Point(x, y)
        g, scale = simplify(src, pin)
        row = json.dumps(encode(g, scale), separators=(",", ":")).encode()
        return rid, row
    except Exception as e:
        raise ValueError(f"Failed to correct {rid}") from e


def read(gis, wanted):
    for s, ids in wanted.items():
        for batch in pq.ParquetFile(gis / (s + ".parquet")).iter_batches(
                512, columns=["id", "geometry", "lon", "lat"]):
            for i, rid in enumerate(batch["id"].to_pylist()):
                if rid in ids:
                    yield rid, *(batch[k][i].as_py() for k in ("geometry", "lon", "lat"))


def publish(rows):
    # Only the exact routing table goes into the worker. Group contiguous
    # records for gzip (particularly repeated FEDS observations).
    files = {}
    groups = []
    pending = []
    size = 0

    def flush():
        payload = b"{" + b",".join(json.dumps(k).encode() + b":" + v for k, v in pending) + b"}"
        data = gzip.compress(payload, compresslevel=9, mtime=0)
        key = hashlib.sha256(data).hexdigest()[:16]
        files[key + ".json.gz"] = data
        ids = [k for k, _ in pending]
        prefix = os.path.commonprefix(ids)
        if any(" " in k for k in ids):
            raise ValueError("Unexpected space in a polygon ID")
        groups.append([key, prefix, " ".join(k[len(prefix):] for k in ids)])
        pending.clear()

    for rid, row in rows.items():
        if pending and size + len(row) > 240_000:
            flush()
            size = 0
        pending.append((rid, row))
        size += len(row)
    if pending:
        flush()

    index = ("// Generated by pipeline.expanded.corrections. File hash, ID prefix, ID suffixes.\n"
             f"export const correctionEdition = '{EDITION}'\n"
             "export const correctionGroups = [\n"
             + "".join("  " + json.dumps(group) + ",\n" for group in groups) + "]\n")
    size = sum(map(len, files.values()))
    print(f"{len(rows)} records, {len(files)} groups, {size} bytes + {len(index.encode())} index bytes")
    if size + len(index.encode()) >= 14_000_000:
        raise ValueError("Corrections exceed static budget")
    root = FRONTEND / "public/corrections"
    root.mkdir(parents=True, exist_ok=True)
    for file, data in files.items():
        (root / file).write_bytes(data)
    (FRONTEND / "src/atlas/expanded/correctionIndex.ts").write_text(index)
    for old in root.glob("????????????????.json.gz"):
        if old.name not in files:
            old.unlink()


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--audit", type=Path)
    parser.add_argument("--gis", type=Path, required=True)
    parser.add_argument("--workers", type=int, default=4)
    args = parser.parse_args()
    wanted = selected(args.audit, args.gis)
    print({s: len(ids) for s, ids in wanted.items()}, flush=True)
    rows = {}
    records = read(args.gis, wanted)
    with ProcessPoolExecutor(args.workers) as pool:
        while batch := list(islice(records, 128)):
            rows.update(pool.map(process, batch, chunksize=2))
    if rows.keys() != set.union(*wanted.values()):
        raise ValueError("Missing GeoParquet IDs")
    publish(rows)


if __name__ == "__main__":
    main()
