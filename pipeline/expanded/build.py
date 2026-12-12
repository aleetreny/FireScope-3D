"""Build static, on-demand web artifacts for the 9 expanded Fireline Atlas registers.

Input:
  data/cache/neon-expanded/gis/{icnf,ca,au,mtbs,nifc,feds,nbac,cems,ics209}.parquet
  data/cache/neon-expanded/index.parquet (for existing-collection ID verification)

Output (data/cache/v2/expanded/, published at atlas/v2/expanded/):
  index.json                   Manifest, source attribution/licences, shard parameters
  points/{src}.bin             Gzip-compressed FLX1 columnar point + packed UTF-8 table
  records/{000..1ff}.json.gz   512 SHA-256-hashed shards of full records + simplified rings
  search/{00..7f}.json.gz      128 FNV-1a-hashed prefix-2 inverted search shards

Invariants:
  - Excludes any ID belonging to existing collections (euro-atlas, spain-atlas, effis, gofer, incidents)
  - Never fabricates positions (missing coords stay null / NaN) or outlines (point-only stays null)
  - Preserves exact source temporal granularity (timestamp / date / year / unknown)
  - Never merges distinct records by spatial/temporal overlap
  - Deterministic output and reproducible checksums
"""
from __future__ import annotations

import argparse
import gzip
import hashlib
import heapq
import json
import math
import os
import re
import struct
import time
import unicodedata
from collections import defaultdict
from datetime import datetime, timezone
from pathlib import Path
from typing import Any

import numpy as np
import pyarrow.parquet as pq
import shapely as sh

from .catalog import AU_STATE_SHORT, CEMS_COUNTRY_ISO2, SOURCE_BY_ID, SOURCE_INDEX, SOURCES, SourceSpec
from .geometry import encode, simplify

SCHEMA_VERSION = "fireline-expanded/1"
RECORD_SHARDS = 512
SEARCH_SHARDS = 256
ALIAS_SHARDS = 128
COORD_SCALE = 100_000
MAX_POSTINGS_PER_TOKEN = 200
BATCH_SIZE = 4096

YEAR_RE = re.compile(r"^\d{4}$")
DATE_RE = re.compile(r"^\d{4}-\d{2}-\d{2}$")
TOKEN_RE = re.compile(r"[a-z0-9]+")
HEX_UUID_RE = re.compile(r"^[0-9a-f]{32}$")

# Generic words omitted as standalone inverted-index keys (still matched inside multi-word queries)
STOP_TOKENS = frozenset({
    "fire", "wildfire", "burn", "burned", "prescribed", "rx", "bushfire",
    "hazard", "reduction", "unknown", "unnamed", "planned", "unplanned",
    "other", "none", "null", "na", "of", "the", "and", "in", "at", "on",
    "de", "da", "do", "das", "dos", "la", "el", "del", "los", "las",
    "area", "forest", "state", "national", "park", "zone", "unit", "block",
    "wildland", "incident", "complex", "no", "not", "yes", "true", "false",
    "undetermined", "human", "natural", "lightning", "misc", "wf", "fu",
    "pb", "bf", "wf1", "wf2", "act", "nsw", "vic", "qld", "tas", "psc",
    "conus", "borealna", "russiaeast",
})


def plain(s: str) -> str:
    return "".join(
        c for c in unicodedata.normalize("NFD", s) if unicodedata.category(c) != "Mn"
    ).lower()


def record_shard(record_id: str) -> int:
    h = hashlib.sha256(record_id.encode("utf-8")).digest()
    return (h[0] << 1) | (h[1] >> 7)


def fnv1a_32(s: str) -> int:
    h = 0x811C9DC5
    for b in s.encode("utf-8"):
        h ^= b
        h = (h * 0x01000193) & 0xFFFFFFFF
    return h


def search_shard(prefix2: str) -> int:
    return fnv1a_32(prefix2) & (SEARCH_SHARDS - 1)


def alias_shard(compact_alias: str) -> int:
    return fnv1a_32(compact_alias) & (ALIAS_SHARDS - 1)


def compact_key(s: str) -> str:
    return re.sub(r"[^a-z0-9]+", "", plain(s))


def clean_str(v: Any) -> str:
    if v is None:
        return ""
    if isinstance(v, float) and math.isnan(v):
        return ""
    s = str(v).strip()
    if s.lower() in ("nan", "none", "null", "n/a", "n.a."):
        return ""
    return s


def finite_float(v: Any) -> float | None:
    if v is None:
        return None
    try:
        f = float(v)
    except (TypeError, ValueError):
        return None
    return f if math.isfinite(f) else None


