"""Reproducible builder for the full EFFIS (109,675) + NASA FIRMS (656,813) scientific export."""

from __future__ import annotations

import calendar
import json
import shutil
import sqlite3
from collections import Counter, defaultdict
from datetime import date, timedelta
from pathlib import Path
from typing import Any
from zipfile import ZipFile

import duckdb
import geopandas as gpd
import numpy as np
import pandas as pd
import pyarrow.parquet as pq
import pyogrio
import shapely as sh
from pyproj import Geod

from pipeline.spain_atlas.catalogue import projected

from .extract import extract_case
from .schema import (
    CHECKSUMS_NAME,
    COUNTRY_ISO2_MAP,
    COVER_FIELDS,
    CUTOFF_DATE,
    EFFIS_DOWNLOAD_URL,
    EFFIS_README_MEMBER,
    EFFIS_SCENES_DIR,
    EFFIS_SHA256,
    EFFIS_SHP_MEMBER,
    EFFIS_URL,
    EFFIS_ZIP,
    EXAMPLE_EFFIS_ID,
    EXAMPLE_ZIP_NAME,
    FIRMS_COLUMNS,
    FIRMS_MANIFEST_PATH,
    FIRMS_STATUS_BOTH,
    FIRMS_STATUS_COMPLETE,
    FIRMS_STATUS_DEGENERATE,
    FIRMS_STATUS_POST_CUTOFF,
    FIRMS_TABLES_DIR,
    FIRMS_YEARS,
    FORMAT_DECISION,
    GPKG_LAYER_FIRMS,
    GPKG_LAYER_PERIMETERS,
    GPKG_NAME,
    GPKG_TABLE_FIRMS_SOURCES,
    GPKG_TABLE_METADATA,
    LICENSES_METADATA,
    LICENSES_NAME,
    MANIFEST_NAME,
    MAX_ASSET_BYTES,
    OUT_DIR,
    PARQUET_FIRMS_NAME,
    PARQUET_PERIMETERS_NAME,
    PERIMETER_COLUMNS,
    PRIOR_WINDOW_DAYS,
    README_NAME,
    RELEASE_BASE_URL,
    RELEASE_TAG,
    SATELLITE_NAMES,
    SCIENTIFIC_CAVEATS,
    SNAPSHOT_DATE,
    WINDOW_PHASE_INTERVAL,
    WINDOW_PHASE_PRIOR,
    build_licenses_text,
    is_low_confidence,
    json_dumps_pretty,
    sha256_file,
)

WGS_GEOD = Geod(ellps="WGS84")
EXPECTED_EFFIS_COUNT = 109_675


def _promote_to_multipolygon(geom: sh.Geometry) -> sh.MultiPolygon:
    if isinstance(geom, sh.MultiPolygon):
        return geom
    if isinstance(geom, sh.Polygon):
        return sh.MultiPolygon([geom])
    raise ValueError(f"Unexpected EFFIS geometry type: {geom.geom_type}")


def discover_firms_tables(
    tables_dir: Path = FIRMS_TABLES_DIR,
    manifest_path: Path = FIRMS_MANIFEST_PATH,
    years: tuple[int, ...] = FIRMS_YEARS,
) -> tuple[dict[int, list[Path]], list[dict[str, Any]], str | None]:
    """Read-only discovery and integrity check of local NASA FIRMS Parquet caches for 2016-2025."""
    manifest_by_archive: dict[str, dict[str, Any]] = {}
    firms_index_sha256: str | None = None
    if manifest_path.is_file():
        manifest = json.loads(manifest_path.read_bytes())
        firms_index_sha256 = manifest.get("indexSHA256")
        for entry in manifest.get("archives", []):
            name = f"{entry['sensor']}_{entry['year']}_all_countries.zip"
            manifest_by_archive[name] = entry

    by_year: dict[int, list[Path]] = {}
    sources_records: list[dict[str, Any]] = []

    for year in years:
        expected_platforms = ["modis", "viirs-snpp"] if year < 2018 else ["modis", "viirs-jpss1", "viirs-snpp"]
        year_files: list[Path] = []
        for platform in expected_platforms:
            pq_path = tables_dir / f"{platform}_{year}.parquet"
            sidecar_path = tables_dir / f"{platform}_{year}.json"
            if not pq_path.is_file() or not sidecar_path.is_file():
                raise FileNotFoundError(f"Missing local FIRMS table or sidecar: {pq_path}")
            meta = json.loads(sidecar_path.read_bytes())
            num_rows = pq.ParquetFile(pq_path).metadata.num_rows
            if num_rows != int(meta["unique"]):
                raise ValueError(
                    f"FIRMS table row count mismatch for {pq_path.name}: {num_rows} != {meta['unique']}"
                )
            archive_name = str(meta["archive"])
            m_entry = manifest_by_archive.get(archive_name)
            if m_entry is not None and m_entry["sha256"] != meta["sha256"]:
                raise ValueError(f"FIRMS manifest SHA-256 mismatch for {archive_name}")

            year_files.append(pq_path)
            sources_records.append(
                {
                    "source_archive": archive_name,
                    "source_table": pq_path.name,
                    "platform": platform,
                    "year": int(year),
                    "url": m_entry["url"] if m_entry else f"https://firms.modaps.eosdis.nasa.gov/data/country/{platform}/{year}/{archive_name}",
                    "archive_sha256": str(meta["sha256"]),
                    "archive_bytes": int(m_entry["bytes"]) if m_entry else None,
                    "parquet_sha256": sha256_file(pq_path),
                    "parquet_bytes": pq_path.stat().st_size,
                    "total_rows": int(meta["rows"]),
                    "vegetation_rows": int(meta["vegetation"]),
                    "unique_rows": int(meta["unique"]),
                    "null_frp_rows": int(meta["nullFRP"]),
                    "matched_associations": 0,
                }
            )
        by_year[year] = year_files

    sources_records.sort(key=lambda r: (r["year"], r["platform"]))
    return by_year, sources_records, firms_index_sha256


def _open_duckdb(spill_dir: Path) -> duckdb.DuckDBPyConnection:
    spill_dir.mkdir(parents=True, exist_ok=True)
    conn = duckdb.connect(
        config={
            "threads": 4,
            "memory_limit": "5GB",
            "temp_directory": str(spill_dir),
        }
    )
    conn.execute("SET preserve_insertion_order=false")
    return conn


