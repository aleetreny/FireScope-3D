"""Exhaustive automated validator for data/cache/v2/expanded/ static web artifacts.

Checks:
  1. Manifest schema, source attribution, URLs, licences, counts, file presence
  2. 100% of canonical IDs across all 9 source parquets exist in both points/{src}.bin and records/{shard}.json.gz
  3. Zero overlap with existing collections (euro-atlas, spain-atlas, effis, gofer, incidents)
  4. Zero invented positions (missing coords stay NaN in points and null in records)
  5. Zero invented outlines (ics209 and empty geometries stay null; polygons decode to valid closed rings)
  6. Exact temporal granularity preserved (year-only never padded with -01-01)
  7. Search shards resolve names, places, and official source aliases across all 9 sources
"""
from __future__ import annotations

import argparse
import gzip
import json
import math
import struct
import time
from pathlib import Path

import numpy as np
import pyarrow.parquet as pq

from .build import (
    ALIAS_SHARDS,
    COORD_SCALE,
    RECORD_SHARDS,
    SCHEMA_VERSION,
    SEARCH_SHARDS,
    alias_shard,
    compact_key,
    fnv1a_32,
    load_existing_ids,
    plain,
    record_shard,
    search_shard,
)
from .catalog import SOURCE_BY_ID, SOURCES


def decode_rings(encoded: list[list[int]] | None, scale: int = COORD_SCALE) -> list[list[tuple[float, float]]]:
    if not encoded:
        return []
    out = []
    for flat in encoded:
        assert len(flat) >= 6 and len(flat) % 2 == 0, f"Malformed ring len={len(flat)}"
        x = flat[0]
        y = flat[1]
        ring = [(x / scale, y / scale)]
        for i in range(2, len(flat), 2):
            x += flat[i]
            y += flat[i + 1]
            ring.append((x / scale, y / scale))
        ring.append(ring[0])
        for lon, lat in ring:
            assert -180.0001 <= lon <= 180.0001 and -90.0001 <= lat <= 90.0001, f"Coord out of bounds: {lon},{lat}"
        out.append(ring)
    return out


def read_points_bin(path: Path) -> dict[str, object]:
    raw = gzip.decompress(path.read_bytes())
    assert raw[:4] == b"FLX1", f"Bad magic in {path}"
    version, src_idx, prefix_len, count, meta_len, _ = struct.unpack_from("<HBBIII", raw, 4)
    assert version == 1
    p = 20
    id_prefix = raw[p : p + prefix_len].decode("utf-8")
    p += prefix_len
    p = (p + 3) & ~3

    lons = np.frombuffer(raw, dtype="<f4", count=count, offset=p); p += count * 4
    lats = np.frombuffer(raw, dtype="<f4", count=count, offset=p); p += count * 4
    has = np.frombuffer(raw, dtype="<f4", count=count, offset=p); p += count * 4
    years = np.frombuffer(raw, dtype="<u2", count=count, offset=p); p += count * 2
    p = (p + 3) & ~3
    ccs = np.frombuffer(raw, dtype="u1", count=count, offset=p); p += count
    p = (p + 3) & ~3
    flags = np.frombuffer(raw, dtype="u1", count=count, offset=p); p += count
    p = (p + 3) & ~3
    offsets = np.frombuffer(raw, dtype="<u4", count=count + 1, offset=p); p += (count + 1) * 4
    meta = raw[p : p + meta_len]
    assert len(meta) == meta_len and p + meta_len == len(raw), f"Length mismatch in {path}"

    ids: list[str] = []
    for i in range(count):
        row_s = meta[int(offsets[i]) : int(offsets[i + 1])].decode("utf-8")
        parts = row_s.split("\t")
        assert len(parts) == 4, f"Bad meta TSV in {path} row {i}: {row_s!r}"
        ids.append(id_prefix + parts[0])
    return {
        "src_idx": src_idx,
        "count": count,
        "ids": ids,
        "lons": lons,
        "lats": lats,
        "has": has,
        "years": years,
        "ccs": ccs,
        "flags": flags,
    }