def valid_lonlat(lon: float | None, lat: float | None) -> tuple[float, float] | None:
    if lon is None or lat is None:
        return None
    if not (-180.001 <= lon <= 180.001 and -90.001 <= lat <= 90.001):
        return None
    return (max(-180.0, min(180.0, lon)), max(-90.0, min(90.0, lat)))


def simplify_geom(raw_wkb: bytes | None, position: tuple[float, float] | None = None):
    """Share the correction pipeline's topology and precision checks on future exports."""
    if not raw_wkb:
        return None, None, COORD_SCALE
    src = sh.from_wkb(raw_wkb)
    if src.is_empty or not src.area:
        return None, None, COORD_SCALE
    minx, miny, maxx, maxy = src.bounds
    if not (-180 <= minx <= maxx <= 180 and -90 <= miny <= maxy <= 90):
        raise ValueError("Invalid GeoParquet extent")
    # A representative point is only used to rank parts when no marker
    # exists. Neither FLX1 nor the record gets a synthetic position.
    pin = sh.Point(*position) if position else src.representative_point()
    scale, polygons = encode(*simplify(src, pin))
    rings = [ring for polygon in polygons for ring in polygon]
    return rings, [round(x, 5) for x in src.bounds], scale


def load_existing_ids(repo_root: Path, cache_dir: Path) -> set[str]:
    existing: set[str] = {"ourense", "larouco-2025-08", "pinhao-2019-03-01"}
    idx_path = cache_dir / "index.parquet"
    if idx_path.exists():
        t = pq.read_table(idx_path, columns=["id", "source"])
        ids = t["id"].to_pylist()
        srcs = t["source"].to_pylist()
        for rid, src in zip(ids, srcs):
            if src not in SOURCE_BY_ID and rid:
                existing.add(str(rid))
    for rel in ("data/processed/euro-atlas/index.json", "data/processed/spain-atlas/index.json"):
        p = repo_root / rel
        if p.exists():
            for row in json.loads(p.read_text(encoding="utf-8")):
                if row.get("id"):
                    existing.add(str(row["id"]))
    aliases_path = cache_dir / "aliases.json"
    if aliases_path.exists():
        al = json.loads(aliases_path.read_text(encoding="utf-8"))
        if isinstance(al, dict):
            existing.update(str(k) for k in al.keys())
            existing.update(str(v) for v in al.values())
    return existing


def parse_temporal(
    start_raw: str, end_raw: str, year_raw: Any, *, source: str = "", cutoff: str = ""
) -> tuple[str, str, int | None, int]:
    """Return (start, end, year, granularity) preserving exact source precision.

    granularity: 0=unknown, 1=year, 2=date, 3=timestamp
    """
    # Preserve the original values in the source GeoParquet. Do not infer
    # a replacement date from an incident name or a placeholder-derived year.
    if source == "au" and start_raw == "1899-12-30":
        start_raw = ""
        if year_raw == 1899:
            year_raw = None
    if source in ("au", "ca") and end_raw == "1899-12-30":
        end_raw = ""
    yr: int | None = None
    if year_raw is not None and not (isinstance(year_raw, float) and math.isnan(year_raw)):
        try:
            y = int(year_raw)
            if 1800 <= y <= 2100:
                yr = y
        except (TypeError, ValueError):
            pass
    if yr is None and len(start_raw) >= 4 and start_raw[:4].isdigit():
        y = int(start_raw[:4])
        if 1800 <= y <= 2100:
            yr = y

    earliest = start_raw or str(yr or "")
    if end_raw and (end_raw < earliest or (cutoff and end_raw > cutoff)):
        end_raw = ""

    if start_raw:
        if "T" in start_raw:
            return start_raw, end_raw, yr, 3
        if DATE_RE.match(start_raw):
            return start_raw, end_raw, yr, 2
        if YEAR_RE.match(start_raw):
            return start_raw, end_raw, yr, 1
        return start_raw, end_raw, yr, 2
    if yr is not None:
        return str(yr), end_raw, yr, 1
    return "", end_raw, None, 0