def _join_firms_for_effis(
    match_shapes: np.ndarray,
    start_ord: np.ndarray,
    end_ord: np.ndarray,
    complete: np.ndarray,
    effis_ids: list[str],
    effis_id_ints: list[int],
    firms_by_year: dict[int, list[Path]],
    source_meta_by_table: dict[str, dict[str, Any]],
    spill_root: Path,
) -> list[dict[str, Any]]:
    """Run exact WGS84 covered_by spatial+temporal linkage across 2016-2025."""
    associations: list[dict[str, Any]] = []

    for year in sorted(firms_by_year):
        file_strs = [str(p) for p in firms_by_year[year]]
        with _open_duckdb(spill_root / f"y{year}") as db:
            for month in range(1, 13):
                first = date(year, month, 1)
                last = first + timedelta(days=calendar.monthrange(year, month)[1] - 1)
                idx = np.flatnonzero(
                    complete
                    & (start_ord <= last.toordinal() + PRIOR_WINDOW_DAYS)
                    & (end_ord >= first.toordinal())
                )
                if not idx.size:
                    continue

                sub = match_shapes[idx]
                tree = sh.STRtree(sub)
                w, s, e, n = sh.total_bounds(sub)
                tab = db.execute(
                    f"""
                    SELECT lon, lat, day, hhmm, satellite, instrument, frp, confidence,
                           bright, thermal, scan, track, daynight, version, kind, filename
                    FROM read_parquet({file_strs}, filename=true)
                    WHERE day BETWEEN '{first.isoformat()}' AND '{last.isoformat()}'
                      AND lon BETWEEN {float(w)!r} AND {float(e)!r}
                      AND lat BETWEEN {float(s)!r} AND {float(n)!r}
                    ORDER BY day, hhmm, satellite, lon, lat, frp, confidence
                    """
                ).fetchnumpy()
                if len(tab["lon"]) == 0:
                    continue

                pos, hits = tree.query(sh.points(tab["lon"], tab["lat"]), predicate="covered_by")
                if not len(pos):
                    continue

                days_arr = tab["day"]
                hhmm_arr = tab["hhmm"]
                lon_arr = tab["lon"]
                lat_arr = tab["lat"]
                sat_arr = tab["satellite"]
                instr_arr = tab["instrument"]
                frp_arr = tab["frp"]
                conf_arr = tab["confidence"]
                bright_arr = tab["bright"]
                thermal_arr = tab["thermal"]
                scan_arr = tab["scan"]
                track_arr = tab["track"]
                dn_arr = tab["daynight"]
                ver_arr = tab["version"]
                kind_arr = tab["kind"]
                fname_arr = tab["filename"]

                for j, row_idx in zip(pos.tolist(), idx[hits].tolist()):
                    day_val = days_arr[j].astype("datetime64[D]").item()
                    d_ord = day_val.toordinal()
                    if not (start_ord[row_idx] - PRIOR_WINDOW_DAYS <= d_ord <= end_ord[row_idx]):
                        continue

                    hhmm = int(hhmm_arr[j])
                    hour, minute = divmod(hhmm, 100)
                    if not (0 <= hour <= 23 and 0 <= minute <= 59):
                        raise ValueError(f"Invalid FIRMS acq_time hhmm={hhmm} on {day_val}")

                    day_str = day_val.isoformat()
                    acquired_utc = f"{day_str}T{hour:02d}:{minute:02d}:00Z"
                    day_offset = int(d_ord - int(start_ord[row_idx]))
                    phase = WINDOW_PHASE_PRIOR if day_offset < 0 else WINDOW_PHASE_INTERVAL

                    sat = str(sat_arr[j])
                    instr = str(instr_arr[j])
                    conf = str(conf_arr[j])
                    frp = round(float(frp_arr[j]), 3)
                    bright = round(float(bright_arr[j]), 3)
                    thermal = round(float(thermal_arr[j]), 3)
                    scan = round(float(scan_arr[j]), 3)
                    track = round(float(track_arr[j]), 3)
                    table_name = Path(str(fname_arr[j])).name
                    src_info = source_meta_by_table[table_name]
                    src_info["matched_associations"] += 1

                    associations.append(
                        {
                            "effis_id": effis_ids[row_idx],
                            "effis_id_int": effis_id_ints[row_idx],
                            "source_row_index": int(row_idx),
                            "acq_date": day_str,
                            "acq_time_hhmm": hhmm,
                            "acquired_utc": acquired_utc,
                            "day_offset": day_offset,
                            "window_phase": phase,
                            "longitude": float(lon_arr[j]),
                            "latitude": float(lat_arr[j]),
                            "instrument": instr,
                            "satellite": sat,
                            "satellite_name": SATELLITE_NAMES[sat],
                            "confidence": conf,
                            "low_confidence": is_low_confidence(instr, conf),
                            "frp_mw": frp,
                            "valid_frp": frp >= 0.0,
                            "bright_k": bright,
                            "thermal_k": thermal,
                            "scan_km": scan,
                            "track_km": track,
                            "daynight": str(dn_arr[j]),
                            "version": str(ver_arr[j]),
                            "fire_type": int(kind_arr[j]),
                            "source_platform": src_info["platform"],
                            "source_year": int(src_info["year"]),
                            "source_archive": src_info["source_archive"],
                            "source_table": table_name,
                        }
                    )
        print(f"Joined FIRMS {year}: cumulative associations={len(associations)}", flush=True)

    return associations


def _annotate_shared_observations(associations: list[dict[str, Any]]) -> dict[str, int]:
    """Identify identical FIRMS observations matched to >1 overlapping EFFIS perimeter."""
    by_obs: dict[tuple[Any, ...], list[int]] = defaultdict(list)
    for idx, rec in enumerate(associations):
        key = (
            rec["acq_date"],
            rec["acq_time_hhmm"],
            rec["satellite"],
            rec["instrument"],
            rec["longitude"],
            rec["latitude"],
            rec["frp_mw"],
            rec["confidence"],
            rec["version"],
            rec["daynight"],
            rec["bright_k"],
            rec["thermal_k"],
            rec["scan_km"],
            rec["track_km"],
            rec["source_archive"],
        )
        by_obs[key].append(idx)

    shared_obs = 0
    shared_links = 0
    max_multiplicity = 1
    affected_perimeters: set[str] = set()

    for indices in by_obs.values():
        mult = len(indices)
        if mult == 1:
            rec = associations[indices[0]]
            rec["shared_perimeter_count"] = 1
            rec["shared_effis_ids"] = None
            continue

        # Verify no duplicate within the exact same EFFIS perimeter
        eids = [associations[i]["effis_id"] for i in indices]
        if len(set(eids)) != mult:
            raise ValueError(f"Duplicate FIRMS observation within same EFFIS perimeter: {eids}")
        shared_obs += 1
        shared_links += mult
        max_multiplicity = max(max_multiplicity, mult)
        affected_perimeters.update(eids)

        ordered_eids = sorted(eids, key=int)
        for i in indices:
            rec = associations[i]
            others = [eid for eid in ordered_eids if eid != rec["effis_id"]]
            rec["shared_perimeter_count"] = mult
            rec["shared_effis_ids"] = "|".join(others)

    return {
        "distinct_observations": len(by_obs),
        "shared_observations": shared_obs,
        "shared_associations": shared_links,
        "excess_associations": len(associations) - len(by_obs),
        "max_multiplicity": max_multiplicity,
        "affected_perimeters": len(affected_perimeters),
    }