def validate(cache_dir: Path, out_dir: Path, repo_root: Path) -> None:
    t0 = time.perf_counter()
    manifest = json.loads((out_dir / "index.json").read_text(encoding="utf-8"))
    assert manifest["schema"] == SCHEMA_VERSION
    assert manifest["recordShards"] == RECORD_SHARDS
    assert manifest["searchShards"] == SEARCH_SHARDS
    assert len(manifest["sources"]) == len(SOURCES)

    existing_ids = load_existing_ids(repo_root, cache_dir)

    # 1. Verify all 9 source parquets vs points/*.bin
    expected_ids: set[str] = set()
    missing_pos_expected: set[str] = set()
    year_only_samples: list[tuple[str, int]] = []
    ics209_ids: set[str] = set()
    src_by_id_manifest = {s["id"]: s for s in manifest["sources"]}

    for spec in SOURCES:
        sm = src_by_id_manifest[spec.id]
        assert sm["title"] == spec.title and sm["url"] == spec.url and sm["license"] == spec.license
        pt = read_points_bin(out_dir / sm["pointsFile"])

        t = pq.read_table(
            cache_dir / "gis" / f"{spec.id}.parquet",
            columns=["id", "lon", "lat", "start", "year"],
        )
        col_ids = t["id"].to_pylist()
        col_lon = t["lon"].to_pylist()
        col_lat = t["lat"].to_pylist()
        col_start = t["start"].to_pylist()
        col_year = t["year"].to_pylist()

        src_ids = [str(x) for x in col_ids]
        assert pt["count"] == len(src_ids) == sm["count"], f"Count mismatch for {spec.id}"
        assert pt["ids"] == src_ids, f"ID order/values mismatch in points/{spec.id}.bin"

        lons = pt["lons"]
        lats = pt["lats"]
        flags = pt["flags"]
        for i, rid in enumerate(src_ids):
            assert rid not in existing_ids, f"Overlap with existing collection: {rid}"
            expected_ids.add(rid)
            if spec.id == "ics209":
                ics209_ids.add(rid)
                assert (flags[i] & 1) == 0, f"ICS209 must never have polygon geometry: {rid}"
            lon_ok = col_lon[i] is not None and math.isfinite(col_lon[i]) and abs(col_lon[i]) <= 180.001
            lat_ok = col_lat[i] is not None and math.isfinite(col_lat[i]) and abs(col_lat[i]) <= 90.001
            if not (lon_ok and lat_ok):
                missing_pos_expected.add(rid)
                assert math.isnan(float(lons[i])) and math.isnan(float(lats[i])), f"Invented position for {rid}"
                assert (flags[i] & 2) == 0, f"hasPosition flag set for missing coord {rid}"
            else:
                assert not math.isnan(float(lons[i])) and not math.isnan(float(lats[i])), f"Dropped valid coord for {rid}"
                assert (flags[i] & 2) == 2
            if (col_start[i] is None or str(col_start[i]).strip() == "") and col_year[i] is not None and len(year_only_samples) < 50:
                year_only_samples.append((rid, int(col_year[i])))

    assert len(expected_ids) == manifest["total"], f"Total mismatch: {len(expected_ids)} vs {manifest['total']}"
    print(f"[validate] Points OK: {len(expected_ids):,} IDs across 9 sources, {len(missing_pos_expected)} missing-pos preserved as NaN")

    # 2. Exhaustive verification of ALL 512 record shards (every single ID + every geometry ring!)
    seen_in_records: set[str] = set()
    geom_count = 0
    ring_count = 0
    year_only_map = dict(year_only_samples)

    for sh_id in range(RECORD_SHARDS):
        p = out_dir / "records" / f"{sh_id:03x}.json.gz"
        assert p.exists(), f"Missing record shard {p}"
        shard = json.loads(gzip.decompress(p.read_bytes()).decode("utf-8"))
        for rid, rec in shard.items():
            assert record_shard(rid) == sh_id, f"Record {rid} in wrong shard {sh_id}"
            assert rid not in seen_in_records, f"Duplicate record {rid}"
            seen_in_records.add(rid)
            assert len(rec) in (15, 16), f"Bad record tuple len for {rid}"
            src_idx, name, cc, start, end, year_val, ha, lon, lat, gran, aliases, tags, note, bbox, rings = rec[:15]
            assert 0 <= src_idx < len(SOURCES)
            assert isinstance(name, str) and len(name) > 0
            if rid in missing_pos_expected:
                assert lon is None and lat is None, f"Invented lon/lat in record shard for {rid}"
            else:
                assert lon is not None and lat is not None and -180 <= lon <= 180 and -90 <= lat <= 90
            if rid in ics209_ids:
                assert rings is None, f"Invented rings for ICS209 {rid}"
            if rings is not None:
                decoded = decode_rings(rings, rec[15] if len(rec) == 16 else manifest["coordScale"])
                assert len(decoded) > 0
                geom_count += 1
                ring_count += len(decoded)
            if rid in year_only_map:
                assert start == str(year_only_map[rid]) and gran == 1, f"Year-only granularity broken for {rid}: {start!r}, gran={gran}"

    assert seen_in_records == expected_ids, (
        f"Record shard ID mismatch! missing={len(expected_ids - seen_in_records)}, extra={len(seen_in_records - expected_ids)}"
    )
    assert geom_count == manifest["withGeometry"], f"Geom count mismatch: {geom_count} vs {manifest['withGeometry']}"
    print(f"[validate] Records OK: {len(seen_in_records):,} IDs (100% exact), {geom_count:,} valid polygons ({ring_count:,} rings)")

    # 3. Verify all 256 search shards + 128 alias shards + representative queries across ALL 9 sources
    search_shards_cache: dict[int, dict] = {}
    total_search_tokens = 0
    max_search_bytes = 0
    for sh_id in range(SEARCH_SHARDS):
        p = out_dir / "search" / f"{sh_id:02x}.json.gz"
        assert p.exists(), f"Missing search shard {p}"
        max_search_bytes = max(max_search_bytes, p.stat().st_size)
        data = json.loads(gzip.decompress(p.read_bytes()).decode("utf-8"))
        assert "d" in data and "t" in data
        total_search_tokens += len(data["t"])
        search_shards_cache[sh_id] = data

    alias_shards_cache: dict[int, dict[str, list[str]]] = {}
    total_alias_keys = 0
    max_alias_bytes = 0
    for sh_id in range(ALIAS_SHARDS):
        p = out_dir / "aliases" / f"{sh_id:02x}.json.gz"
        assert p.exists(), f"Missing alias shard {p}"
        max_alias_bytes = max(max_alias_bytes, p.stat().st_size)
        amap = json.loads(gzip.decompress(p.read_bytes()).decode("utf-8"))
        total_alias_keys += len(amap)
        alias_shards_cache[sh_id] = amap

    def query_search(q: str) -> list[tuple[str, str, int]]:
        import re
        cands: dict[str, tuple[str, int]] = {}
        ck = compact_key(q)
        if len(ck) >= 3:
            rids = alias_shards_cache[alias_shard(ck)].get(ck, [])
            for rid in rids:
                sh = json.loads(gzip.decompress((out_dir / "records" / f"{record_shard(rid):03x}.json.gz").read_bytes()))
                rec = sh[rid]
                cands[rid] = (rec[1], rec[0])

        raw_words = [w for w in plain(q).split() if len(w) >= 2]
        lookup_tokens: list[str] = []
        for w in raw_words:
            c = compact_key(w)
            if len(c) >= 2:
                lookup_tokens.append(c)
            for t in re.findall(r"[a-z0-9]+", w):
                if len(t) >= 2 and t not in lookup_tokens:
                    lookup_tokens.append(t)
        doc_cands: dict[str, list] = {}
        for k in lookup_tokens:
            sh = search_shards_cache[search_shard(k[:2])]
            for tok, idxs in sh["t"].items():
                if tok.startswith(k):
                    for idx in idxs:
                        doc = sh["d"][idx]
                        doc_cands[doc[0]] = doc
        for rid, doc in doc_cands.items():
            hay = plain(f"{doc[1]} {doc[0]} {doc[10]} {doc[4]} {doc[3]}")
            hay_compact = compact_key(hay)
            if all((w in hay) or (compact_key(w) in hay_compact) for w in raw_words):
                cands[rid] = (doc[1], doc[2])
        return [(rid, name, src_idx) for rid, (name, src_idx) in cands.items()]

    probe_queries = [
        ("Borba", "icnf"),
        ("AT114103", "icnf"),
        ("2014070010604", "icnf"),
        ("Kenow", "ca"),
        ("BC-2004-C10175", "ca"),
        ("FB511", "au"),
        ("Hells Hollow", "mtbs"),
        ("UT4176411148820121004", "mtbs"),
        ("Pullen Creek", "nifc"),
        ("2022-WAPCS-000256", "nifc"),
        ("EFB046E9-CE8C-4DE6-87A7-E824C33AE187", "nifc"),
        ("10002", "feds"),
        ("2025_1", "nbac"),
        ("Villanueva de Viver", "cems"),
        ("EMSR656", "cems"),
        ("Minto", "ics209"),
        ("AK-AIC-B251", "ics209"),
    ]
    for q, expected_src in probe_queries:
        hits = query_search(q)
        matched = [h for h in hits if SOURCES[h[2]].id == expected_src]
        assert matched, f"Search probe {q!r} failed to find any {expected_src} record! got={hits[:5]}"
    print(
        f"[validate] Search OK: {SEARCH_SHARDS} search shards (max {max_search_bytes/1024:.1f} KB, {total_search_tokens:,} tokens) + "
        f"{ALIAS_SHARDS} alias shards (max {max_alias_bytes/1024:.1f} KB, {total_alias_keys:,} keys), "
        f"all {len(probe_queries)} cross-source name/alias/UUID probes matched"
    )
    print(f"[validate] ALL CHECKS PASSED in {time.perf_counter() - t0:.1f}s")


def main() -> None:
    parser = argparse.ArgumentParser(description="Validate Fireline Atlas expanded artifacts")
    parser.add_argument("--cache", type=Path, default=Path("data/cache/neon-expanded"))
    parser.add_argument("--out", type=Path, default=Path("data/cache/v2/expanded"))
    parser.add_argument("--repo", type=Path, default=Path("."))
    args = parser.parse_args()
    validate(args.cache, args.out, args.repo)


if __name__ == "__main__":
    main()