def extract_metadata(
    spec: SourceSpec,
    rid: str,
    raw_name: str,
    raw_cc: str,
    year_val: int | None,
    props: dict[str, Any],
) -> tuple[str, str, list[str], list[str], str, list[str]]:
    """Return (display_name, cc, aliases, tags, note, place_tokens)."""
    aliases: list[str] = []
    tags: list[str] = []
    places: list[str] = []
    note_parts: list[str] = []

    def add_alias(v: Any) -> None:
        s = clean_str(v)
        if s and s != rid and s not in aliases:
            aliases.append(s)

    def add_tag(v: Any) -> None:
        s = clean_str(v)
        if s and s not in tags:
            tags.append(s)

    def add_place(v: Any) -> None:
        s = clean_str(v)
        if s and s not in places:
            places.append(s)

    cc = raw_cc if len(raw_cc) == 2 and raw_cc.isalpha() else spec.default_cc
    name = raw_name

    if spec.id == "icnf":
        muni = clean_str(props.get("municipality"))
        dist = clean_str(props.get("district"))
        parish = clean_str(props.get("parish"))
        cod_sgif = clean_str(props.get("cod_sgif"))
        cod_anepc = clean_str(props.get("cod_anepc"))
        fkey = clean_str(props.get("source_feature_key"))
        cause = clean_str(props.get("cause_type"))
        add_alias(cod_sgif)
        add_alias(cod_anepc)
        if muni:
            add_place(muni)
        if dist:
            add_place(dist)
            add_tag(dist)
        if parish:
            add_place(parish)
        if cause:
            add_tag(cause)
        if not name:
            if muni:
                name = f"{muni} · {parish}" if parish and parish != muni else muni
            elif cod_sgif:
                name = f"ICNF {cod_sgif}"
            elif year_val and fkey:
                name = f"ICNF {year_val} · #{fkey}"
            else:
                name = rid
        layer = clean_str(props.get("source_layer"))
        if layer:
            note_parts.append(f"ICNF layer {layer}.")
        if cod_sgif:
            note_parts.append(f"SGIF {cod_sgif}.")

    elif spec.id == "ca":
        code = clean_str(props.get("code"))
        agency = clean_str(props.get("agency"))
        cause = clean_str(props.get("cause"))
        method = clean_str(props.get("method"))
        add_alias(code)
        if agency:
            add_tag(agency)
            add_place(agency)
        if cause:
            add_tag(cause)
        if not name:
            if code:
                name = code
            elif agency and year_val:
                name = f"NFDB {agency} · {year_val}"
            else:
                name = rid
        if method:
            note_parts.append(f"Mapping method: {method}.")

    elif spec.id == "au":
        code = clean_str(props.get("code"))
        agency = clean_str(props.get("agency"))
        category = clean_str(props.get("category"))
        state_full = clean_str(props.get("state"))
        state = AU_STATE_SHORT.get(state_full, state_full)
        cause = clean_str(props.get("cause"))
        add_alias(code)
        if state:
            add_tag(state)
            add_place(state)
        if category:
            add_tag(category)
        if agency:
            add_tag(agency)
        if not name:
            if code and state:
                name = f"{code} · {state}"
            elif code:
                name = code
            elif state:
                suffix = rid[len(spec.id_prefix):] if rid.startswith(spec.id_prefix) else rid
                name = f"AU {state} · #{suffix}"
            else:
                name = rid
        if category:
            note_parts.append(f"{category}.")
        if agency:
            note_parts.append(f"Custodian: {agency}.")
        if cause:
            note_parts.append(f"Cause: {cause}.")

    elif spec.id == "mtbs":
        code = clean_str(props.get("code"))
        category = clean_str(props.get("category"))
        assessment = clean_str(props.get("assessment"))
        add_alias(code)
        if category:
            add_tag(category)
        if assessment:
            add_tag(assessment)
        if not name:
            name = code or rid
        if category:
            note_parts.append(f"MTBS {category}.")
        if assessment:
            note_parts.append(f"Assessment: {assessment}.")

    elif spec.id == "nifc":
        code = clean_str(props.get("code"))
        irwin = clean_str(props.get("irwin")).strip("{}")
        category = clean_str(props.get("category"))
        cause = clean_str(props.get("cause"))
        add_alias(code)
        add_alias(irwin)
        if category:
            add_tag(category)
        if cause:
            add_tag(cause)
        if not name:
            name = code or rid
        if cause:
            note_parts.append(f"Reported cause: {cause}.")
        if props.get("endBasis"):
            note_parts.append(f"End basis: {clean_str(props.get('endBasis'))}.")

    elif spec.id == "feds":
        code = clean_str(props.get("code"))
        region = raw_name or "FEDS"
        add_alias(code)
        add_alias(f"{region} {code}" if code else "")
        add_tag(region)
        if code:
            name = f"{region} #{code}"
        else:
            name = region
        frp = finite_float(props.get("meanFRP"))
        pix = props.get("pixels")
        bits = ["12-hour VIIRS NRT snapshot (NASA FEDS)."]
        if pix is not None:
            bits.append(f"{pix} active pixels.")
        if frp is not None:
            bits.append(f"Mean FRP {frp:.1f} MW.")
        note_parts.extend(bits)

    elif spec.id == "nbac":
        code = clean_str(props.get("code"))
        prov = raw_name
        cause = clean_str(props.get("cause"))
        sensor = clean_str(props.get("sensor"))
        method = clean_str(props.get("method"))
        add_alias(code)
        if prov:
            add_tag(prov)
            add_place(prov)
        if cause:
            add_tag(cause)
        if sensor:
            add_tag(sensor)
        if code and prov:
            name = f"NBAC {code} · {prov}"
        elif code:
            name = f"NBAC {code}"
        elif not name:
            name = rid
        if method or sensor:
            note_parts.append(" · ".join(x for x in (method, sensor) if x) + ".")

    elif spec.id == "cems":
        code = clean_str(props.get("code"))
        group = clean_str(props.get("group"))
        add_alias(code)
        add_alias(group)
        countries = props.get("countries") or []
        cnames = [clean_str(c.get("name")) for c in countries if isinstance(c, dict)]
        cnames = [c for c in cnames if c]
        if len(cnames) == 1 and cnames[0] in CEMS_COUNTRY_ISO2:
            cc = CEMS_COUNTRY_ISO2[cnames[0]]
        for cn in cnames:
            add_place(cn)
        if code:
            add_tag(code)
        sensors = [clean_str(s) for s in (props.get("sensors") or []) if clean_str(s)]
        if sensors:
            add_tag(sensors[0])
        if not name:
            name = group or code or rid
        delivered = clean_str(props.get("delivered"))
        if code:
            note_parts.append(f"Copernicus EMS {code} ({group or rid}).")
        if delivered:
            note_parts.append(f"Delivered {delivered}.")

    elif spec.id == "ics209":
        inc_num = clean_str(props.get("INCIDENT_NUMBER"))
        inc_type = clean_str(props.get("INCTYP_ABBREVIATION"))
        cause = clean_str(props.get("CAUSE"))
        add_alias(inc_num)
        if inc_type:
            add_tag(inc_type)
        if cause:
            add_tag(f"Cause {cause}")
        if not name:
            name = inc_num or rid
        sitreps = finite_float(props.get("INC_MGMT_NUM_SITREPS"))
        pers = finite_float(props.get("WF_PEAK_PERSONNEL"))
        bits = ["Incident management point record (ICS-209-PLUS; no perimeter geometry in source)."]
        if sitreps:
            bits.append(f"{int(sitreps)} SIT-209 reports.")
        if pers:
            bits.append(f"Peak personnel {int(pers):,}.")
        note_parts.extend(bits)

    # Strip tabs/newlines so packed TSV point strings stay strictly well-formed
    name = re.sub(r"[\t\r\n]+", " ", name).strip() or rid
    note = " ".join(note_parts).strip()
    return name, cc, aliases, tags[:5], note, places