def _write_non_spatial_gpkg_table(
    db: sqlite3.Connection,
    table_name: str,
    columns: list[tuple[str, str]],
    rows: list[tuple[Any, ...]],
    description: str,
) -> None:
    col_defs = ", ".join(f'"{name}" {sql_type}' for name, sql_type in columns)
    db.execute(f'DROP TABLE IF EXISTS "{table_name}"')
    db.execute(f'CREATE TABLE "{table_name}" ("fid" INTEGER PRIMARY KEY AUTOINCREMENT NOT NULL, {col_defs})')
    placeholders = ", ".join("?" for _ in columns)
    col_names = ", ".join(f'"{name}"' for name, _ in columns)
    db.executemany(
        f'INSERT INTO "{table_name}" ({col_names}) VALUES ({placeholders})',
        rows,
    )
    db.execute("DELETE FROM gpkg_contents WHERE table_name = ?", (table_name,))
    db.execute(
        """
        INSERT INTO gpkg_contents (table_name, data_type, identifier, description, last_change)
        VALUES (?, 'attributes', ?, ?, ?)
        """,
        (table_name, table_name, description, f"{SNAPSHOT_DATE}T00:00:00.000Z"),
    )


def _write_geoparquet_with_metadata(
    gdf: gpd.GeoDataFrame,
    dest: Path,
    extra_metadata: dict[str, str],
    row_group_size: int,
) -> None:
    tmp = dest.with_name(f".tmp-{dest.name}")
    gdf.to_parquet(
        tmp,
        index=False,
        compression="zstd",
        schema_version="1.1.0",
        write_covering_bbox=True,
        row_group_size=row_group_size,
    )
    table = pq.read_table(tmp)
    merged_meta = dict(table.schema.metadata or {})
    for k, v in extra_metadata.items():
        merged_meta[k.encode("utf-8")] = v.encode("utf-8")
    table = table.replace_schema_metadata(merged_meta)
    pq.write_table(
        table,
        tmp,
        compression="zstd",
        row_group_size=row_group_size,
        use_dictionary=True,
    )
    tmp.replace(dest)


def _build_release_readme(summary: dict[str, Any], assets: list[dict[str, Any]]) -> str:
    lines = [
        "FIRELINE ATLAS — EFFIS (109,675 PERIMETERS) + NASA FIRMS (656,813 ASSOCIATIONS)",
        f"Release: {RELEASE_TAG} | EFFIS snapshot: {SNAPSHOT_DATE} | FIRMS cutoff: {CUTOFF_DATE.isoformat()}",
        "================================================================================",
        "",
        "WHAT TO DOWNLOAD ONCE FOR OFFLINE GIS",
        f"- Primary offline GIS database: {GPKG_NAME}",
        "  Single OGC GeoPackage (.gpkg / SQLite 3) containing:",
        f"  1) {GPKG_LAYER_PERIMETERS}: all {summary['records']:,} EFFIS burned-area perimeters (intact unsimplified WGS84 MultiPolygons, R-tree spatial index, B-tree indexes on effis_id/dates/country/status).",
        f"  2) {GPKG_LAYER_FIRMS}: all {summary['firms_associations_total']:,} NASA FIRMS active-fire point associations (exact WGS84 pixel centres, UTC minute, instrument, satellite, confidence, FRP, radiometric channels, source archive, shared-perimeter flags).",
        f"  3) {GPKG_TABLE_FIRMS_SOURCES}: provenance & SHA-256 hashes of all {summary['firms_source_archives']} NASA FIRMS annual archives (2016–2025).",
        f"  4) {GPKG_TABLE_METADATA}: edition metadata, counts, licences and caveats embedded inside the database.",
        "",
        "- Analytical columnar companion (GeoParquet 1.1.0, ZSTD + covering bbox):",
        f"  {PARQUET_PERIMETERS_NAME} and {PARQUET_FIRMS_NAME}",
        "  Sorted by effis_id_int for instant row-group pruning in DuckDB, PyArrow, Polars, or GeoPandas.",
        "",
        f"- Worked case example ZIP: {EXAMPLE_ZIP_NAME} (La Carolina, Jaén, Spain, EFFIS 281119)",
        "  Demonstrates a complete record with explicit 0 FIRMS detections, full 8-day daily.csv (7 prior + 1 mapping day),",
        "  georeferenced Sentinel-2 before/after RGB scenes (.png + .pgw + .prj), ERA5 hourly meteorology, and full caveats.",
        "",
        "ONE-COMMAND CASE EXTRACTION BY EFFIS ID (OFFLINE)",
        f"  python -m pipeline.effis_export extract 281119 --source data/cache/effis-export/{GPKG_NAME}",
        f"  python -m pipeline.effis_export extract 278475 --source data/cache/effis-export/{PARQUET_PERIMETERS_NAME}",
        "",
        "EXPLICIT NULL VS ZERO SEMANTICS",
        f"- Complete records (end_date <= {CUTOFF_DATE.isoformat()} and area >= 1 m²): {summary['complete_interval']:,}",
        f"  - With >=1 FIRMS association: {summary['records_with_any_firms']:,} ({summary['linked_prior']:,} in prior 7d; {summary['linked_interval']:,} in mapping interval)",
        f"  - With explicit 0 FIRMS associations: {summary['complete_zero_firms']:,}",
        f"- Incomplete records (firms_complete=false -> explicit NULL, NEVER 0): {summary['incomplete_records']:,}",
        f"  - Post-cutoff only (end_date > {CUTOFF_DATE.isoformat()}): {summary['incomplete_post_cutoff_only']:,}",
        f"  - Degenerate <1 m² geometry only (EFFIS 227378): {summary['incomplete_degenerate_only']:,}",
        f"  - Both post-cutoff and degenerate <1 m² (EFFIS 558947): {summary['incomplete_both']:,}",
        f"- Missing CORINE land cover (all 9 classes NULL): {summary['missing_cover']:,}",
        f"- Missing EFFIS COUNTRY (explicit NULL): {summary['missing_country']:,}",
        "",
        "RELEASE ASSETS & SHA-256 CHECKSUMS",
    ]
    for a in assets:
        lines.append(f"- {a['file']:32s} {a['bytes']:>13,d} bytes  {a['sha256']}")
    lines.extend(
        [
            "",
            "Verify all assets locally with: shasum -a 256 -c SHA256SUMS",
            "",
            "KEY SCIENTIFIC CAVEATS",
            *[f"- {c}" for c in SCIENTIFIC_CAVEATS],
            "",
        ]
    )
    return "\n".join(lines)