def extract_index_tokens(
    spec: SourceSpec,
    raw_name: str,
    display_name: str,
    aliases: list[str],
    places: list[str],
) -> set[str]:
    """Tokens eligible for the name/place/short-code prefix search index.

    High-cardinality machine codes (UUIDs, long numeric IDs, 20-char MTBS geocodes,
    zero-padded sequential numbers) are indexed in exact O(1) alias shards instead so
    prefix search shards stay tiny (< 350 KB) on mobile.
    """
    out: set[str] = set()
    for part in (raw_name, display_name, *places):
        if not part:
            continue
        p = plain(part)
        for tok in TOKEN_RE.findall(p):
            if len(tok) < 2 or len(tok) > 24:
                continue
            if tok in STOP_TOKENS:
                continue
            if tok.isdigit():
                # Keep FEDS fire IDs (4-6 digits, non-year) when from FEDS; skip generic numbers
                if spec.id == "feds" and 4 <= len(tok) <= 6 and not (len(tok) == 4 and 1800 <= int(tok) <= 2100):
                    out.add(tok)
                continue
            if tok[0].isdigit() and len(tok) >= 8:
                continue
            out.add(tok)

    # Include compact human-facing activation/agency codes (e.g. EMSR656, WAPCS, FB511, AT114103)
    for alias in aliases:
        if not alias:
            continue
        ck = compact_key(alias)
        if not ck or HEX_UUID_RE.match(ck):
            continue
        if spec.id == "cems" and ck.startswith("emsr"):
            out.add(ck)
        elif spec.id == "feds" and ck.isdigit() and 2 <= len(ck) <= 7:
            out.add(ck)
        for tok in TOKEN_RE.findall(plain(alias)):
            if len(tok) < 3 or len(tok) > 14 or tok in STOP_TOKENS:
                continue
            if tok.isdigit() or tok.startswith("00"):
                continue
            if sum(c.isalpha() for c in tok) < 2:
                continue
            out.add(tok)
    return out