def build_all(
    *,
    out_dir: Path = OUT_DIR,
    effis_zip: Path = EFFIS_ZIP,
    firms_tables_dir: Path = FIRMS_TABLES_DIR,
    firms_manifest_path: Path = FIRMS_MANIFEST_PATH,
    scenes_dir: Path = EFFIS_SCENES_DIR,
) -> dict[str, Any]:
    """Build the complete reproducible EFFIS + FIRMS export package under out_dir."""
    out_dir.mkdir(parents=True, exist_ok=True)
    spill_root = out_dir / "_spill"
    if spill_root.exists():
        shutil.rmtree(spill_root)

    try:
        # 1. Verify raw EFFIS snapshot and read full unsimplified layer
        effis_digest = sha256_file(effis_zip)
        if effis_digest != EFFIS_SHA256:
            raise ValueError(f"EFFIS snapshot SHA-256 mismatch: {effis_digest} != {EFFIS_SHA256}")
        with ZipFile(effis_zip) as zf:
            effis_readme = zf.read(EFFIS_README_MEMBER).decode("utf-8", errors="replace")

        d = pyogrio.read_dataframe(f"{effis_zip}!{EFFIS_SHP_MEMBER}")
        if len(d) != EXPECTED_EFFIS_COUNT or d["id"].nunique() != EXPECTED_EFFIS_COUNT:
            raise ValueError(f"Unexpected EFFIS record count: {len(d)} (unique={d['id'].nunique()})")
        if d.crs is None or d.crs.to_epsg() != 4326:
            raise ValueError(f"Unexpected EFFIS CRS: {d.crs}")

        raw_2d = sh.force_2d(d.geometry.to_numpy())
        invalid_wgs = ~sh.is_valid(raw_2d)
        if invalid_wgs.any():
            raw_2d = raw_2d.copy()
            raw_2d[invalid_wgs] = sh.make_valid(raw_2d[invalid_wgs])

        planar = projected(d)
        planar_area_m2 = sh.area(planar)
        valid_area = planar_area_m2 >= 1.0
        components = np.where(valid_area, sh.get_num_geometries(planar), 0).astype(np.int32)

        match_shapes = raw_2d.copy()
        match_shapes[~valid_area] = sh.Polygon()

        # Preserve intact original geometries promoted losslessly to MultiPolygon
        export_geoms = np.array([_promote_to_multipolygon(g) for g in raw_2d], dtype=object)

        # Representative points strictly on/inside each geometry (orientation only, not ignition)
        rep_pts = sh.point_on_surface(raw_2d)
        rep_lon = sh.get_x(rep_pts)
        rep_lat = sh.get_y(rep_pts)

        # Exact dates & completeness criteria (matching pipeline/atlas/effis_profiles.py)
        firedate_raw = d["FIREDATE"].astype(str).tolist()
        finaldate_raw = d["FINALDATE"].astype(str).tolist()
        lastupdate_raw = d["LASTUPDATE"].astype(str).tolist()
        start_dates = [t[:10] for t in firedate_raw]
        end_dates = [t[:10] for t in finaldate_raw]
        start_ord = np.array([date.fromisoformat(s).toordinal() for s in start_dates], dtype=np.int64)
        end_ord = np.array([date.fromisoformat(e).toordinal() for e in end_dates], dtype=np.int64)
        if (start_ord > end_ord).any():
            raise ValueError("Found EFFIS record with FIREDATE > FINALDATE")

        cutoff_ord = CUTOFF_DATE.toordinal()
        complete = (end_ord <= cutoff_ord) & valid_area

        effis_ids = d["id"].astype(str).tolist()
        effis_id_ints = [int(x) for x in effis_ids]

        # 2. Discover local FIRMS tables (strictly read-only) & perform WGS84 join
        firms_by_year, firms_sources, firms_index_sha256 = discover_firms_tables(
            tables_dir=firms_tables_dir, manifest_path=firms_manifest_path
        )
        source_meta_by_table = {s["source_table"]: s for s in firms_sources}

        associations = _join_firms_for_effis(
            match_shapes=match_shapes,
            start_ord=start_ord,
            end_ord=end_ord,
            complete=complete,
            effis_ids=effis_ids,
            effis_id_ints=effis_id_ints,
            firms_by_year=firms_by_year,
            source_meta_by_table=source_meta_by_table,
            spill_root=spill_root,
        )

        # 3. Annotate shared observations across overlapping EFFIS perimeters & sort deterministically
        shared_stats = _annotate_shared_observations(associations)
        associations.sort(
            key=lambda r: (
                r["effis_id_int"],
                r["acq_date"],
                r["acq_time_hhmm"],
                r["satellite"],
                r["longitude"],
                r["latitude"],
                r["frp_mw"],
                r["confidence"],
                r["source_archive"],
            )
        )
        for assoc_id, rec in enumerate(associations, start=1):
            rec["association_id"] = assoc_id

        # 4. Aggregate FIRMS metrics per source_row_index
        assoc_by_row: dict[int, list[dict[str, Any]]] = defaultdict(list)
        for rec in associations:
            assoc_by_row[rec["source_row_index"]].append(rec)

        available_scenes = (
            {p.name for p in scenes_dir.iterdir() if p.is_dir() and (p / "index.json").is_file()}
            if scenes_dir.is_dir()
            else set()
        )

        # 5. Build full perimeter records (in source_row_index order first, then sort by effis_id_int)
        cover_raw_arrays = {
            src_col: pd.to_numeric(d[src_col], errors="raise").to_numpy(dtype=np.float64)
            for src_col, _, _ in COVER_FIELDS
        }
        percna2k_arr = pd.to_numeric(d["PERCNA2K"], errors="raise").to_numpy(dtype=np.float64)
        source_area_arr = pd.to_numeric(d["AREA_HA"], errors="raise").to_numpy(dtype=np.int32)
        country_raw_list = [None if pd.isna(v) else str(v) for v in d["COUNTRY"]]
        province_list = d["PROVINCE"].astype(str).tolist()
        commune_list = d["COMMUNE"].astype(str).tolist()
        class_list = d["CLASS"].astype(str).tolist()

        perimeter_rows: list[dict[str, Any]] = []
        status_counts: Counter[str] = Counter()
        linked_interval = 0
        linked_prior = 0
        records_with_any_firms = 0
        complete_zero_firms = 0
        missing_cover = 0
        missing_country = 0

        for i in range(len(d)):
            is_valid = bool(valid_area[i])
            is_post = bool(end_ord[i] > cutoff_ord)
            is_complete = bool(complete[i])

            if is_complete:
                status = FIRMS_STATUS_COMPLETE
            elif is_post and not is_valid:
                status = FIRMS_STATUS_BOTH
            elif is_post:
                status = FIRMS_STATUS_POST_CUTOFF
            else:
                status = FIRMS_STATUS_DEGENERATE
            status_counts[status] += 1

            c_raw = country_raw_list[i]
            if c_raw is None:
                missing_country += 1
                c_iso2 = None
            else:
                c_iso2 = COUNTRY_ISO2_MAP.get(c_raw, c_raw)

            cover_vals = {}
            cover_all_null = True
            cover_any_null = False
            for src_col, out_col, _ in COVER_FIELDS:
                val = float(cover_raw_arrays[src_col][i])
                if np.isnan(val):
                    cover_vals[out_col] = None
                    cover_any_null = True
                else:
                    cover_vals[out_col] = val
                    cover_all_null = False
            if cover_any_null and not cover_all_null:
                raise ValueError(f"Partial CORINE cover nulls on EFFIS {effis_ids[i]}")
            if cover_all_null:
                missing_cover += 1

            area_ha = round(float(planar_area_m2[i]) / 10000.0, 5) if is_valid else None
            perim_m = round(float(WGS_GEOD.geometry_length(raw_2d[i])), 1) if is_valid else None

            prior_start = (date.fromordinal(int(start_ord[i]) - PRIOR_WINDOW_DAYS)).isoformat()
            mapping_days = int(end_ord[i] - start_ord[i] + 1)

            row_dets = assoc_by_row.get(i, [])
            if not is_complete:
                if row_dets:
                    raise ValueError(f"Unexpected FIRMS detections on incomplete EFFIS {effis_ids[i]}")
                firms_summary = {
                    "firms_detections_total": None,
                    "firms_detections_prior": None,
                    "firms_detections_interval": None,
                    "firms_days_total": None,
                    "firms_days_prior": None,
                    "firms_days_interval": None,
                    "firms_modis_count": None,
                    "firms_viirs_count": None,
                    "firms_low_confidence_count": None,
                    "firms_shared_matches": None,
                    "firms_first_utc": None,
                    "firms_last_utc": None,
                    "firms_satellites": None,
                    "firms_peak_frp_mw": None,
                }
            elif not row_dets:
                complete_zero_firms += 1
                firms_summary = {
                    "firms_detections_total": 0,
                    "firms_detections_prior": 0,
                    "firms_detections_interval": 0,
                    "firms_days_total": 0,
                    "firms_days_prior": 0,
                    "firms_days_interval": 0,
                    "firms_modis_count": 0,
                    "firms_viirs_count": 0,
                    "firms_low_confidence_count": 0,
                    "firms_shared_matches": 0,
                    "firms_first_utc": None,
                    "firms_last_utc": None,
                    "firms_satellites": None,
                    "firms_peak_frp_mw": None,
                }
            else:
                records_with_any_firms += 1
                prior_dets = [r for r in row_dets if r["window_phase"] == WINDOW_PHASE_PRIOR]
                interval_dets = [r for r in row_dets if r["window_phase"] == WINDOW_PHASE_INTERVAL]
                if prior_dets:
                    linked_prior += 1
                if interval_dets:
                    linked_interval += 1
                valid_frps = [r["frp_mw"] for r in row_dets if r["valid_frp"]]
                firms_summary = {
                    "firms_detections_total": len(row_dets),
                    "firms_detections_prior": len(prior_dets),
                    "firms_detections_interval": len(interval_dets),
                    "firms_days_total": len({r["acq_date"] for r in row_dets}),
                    "firms_days_prior": len({r["acq_date"] for r in prior_dets}),
                    "firms_days_interval": len({r["acq_date"] for r in interval_dets}),
                    "firms_modis_count": sum(1 for r in row_dets if r["instrument"] == "MODIS"),
                    "firms_viirs_count": sum(1 for r in row_dets if r["instrument"] == "VIIRS"),
                    "firms_low_confidence_count": sum(1 for r in row_dets if r["low_confidence"]),
                    "firms_shared_matches": sum(1 for r in row_dets if r["shared_perimeter_count"] > 1),
                    "firms_first_utc": min(r["acquired_utc"] for r in row_dets),
                    "firms_last_utc": max(r["acquired_utc"] for r in row_dets),
                    "firms_satellites": "|".join(sorted({r["satellite"] for r in row_dets})),
                    "firms_peak_frp_mw": round(max(valid_frps), 3) if valid_frps else None,
                }

            perimeter_rows.append(
                {
                    "effis_id": effis_ids[i],
                    "effis_id_int": effis_id_ints[i],
                    "source_row_index": i,
                    "firedate_raw": firedate_raw[i],
                    "finaldate_raw": finaldate_raw[i],
                    "lastupdate_raw": lastupdate_raw[i],
                    "start_date": start_dates[i],
                    "end_date": end_dates[i],
                    "prior_window_start": prior_start,
                    "mapping_days": mapping_days,
                    "fire_year": int(start_dates[i][:4]),
                    "effis_class": class_list[i],
                    "country_raw": c_raw,
                    "country_iso2": c_iso2,
                    "province": province_list[i],
                    "commune": commune_list[i],
                    "source_area_ha": int(source_area_arr[i]),
                    "geometry_valid_area": is_valid,
                    "geometry_area_ha": area_ha,
                    "perimeter_m": perim_m,
                    "geometry_components": int(components[i]),
                    "rep_lon": round(float(rep_lon[i]), 7),
                    "rep_lat": round(float(rep_lat[i]), 7),
                    "cover_available": not cover_all_null,
                    **cover_vals,
                    "percna2k_pct": float(percna2k_arr[i]),
                    "firms_cutoff_date": CUTOFF_DATE.isoformat(),
                    "firms_complete": is_complete,
                    "firms_status": status,
                    **firms_summary,
                    "has_local_scene": effis_ids[i] in available_scenes,
                }
            )

        # Deterministic ordering by effis_id_int ascending (row-group pruning for GeoParquet)
        order = sorted(range(len(perimeter_rows)), key=lambda idx: perimeter_rows[idx]["effis_id_int"])
        perimeter_rows = [perimeter_rows[i] for i in order]
        sorted_geoms = export_geoms[order]

        # Build typed GeoDataFrames
        perim_df = pd.DataFrame(perimeter_rows, columns=list(PERIMETER_COLUMNS))
        for col in ("effis_id_int", "source_row_index", "mapping_days", "source_area_ha", "geometry_components"):
            perim_df[col] = perim_df[col].astype("int32")
        perim_df["fire_year"] = perim_df["fire_year"].astype("int16")
        for col in ("geometry_valid_area", "cover_available", "firms_complete", "has_local_scene"):
            perim_df[col] = perim_df[col].astype("bool")
        for col in (
            "firms_detections_total",
            "firms_detections_prior",
            "firms_detections_interval",
            "firms_days_total",
            "firms_days_prior",
            "firms_days_interval",
            "firms_modis_count",
            "firms_viirs_count",
            "firms_low_confidence_count",
            "firms_shared_matches",
        ):
            perim_df[col] = perim_df[col].astype("Int32")
        for col in (
            "geometry_area_ha",
            "perimeter_m",
            "rep_lon",
            "rep_lat",
            "percna2k_pct",
            "firms_peak_frp_mw",
            *(out_col for _, out_col, _ in COVER_FIELDS),
        ):
            perim_df[col] = perim_df[col].astype("float64")
        for col in (
            "effis_id",
            "firedate_raw",
            "finaldate_raw",
            "lastupdate_raw",
            "start_date",
            "end_date",
            "prior_window_start",
            "effis_class",
            "country_raw",
            "country_iso2",
            "province",
            "commune",
            "firms_cutoff_date",
            "firms_status",
            "firms_first_utc",
            "firms_last_utc",
            "firms_satellites",
        ):
            perim_df[col] = perim_df[col].astype("string")

        perim_gdf = gpd.GeoDataFrame(perim_df, geometry=sorted_geoms, crs="EPSG:4326")

        firms_df = pd.DataFrame(associations, columns=list(FIRMS_COLUMNS))
        for col in ("association_id", "effis_id_int", "source_row_index"):
            firms_df[col] = firms_df[col].astype("int32")
        for col in ("acq_time_hhmm", "day_offset", "fire_type", "source_year", "shared_perimeter_count"):
            firms_df[col] = firms_df[col].astype("int16")
        for col in ("low_confidence", "valid_frp"):
            firms_df[col] = firms_df[col].astype("bool")
        for col in ("longitude", "latitude", "frp_mw", "bright_k", "thermal_k", "scan_km", "track_km"):
            firms_df[col] = firms_df[col].astype("float64")
        for col in (
            "effis_id",
            "acq_date",
            "window_phase",
            "instrument",
            "satellite",
            "satellite_name",
            "confidence",
            "daynight",
            "version",
            "source_platform",
            "source_archive",
            "source_table",
            "shared_effis_ids",
        ):
            firms_df[col] = firms_df[col].astype("string")
        firms_df["acquired_utc"] = pd.to_datetime(firms_df["acquired_utc"], utc=True)

        firms_geoms = sh.points(firms_df["longitude"].to_numpy(), firms_df["latitude"].to_numpy())
        firms_gdf = gpd.GeoDataFrame(firms_df, geometry=firms_geoms, crs="EPSG:4326")

        # 6. Summary statistics
        prior_total = int((firms_df["window_phase"] == WINDOW_PHASE_PRIOR).sum())
        interval_total = int((firms_df["window_phase"] == WINDOW_PHASE_INTERVAL).sum())
        summary: dict[str, Any] = {
            "records": len(perim_gdf),
            "complete_interval": int(status_counts[FIRMS_STATUS_COMPLETE]),
            "incomplete_records": len(perim_gdf) - int(status_counts[FIRMS_STATUS_COMPLETE]),
            "incomplete_post_cutoff_only": int(status_counts[FIRMS_STATUS_POST_CUTOFF]),
            "incomplete_degenerate_only": int(status_counts[FIRMS_STATUS_DEGENERATE]),
            "incomplete_both": int(status_counts[FIRMS_STATUS_BOTH]),
            "records_with_any_firms": records_with_any_firms,
            "complete_zero_firms": complete_zero_firms,
            "linked_interval": linked_interval,
            "linked_prior": linked_prior,
            "firms_associations_total": len(firms_gdf),
            "detections_interval": interval_total,
            "detections_prior": prior_total,
            "firms_modis_associations": int((firms_df["instrument"] == "MODIS").sum()),
            "firms_viirs_associations": int((firms_df["instrument"] == "VIIRS").sum()),
            "firms_low_confidence_associations": int(firms_df["low_confidence"].sum()),
            "firms_negative_frp_associations": int((~firms_df["valid_frp"]).sum()),
            "firms_zero_frp_associations": int((firms_df["frp_mw"] == 0.0).sum()),
            "firms_by_satellite": {
                str(k): int(v) for k, v in sorted(Counter(firms_df["satellite"].tolist()).items())
            },
            "firms_by_daynight": {
                str(k): int(v) for k, v in sorted(Counter(firms_df["daynight"].tolist()).items())
            },
            "firms_shared": shared_stats,
            "firms_source_archives": len(firms_sources),
            "missing_cover": missing_cover,
            "missing_country": missing_country,
            "source_area_ha_zero": int((perim_df["source_area_ha"] == 0).sum()),
            "geometry_degenerate_count": int((~perim_df["geometry_valid_area"]).sum()),
            "geometry_degenerate_ids": sorted(
                perim_df.loc[~perim_df["geometry_valid_area"], "effis_id"].tolist(), key=int
            ),
            "percna2k_over_100_count": int((perim_df["percna2k_pct"] > 100.0).sum()),
            "province_na_count": int((perim_df["province"] == "N.A.").sum()),
            "commune_na_count": int((perim_df["commune"] == "N.A.").sum()),
            "date_range": {
                "firedate_min": min(firedate_raw),
                "firedate_max": max(firedate_raw),
                "finaldate_min": min(finaldate_raw),
                "finaldate_max": max(finaldate_raw),
                "firms_cutoff": CUTOFF_DATE.isoformat(),
            },
        }

        # 7. Write primary offline GIS GeoPackage (atomic write preserving .gpkg extension)
        gpkg_path = out_dir / GPKG_NAME
        gpkg_tmp = out_dir / f".tmp-{GPKG_NAME}"
        gpkg_tmp.unlink(missing_ok=True)
        print("Writing GeoPackage layers...", flush=True)
        pyogrio.write_dataframe(
            perim_gdf,
            gpkg_tmp,
            layer=GPKG_LAYER_PERIMETERS,
            driver="GPKG",
            geometry_type="MultiPolygon",
        )
        pyogrio.write_dataframe(
            firms_gdf,
            gpkg_tmp,
            layer=GPKG_LAYER_FIRMS,
            driver="GPKG",
            geometry_type="Point",
        )

        # Register non-spatial provenance tables & create SQLite B-tree indexes
        with sqlite3.connect(gpkg_tmp) as db:
            _write_non_spatial_gpkg_table(
                db,
                GPKG_TABLE_FIRMS_SOURCES,
                [
                    ("source_archive", "TEXT NOT NULL"),
                    ("source_table", "TEXT NOT NULL"),
                    ("platform", "TEXT NOT NULL"),
                    ("year", "INTEGER NOT NULL"),
                    ("url", "TEXT NOT NULL"),
                    ("archive_sha256", "TEXT NOT NULL"),
                    ("archive_bytes", "INTEGER"),
                    ("parquet_sha256", "TEXT NOT NULL"),
                    ("parquet_bytes", "INTEGER NOT NULL"),
                    ("total_rows", "INTEGER NOT NULL"),
                    ("vegetation_rows", "INTEGER NOT NULL"),
                    ("unique_rows", "INTEGER NOT NULL"),
                    ("null_frp_rows", "INTEGER NOT NULL"),
                    ("matched_associations", "INTEGER NOT NULL"),
                ],
                [
                    (
                        s["source_archive"],
                        s["source_table"],
                        s["platform"],
                        s["year"],
                        s["url"],
                        s["archive_sha256"],
                        s["archive_bytes"],
                        s["parquet_sha256"],
                        s["parquet_bytes"],
                        s["total_rows"],
                        s["vegetation_rows"],
                        s["unique_rows"],
                        s["null_frp_rows"],
                        s["matched_associations"],
                    )
                    for s in firms_sources
                ],
                "NASA FIRMS annual country archives (2016-2025) linked to EFFIS perimeters.",
            )

            meta_rows = [
                ("release_tag", RELEASE_TAG),
                ("snapshot_date", SNAPSHOT_DATE),
                ("firms_cutoff_date", CUTOFF_DATE.isoformat()),
                ("prior_window_days", str(PRIOR_WINDOW_DAYS)),
                ("crs", "EPSG:4326"),
                ("effis_archive_sha256", EFFIS_SHA256),
                ("firms_index_sha256", firms_index_sha256 or ""),
                ("effis_source_url", EFFIS_URL),
                ("effis_download_url", EFFIS_DOWNLOAD_URL),
                ("summary_json", json.dumps(summary, separators=(",", ":"), ensure_ascii=False)),
                ("format_decision_json", json.dumps(FORMAT_DECISION, separators=(",", ":"), ensure_ascii=False)),
                ("licenses_json", json.dumps(LICENSES_METADATA, separators=(",", ":"), ensure_ascii=False)),
                ("caveats_json", json.dumps(list(SCIENTIFIC_CAVEATS), separators=(",", ":"), ensure_ascii=False)),
                ("effis_readme_txt", effis_readme),
            ]
            _write_non_spatial_gpkg_table(
                db,
                GPKG_TABLE_METADATA,
                [("key", "TEXT UNIQUE NOT NULL"), ("value", "TEXT NOT NULL")],
                meta_rows,
                "Edition provenance, hashes, summary counts, licences, and scientific caveats.",
            )

            index_sql = [
                f"CREATE UNIQUE INDEX ix_effis_perimeters_id ON {GPKG_LAYER_PERIMETERS}(effis_id)",
                f"CREATE UNIQUE INDEX ix_effis_perimeters_id_int ON {GPKG_LAYER_PERIMETERS}(effis_id_int)",
                f"CREATE UNIQUE INDEX ix_effis_perimeters_row ON {GPKG_LAYER_PERIMETERS}(source_row_index)",
                f"CREATE INDEX ix_effis_perimeters_country ON {GPKG_LAYER_PERIMETERS}(country_iso2)",
                f"CREATE INDEX ix_effis_perimeters_year ON {GPKG_LAYER_PERIMETERS}(fire_year)",
                f"CREATE INDEX ix_effis_perimeters_dates ON {GPKG_LAYER_PERIMETERS}(start_date, end_date)",
                f"CREATE INDEX ix_effis_perimeters_status ON {GPKG_LAYER_PERIMETERS}(firms_status)",
                f"CREATE UNIQUE INDEX ix_firms_assoc_id ON {GPKG_LAYER_FIRMS}(association_id)",
                f"CREATE INDEX ix_firms_assoc_effis_id ON {GPKG_LAYER_FIRMS}(effis_id)",
                f"CREATE INDEX ix_firms_assoc_effis_id_int ON {GPKG_LAYER_FIRMS}(effis_id_int)",
                f"CREATE INDEX ix_firms_assoc_acq_date ON {GPKG_LAYER_FIRMS}(acq_date)",
                f"CREATE INDEX ix_firms_assoc_utc ON {GPKG_LAYER_FIRMS}(acquired_utc)",
                f"CREATE INDEX ix_firms_assoc_phase ON {GPKG_LAYER_FIRMS}(window_phase)",
                f"CREATE INDEX ix_firms_assoc_sensor ON {GPKG_LAYER_FIRMS}(instrument, satellite)",
                f"CREATE INDEX ix_firms_assoc_source ON {GPKG_LAYER_FIRMS}(source_archive)",
            ]
            for stmt in index_sql:
                db.execute(stmt)
            db.execute("ANALYZE")
            integrity = db.execute("PRAGMA integrity_check").fetchall()
            if integrity != [("ok",)]:
                raise ValueError(f"GeoPackage SQLite integrity_check failed: {integrity}")

        gpkg_tmp.replace(gpkg_path)
        print(f"Wrote {gpkg_path.name}: {gpkg_path.stat().st_size:,} bytes", flush=True)

        # 8. Write GeoParquet 1.1.0 analytical companions
        print("Writing GeoParquet 1.1.0 companions...", flush=True)
        pq_perim_path = out_dir / PARQUET_PERIMETERS_NAME
        pq_firms_path = out_dir / PARQUET_FIRMS_NAME
        common_pq_meta = {
            "fireline_release": RELEASE_TAG,
            "snapshot_date": SNAPSHOT_DATE,
            "firms_cutoff_date": CUTOFF_DATE.isoformat(),
            "effis_archive_sha256": EFFIS_SHA256,
            "license": "EFFIS/WILDFIRE Database © European Union 1995-2026 EC JRC (CC BY 4.0); NASA FIRMS EOSDIS LANCE.",
            "caveat": "FIREDATE/FINALDATE are satellite product dates, not ignition/extinction. Incomplete records have NULL FIRMS counts, never 0.",
        }
        _write_geoparquet_with_metadata(perim_gdf, pq_perim_path, common_pq_meta, row_group_size=4096)
        _write_geoparquet_with_metadata(firms_gdf, pq_firms_path, common_pq_meta, row_group_size=65536)
        print(
            f"Wrote {pq_perim_path.name}: {pq_perim_path.stat().st_size:,} bytes; "
            f"{pq_firms_path.name}: {pq_firms_path.stat().st_size:,} bytes",
            flush=True,
        )

        # 9. Extract worked example ZIP: La Carolina (281119)
        example_zip_path = out_dir / EXAMPLE_ZIP_NAME
        example_meta = extract_case(
            EXAMPLE_EFFIS_ID,
            source=gpkg_path,
            output=example_zip_path,
            output_format="zip",
            scenes_dir=scenes_dir,
            include_scenes=True,
        )
        print(f"Wrote {example_zip_path.name}: {example_zip_path.stat().st_size:,} bytes", flush=True)

        # 10. Write LICENSES.txt
        licenses_path = out_dir / LICENSES_NAME
        licenses_path.write_text(
            build_licenses_text(effis_readme=effis_readme, include_scene_sources=True),
            encoding="utf-8",
        )

        # Check size ceiling on all large/data assets before writing manifest & README
        core_files = [
            (GPKG_NAME, "Primary offline OGC GeoPackage (effis_perimeters + firms_associations + firms_sources + dataset_metadata)"),
            (PARQUET_PERIMETERS_NAME, "GeoParquet 1.1.0 analytical table of all 109,675 unsimplified EFFIS perimeters"),
            (PARQUET_FIRMS_NAME, "GeoParquet 1.1.0 analytical table of all 656,813 NASA FIRMS point associations"),
            (EXAMPLE_ZIP_NAME, "Worked case ZIP for La Carolina (EFFIS 281119): intact geometry, 8-day zero-detection daily.csv, georeferenced Sentinel-2 before/after scenes, ERA5 weather, metadata and caveats"),
            (LICENSES_NAME, "Consolidated upstream data licences, attribution requirements, and verbatim EFFIS archive notice"),
        ]
        asset_records: list[dict[str, Any]] = []
        for fname, role in core_files:
            fpath = out_dir / fname
            size = fpath.stat().st_size
            if size >= MAX_ASSET_BYTES:
                raise ValueError(f"Asset exceeds 1.8 GB limit: {fname} ({size:,} bytes)")
            asset_records.append(
                {
                    "file": fname,
                    "role": role,
                    "bytes": size,
                    "sha256": sha256_file(fpath),
                    "download_url": RELEASE_BASE_URL + fname,
                }
            )

        # Write README.txt (referencing core assets)
        readme_path = out_dir / README_NAME
        readme_path.write_text(_build_release_readme(summary, asset_records), encoding="utf-8")
        asset_records.append(
            {
                "file": README_NAME,
                "role": "Offline analyst quick-start, format guide, null/zero semantics, and scientific caveats",
                "bytes": readme_path.stat().st_size,
                "sha256": sha256_file(readme_path),
                "download_url": RELEASE_BASE_URL + README_NAME,
            }
        )

        # 11. Write manifest.json
        manifest_payload: dict[str, Any] = {
            "release": RELEASE_TAG,
            "release_base_url": RELEASE_BASE_URL,
            "snapshot_date": SNAPSHOT_DATE,
            "cutoff_date": CUTOFF_DATE.isoformat(),
            "prior_window_days": PRIOR_WINDOW_DAYS,
            "crs": "EPSG:4326",
            "max_asset_bytes": MAX_ASSET_BYTES,
            "format_decision": FORMAT_DECISION,
            "effis_source": {
                "file": "data/raw/spain-atlas/effis.zip",
                "member": EFFIS_SHP_MEMBER,
                "bytes": effis_zip.stat().st_size,
                "sha256": effis_digest,
                "portal_url": EFFIS_URL,
                "download_url": EFFIS_DOWNLOAD_URL,
            },
            "firms_index_sha256": firms_index_sha256,
            "firms_sources": firms_sources,
            "summary": summary,
            "worked_example": {
                "effis_id": EXAMPLE_EFFIS_ID,
                "file": EXAMPLE_ZIP_NAME,
                "bytes": example_zip_path.stat().st_size,
                "sha256": sha256_file(example_zip_path),
                "commune": example_meta["perimeter"]["commune"],
                "province": example_meta["perimeter"]["province"],
                "country_iso2": example_meta["perimeter"]["country_iso2"],
                "firms_complete": example_meta["firms_linkage"]["firms_complete"],
                "firms_detections_total": example_meta["firms_linkage"]["detections_total"],
                "daily_calendar_rows": example_meta["firms_linkage"]["daily_calendar_rows"],
                "local_scene": example_meta["local_scene"],
            },
            "schemas": {
                "effis_perimeters": list(PERIMETER_COLUMNS),
                "firms_associations": list(FIRMS_COLUMNS),
            },
            "assets": asset_records,
            "licenses": LICENSES_METADATA,
            "caveats": list(SCIENTIFIC_CAVEATS),
        }
        manifest_path = out_dir / MANIFEST_NAME
        manifest_path.write_bytes(json_dumps_pretty(manifest_payload))
        if manifest_path.stat().st_size >= MAX_ASSET_BYTES:
            raise ValueError("manifest.json exceeds size limit")

        # 12. Write SHA256SUMS covering EVERY release file in out_dir (except SHA256SUMS itself)
        all_release_files = sorted(
            [*(a["file"] for a in asset_records), MANIFEST_NAME]
        )
        checksum_lines = []
        for fname in all_release_files:
            fpath = out_dir / fname
            size = fpath.stat().st_size
            if size >= MAX_ASSET_BYTES:
                raise ValueError(f"Asset exceeds 1.8 GB limit: {fname} ({size:,} bytes)")
            checksum_lines.append(f"{sha256_file(fpath)}  {fname}\n")
        (out_dir / CHECKSUMS_NAME).write_text("".join(checksum_lines), encoding="utf-8")

        return manifest_payload
    finally:
        if spill_root.exists():
            shutil.rmtree(spill_root, ignore_errors=True)