def pad4(buf: bytearray) -> None:
    rem = len(buf) & 3
    if rem:
        buf.extend(b"\x00" * (4 - rem))


def write_points_bin(
    out_path: Path,
    src_idx: int,
    id_prefix: str,
    lons: list[float],
    lats: list[float],
    has: list[float],
    years: list[int],
    ccs: list[int],
    flags: list[int],
    meta_rows: list[bytes],
) -> int:
    count = len(lons)
    prefix_bytes = id_prefix.encode("utf-8")
    assert len(prefix_bytes) < 256

    offsets = np.empty(count + 1, dtype="<u4")
    pos = 0
    for i, row in enumerate(meta_rows):
        offsets[i] = pos
        pos += len(row)
    offsets[count] = pos
    meta_blob = b"".join(meta_rows)

    buf = bytearray()
    buf.extend(b"FLX1")
    buf.extend(struct.pack("<HBBIII", 1, src_idx, len(prefix_bytes), count, len(meta_blob), 0))
    buf.extend(prefix_bytes)
    pad4(buf)
    buf.extend(np.asarray(lons, dtype="<f4").tobytes())
    buf.extend(np.asarray(lats, dtype="<f4").tobytes())
    buf.extend(np.asarray(has, dtype="<f4").tobytes())
    buf.extend(np.asarray(years, dtype="<u2").tobytes())
    pad4(buf)
    buf.extend(np.asarray(ccs, dtype="u1").tobytes())
    pad4(buf)
    buf.extend(np.asarray(flags, dtype="u1").tobytes())
    pad4(buf)
    buf.extend(offsets.tobytes())
    buf.extend(meta_blob)

    out_path.parent.mkdir(parents=True, exist_ok=True)
    compressed = gzip.compress(bytes(buf), compresslevel=6, mtime=0)
    tmp = out_path.with_suffix(".bin.part")
    tmp.write_bytes(compressed)
    tmp.replace(out_path)
    return len(compressed)


def build(cache_dir: Path, out_dir: Path, repo_root: Path, only_sources: list[str] | None = None) -> dict[str, Any]:
    t0 = time.perf_counter()
    generated_at = datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")
    gis_dir = cache_dir / "gis"
    if not gis_dir.exists():
        raise FileNotFoundError(f"Missing source GIS directory: {gis_dir}")

    existing_ids = load_existing_ids(repo_root, cache_dir)
    print(f"[expanded] Loaded {len(existing_ids):,} existing collection IDs for exclusion check")

    specs = [s for s in SOURCES if not only_sources or s.id in only_sources]
    countries: list[str] = [""]
    cc_to_idx: dict[str, int] = {"": 0}

    def cc_index(cc: str) -> int:
        if cc not in cc_to_idx:
            cc_to_idx[cc] = len(countries)
            countries.append(cc)
        return cc_to_idx[cc]

    # 512 record shards: map record_id -> compact JSON array
    record_shards: list[dict[str, Any]] = [{} for _ in range(RECORD_SHARDS)]

    # Search index accumulation:
    # shard_id -> token -> min-heap of (rank_score, counter, doc_tuple)
    # Kept bounded per token (MAX_POSTINGS_PER_TOKEN) so memory stays compact!
    token_heaps: list[dict[str, list[tuple[float, int, tuple[Any, ...]]]]] = [
        defaultdict(list) for _ in range(SEARCH_SHARDS)
    ]
    # Exact alias shards: compact_alias -> list of canonical IDs (capped at 12 per alias key)
    alias_shards_map: list[dict[str, list[str]]] = [defaultdict(list) for _ in range(ALIAS_SHARDS)]
    heap_seq = 0

    def index_aliases(aliases: list[str], rid: str) -> None:
        for alias in aliases:
            ck = compact_key(alias)
            if len(ck) < 3 or ck in STOP_TOKENS:
                continue
            bucket = alias_shards_map[alias_shard(ck)][ck]
            if len(bucket) < 12 and rid not in bucket:
                bucket.append(rid)

    def index_doc(tokens: set[str], doc: tuple[Any, ...], score: float) -> None:
        nonlocal heap_seq
        for tok in tokens:
            sh = search_shard(tok[:2])
            h = token_heaps[sh][tok]
            heap_seq += 1
            item = (score, heap_seq, doc)
            if len(h) < MAX_POSTINGS_PER_TOKEN:
                heapq.heappush(h, item)
            elif score > h[0][0]:
                heapq.heapreplace(h, item)

    seen_ids: set[str] = set()
    skipped_existing = 0
    skipped_dup = 0
    source_manifests: list[dict[str, Any]] = []

    total_records = 0
    total_positioned = 0
    total_geom = 0

    for spec in specs:
        src_t0 = time.perf_counter()
        src_idx = SOURCE_INDEX[spec.id]
        pq_path = gis_dir / f"{spec.id}.parquet"
        pf = pq.ParquetFile(pq_path)

        lons: list[float] = []
        lats: list[float] = []
        has: list[float] = []
        years: list[int] = []
        ccs: list[int] = []
        flags: list[int] = []
        meta_rows: list[bytes] = []

        src_count = 0
        src_pos = 0
        src_geom = 0
        yr_min: int | None = None
        yr_max: int | None = None

        # For FEDS (12h snapshots), keep the peak-area snapshot per unique (region, fireid) for search
        feds_best: dict[str, tuple[float, set[str], tuple[Any, ...]]] = {}

        for batch in pf.iter_batches(
            batch_size=BATCH_SIZE,
            columns=["id", "name", "cc", "start", "end", "year", "ha", "lon", "lat", "properties", "geometry"],
        ):
            cols = batch.to_pydict()
            n_rows = len(cols["id"])
            for i in range(n_rows):
                rid = clean_str(cols["id"][i])
                if not rid:
                    continue
                if rid in existing_ids:
                    skipped_existing += 1
                    continue
                if rid in seen_ids:
                    skipped_dup += 1
                    continue
                seen_ids.add(rid)

                raw_name = clean_str(cols["name"][i])
                raw_cc = clean_str(cols["cc"][i]).upper()
                start_raw = clean_str(cols["start"][i])
                end_raw = clean_str(cols["end"][i])
                start, end, year_val, gran = parse_temporal(
                    start_raw, end_raw, cols["year"][i], source=spec.id, cutoff=generated_at
                )

                props_raw = cols["properties"][i]
                props = json.loads(props_raw) if props_raw else {}

                display_name, cc, aliases, tags, note, places = extract_metadata(
                    spec, rid, raw_name, raw_cc, year_val, props
                )

                if end_raw > generated_at:
                    note = (note + " Source end date is later than this edition and remains unconfirmed.").strip()

                ha_val = finite_float(cols["ha"][i])
                if ha_val is not None and ha_val < 0:
                    ha_val = None
                has_area = ha_val is not None and ha_val > 0

                ll = valid_lonlat(finite_float(cols["lon"][i]), finite_float(cols["lat"][i]))
                has_pos = ll is not None
                lon_val = round(ll[0], 6) if ll else None
                lat_val = round(ll[1], 6) if ll else None

                rings: list[list[int]] | None = None
                bbox: list[float] | None = None
                scale = COORD_SCALE
                if spec.has_polygons and cols["geometry"][i] is not None:
                    rings, bbox, scale = simplify_geom(cols["geometry"][i], ll)
                has_geom = rings is not None and len(rings) > 0

                # Update stats
                src_count += 1
                if has_pos:
                    src_pos += 1
                if has_geom:
                    src_geom += 1
                if year_val is not None:
                    yr_min = year_val if yr_min is None else min(yr_min, year_val)
                    yr_max = year_val if yr_max is None else max(yr_max, year_val)

                # Points binary arrays
                lons.append(ll[0] if ll else float("nan"))
                lats.append(ll[1] if ll else float("nan"))
                has.append(float(ha_val) if has_area else 0.0)
                years.append(year_val if year_val is not None else 0)
                ccs.append(cc_index(cc))
                fl = (1 if has_geom else 0) | (2 if has_pos else 0) | (4 if has_area else 0) | ((gran & 3) << 3)
                flags.append(fl)

                id_suffix = rid[len(spec.id_prefix):] if spec.id_prefix and rid.startswith(spec.id_prefix) else rid
                end_compact = "=" if (end and end == start) else end
                meta_rows.append(f"{id_suffix}\t{display_name}\t{start}\t{end_compact}".encode("utf-8"))

                # Record shard tuple
                rec_ha = round(ha_val, 4) if ha_val is not None else None
                record_shards[record_shard(rid)][rid] = [
                    src_idx,
                    display_name,
                    cc,
                    start,
                    end_compact,
                    year_val,
                    rec_ha,
                    lon_val,
                    lat_val,
                    gran,
                    aliases or None,
                    tags or None,
                    note or None,
                    bbox,
                    rings,
                    # Optional finer grid for footprints that collapse at 1e-5°.
                    *([scale] if scale != COORD_SCALE else []),
                ]

                # Search & exact alias index entries
                if aliases and spec.id != "feds":
                    index_aliases(aliases, rid)
                tokens = extract_index_tokens(spec, raw_name, display_name, aliases, places)
                if tokens:
                    extra_parts = [p for p in (*aliases, *places, *tags[:2]) if p]
                    extra = " ".join(dict.fromkeys(extra_parts))[:120]
                    doc = (
                        rid,
                        display_name,
                        src_idx,
                        cc,
                        start,
                        end_compact,
                        round(ha_val, 2) if has_area and ha_val is not None else None,
                        round(ll[0], 4) if ll else None,
                        round(ll[1], 4) if ll else None,
                        1 if has_geom else 0,
                        extra,
                    )
                    # Higher score for named fires, larger area, and positioned records
                    score = (
                        (2.0 if raw_name else 0.0)
                        + (0.5 if has_pos else 0.0)
                        + (0.4 if has_geom else 0.0)
                        + math.log10(1.0 + (ha_val or 0.0))
                    )
                    if spec.id == "feds":
                        fire_key = f"{raw_name}|{clean_str(props.get('code'))}"
                        prev = feds_best.get(fire_key)
                        if prev is None or (ha_val or 0.0) > prev[0]:
                            feds_best[fire_key] = (ha_val or 0.0, tokens, doc)
                    else:
                        index_doc(tokens, doc, score)

        # Flush FEDS peak-area fires into search & alias indexes
        if spec.id == "feds":
            for fire_key, (peak_ha, tokens, doc) in feds_best.items():
                index_doc(tokens, doc, 1.5 + math.log10(1.0 + peak_ha))
                code_part = fire_key.split("|", 1)[1] if "|" in fire_key else ""
                if code_part:
                    index_aliases([code_part, fire_key.replace("|", " ")], doc[0])

        points_rel = f"points/{spec.id}.bin"
        points_bytes = write_points_bin(
            out_dir / points_rel,
            src_idx,
            spec.id_prefix,
            lons,
            lats,
            has,
            years,
            ccs,
            flags,
            meta_rows,
        )

        total_records += src_count
        total_positioned += src_pos
        total_geom += src_geom

        source_manifests.append({
            "id": spec.id,
            "index": src_idx,
            "label": spec.label,
            "short": spec.short,
            "title": spec.title,
            "url": spec.url,
            "license": spec.license,
            "version": spec.version,
            "count": src_count,
            "positioned": src_pos,
            "withGeometry": src_geom,
            "yearMin": yr_min,
            "yearMax": yr_max,
            "pointsFile": points_rel,
            "pointsBytes": points_bytes,
            "idPrefix": spec.id_prefix,
        })
        dt = time.perf_counter() - src_t0
        print(
            f"[expanded] {spec.id:6s}: {src_count:>7,} rows | pos={src_pos:>7,} | geom={src_geom:>7,} | "
            f"points={points_bytes / 1024:>7.1f} KB | {dt:.1f}s"
        )

    # Write 512 record shards
    rec_dir = out_dir / "records"
    rec_dir.mkdir(parents=True, exist_ok=True)
    rec_total_bytes = 0
    rec_max_bytes = 0
    t_rec = time.perf_counter()
    for sh_id, shard_map in enumerate(record_shards):
        raw = json.dumps(shard_map, ensure_ascii=False, separators=(",", ":")).encode("utf-8")
        gz = gzip.compress(raw, compresslevel=6, mtime=0)
        p = rec_dir / f"{sh_id:03x}.json.gz"
        tmp = p.with_suffix(".gz.part")
        tmp.write_bytes(gz)
        tmp.replace(p)
        rec_total_bytes += len(gz)
        if len(gz) > rec_max_bytes:
            rec_max_bytes = len(gz)
    print(
        f"[expanded] Wrote {RECORD_SHARDS} record shards: total={rec_total_bytes / 1e6:.2f} MB "
        f"(avg={rec_total_bytes / RECORD_SHARDS / 1024:.1f} KB, max={rec_max_bytes / 1024:.1f} KB) "
        f"in {time.perf_counter() - t_rec:.1f}s"
    )

    # Write 128 search shards
    search_dir = out_dir / "search"
    search_dir.mkdir(parents=True, exist_ok=True)
    search_total_bytes = 0
    search_max_bytes = 0
    search_total_tokens = 0
    search_total_docs = 0
    t_srch = time.perf_counter()
    for sh_id, tok_map in enumerate(token_heaps):
        docs_by_id: dict[str, int] = {}
        docs_list: list[list[Any]] = []
        postings: dict[str, list[int]] = {}
        for tok in sorted(tok_map.keys()):
            items = sorted(tok_map[tok], key=lambda x: (-x[0], x[2][0]))
            idx_list: list[int] = []
            for _, _, doc in items:
                rid = doc[0]
                didx = docs_by_id.get(rid)
                if didx is None:
                    didx = len(docs_list)
                    docs_by_id[rid] = didx
                    docs_list.append(list(doc))
                idx_list.append(didx)
            postings[tok] = idx_list
        search_total_tokens += len(postings)
        search_total_docs += len(docs_list)
        payload = {"d": docs_list, "t": postings}
        raw = json.dumps(payload, ensure_ascii=False, separators=(",", ":")).encode("utf-8")
        gz = gzip.compress(raw, compresslevel=6, mtime=0)
        p = search_dir / f"{sh_id:02x}.json.gz"
        tmp = p.with_suffix(".gz.part")
        tmp.write_bytes(gz)
        tmp.replace(p)
        search_total_bytes += len(gz)
        if len(gz) > search_max_bytes:
            search_max_bytes = len(gz)
    print(
        f"[expanded] Wrote {SEARCH_SHARDS} search shards: total={search_total_bytes / 1e6:.2f} MB "
        f"(avg={search_total_bytes / SEARCH_SHARDS / 1024:.1f} KB, max={search_max_bytes / 1024:.1f} KB), "
        f"tokens={search_total_tokens:,}, docs={search_total_docs:,} in {time.perf_counter() - t_srch:.1f}s"
    )

    # Write 128 exact-alias shards
    alias_dir = out_dir / "aliases"
    alias_dir.mkdir(parents=True, exist_ok=True)
    alias_total_bytes = 0
    alias_max_bytes = 0
    alias_total_keys = 0
    t_al = time.perf_counter()
    for sh_id, amap in enumerate(alias_shards_map):
        alias_total_keys += len(amap)
        raw = json.dumps(dict(sorted(amap.items())), ensure_ascii=False, separators=(",", ":")).encode("utf-8")
        gz = gzip.compress(raw, compresslevel=6, mtime=0)
        p = alias_dir / f"{sh_id:02x}.json.gz"
        tmp = p.with_suffix(".gz.part")
        tmp.write_bytes(gz)
        tmp.replace(p)
        alias_total_bytes += len(gz)
        if len(gz) > alias_max_bytes:
            alias_max_bytes = len(gz)
    print(
        f"[expanded] Wrote {ALIAS_SHARDS} alias shards: total={alias_total_bytes / 1e6:.2f} MB "
        f"(avg={alias_total_bytes / ALIAS_SHARDS / 1024:.1f} KB, max={alias_max_bytes / 1024:.1f} KB), "
        f"keys={alias_total_keys:,} in {time.perf_counter() - t_al:.1f}s"
    )

    points_total_bytes = sum(s["pointsBytes"] for s in source_manifests)
    manifest = {
        "schema": SCHEMA_VERSION,
        "generatedAt": generated_at,
        "total": total_records,
        "positioned": total_positioned,
        "withGeometry": total_geom,
        "excludedExisting": skipped_existing,
        "excludedDuplicate": skipped_dup,
        "recordShards": RECORD_SHARDS,
        "searchShards": SEARCH_SHARDS,
        "aliasShards": ALIAS_SHARDS,
        "searchPrefixLen": 2,
        "coordScale": COORD_SCALE,
        "sources": source_manifests,
        "countries": countries,
        "bytes": {
            "points": points_total_bytes,
            "records": rec_total_bytes,
            "search": search_total_bytes,
            "aliases": alias_total_bytes,
            "total": points_total_bytes + rec_total_bytes + search_total_bytes + alias_total_bytes,
        },
    }
    idx_out = out_dir / "index.json"
    idx_out.write_text(json.dumps(manifest, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
    print(
        f"[expanded] DONE in {time.perf_counter() - t0:.1f}s | total={total_records:,} | "
        f"pos={total_positioned:,} | geom={total_geom:,} | "
        f"disk={manifest['bytes']['total'] / 1e6:.2f} MB "
        f"({1 + len(source_manifests) + RECORD_SHARDS + SEARCH_SHARDS + ALIAS_SHARDS} files)"
    )
    return manifest


def main() -> None:
    parser = argparse.ArgumentParser(description="Build Fireline Atlas expanded register static artifacts")
    parser.add_argument(
        "--cache",
        type=Path,
        default=Path("data/cache/neon-expanded"),
        help="Input cache directory containing gis/*.parquet and index.parquet",
    )
    parser.add_argument(
        "--out",
        type=Path,
        default=Path("data/cache/v2/expanded"),
        help="Output directory for static web artifacts",
    )
    parser.add_argument(
        "--repo",
        type=Path,
        default=Path("."),
        help="Repository root path",
    )
    parser.add_argument(
        "--sources",
        nargs="*",
        default=None,
        help="Optional subset of sources to build",
    )
    args = parser.parse_args()
    build(args.cache, args.out, args.repo, args.sources)


if __name__ == "__main__":
    main()
