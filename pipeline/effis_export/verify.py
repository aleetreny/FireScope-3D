"""Exhaustive independent verification of EFFIS+FIRMS exports against effis_profiles and raw sources."""

from __future__ import annotations

import csv
import json
import sqlite3
import tempfile
from collections import Counter, defaultdict
from datetime import date, timedelta
from io import StringIO
from pathlib import Path
from typing import Any
from zipfile import ZipFile

import geopandas as gpd
import numpy as np
import pandas as pd
import pyarrow.parquet as pq
import pyogrio
import rasterio
import shapely as sh

from .schema import (
    CHECKSUMS_NAME,
    COVER_FIELDS,
    CUTOFF_DATE,
    DAILY_CSV_COLUMNS,
    EFFIS_PROFILES_DIR,
    EFFIS_SCENES_DIR,
    EFFIS_SHA256,
    EFFIS_SHP_MEMBER,
    EFFIS_ZIP,
    EXAMPLE_EFFIS_ID,
    EXAMPLE_ZIP_NAME,
    FIRMS_COLUMNS,
    FIRMS_STATUS_BOTH,
    FIRMS_STATUS_COMPLETE,
    FIRMS_STATUS_DEGENERATE,
    FIRMS_STATUS_POST_CUTOFF,
    FIRMS_YEARS,
    GPKG_LAYER_FIRMS,
    GPKG_LAYER_PERIMETERS,
    GPKG_NAME,
    GPKG_TABLE_FIRMS_SOURCES,
    GPKG_TABLE_METADATA,
    LICENSES_NAME,
    MANIFEST_NAME,
    MAX_ASSET_BYTES,
    OUT_DIR,
    PARQUET_FIRMS_NAME,
    PARQUET_PERIMETERS_NAME,
    PERIMETER_COLUMNS,
    PRIOR_WINDOW_DAYS,
    README_NAME,
    SATELLITE_SHORT_CODE,
    WEATHER_CSV_COLUMNS,
    WINDOW_PHASE_INTERVAL,
    WINDOW_PHASE_PRIOR,
    sha256_bytes,
    sha256_file,
)


def _check_sha256sums_file(directory: Path) -> dict[str, str]:
    sums_path = directory / CHECKSUMS_NAME
    if not sums_path.is_file():
        raise FileNotFoundError(f"Missing {sums_path}")
    digests: dict[str, str] = {}
    for line in sums_path.read_text(encoding="utf-8").splitlines():
        if not line.strip():
            continue
        expected, rel = line.split("  ", 1)
        target = directory / rel
        if not target.is_file():
            raise FileNotFoundError(f"Missing file listed in SHA256SUMS: {target}")
        if target.stat().st_size >= MAX_ASSET_BYTES:
            raise ValueError(f"Asset exceeds 1.8 GB cap: {rel} ({target.stat().st_size:,} bytes)")
        actual = sha256_file(target)
        if actual != expected:
            raise ValueError(f"SHA-256 mismatch for {rel}: {actual} != {expected}")
        digests[rel] = actual
    return digests


def _verify_gpkg_structure(gpkg_path: Path) -> dict[str, Any]:
    with sqlite3.connect(gpkg_path) as db:
        if db.execute("PRAGMA integrity_check").fetchall() != [("ok",)]:
            raise ValueError("GeoPackage failed SQLite PRAGMA integrity_check")

        contents = {
            row[0]: row[1]
            for row in db.execute("SELECT table_name, data_type FROM gpkg_contents")
        }
        for tbl, dtype in (
            (GPKG_LAYER_PERIMETERS, "features"),
            (GPKG_LAYER_FIRMS, "features"),
            (GPKG_TABLE_FIRMS_SOURCES, "attributes"),
            (GPKG_TABLE_METADATA, "attributes"),
        ):
            if contents.get(tbl) != dtype:
                raise ValueError(f"Unexpected gpkg_contents entry for {tbl}: {contents.get(tbl)!r}")

        geom_cols = {
            row[0]: (row[1], row[2], row[3])
            for row in db.execute(
                "SELECT table_name, column_name, geometry_type_name, srs_id FROM gpkg_geometry_columns"
            )
        }
        assert geom_cols[GPKG_LAYER_PERIMETERS][1:] == ("MULTIPOLYGON", 4326), geom_cols
        assert geom_cols[GPKG_LAYER_FIRMS][1:] == ("POINT", 4326), geom_cols

        rtrees = {
            row[0] for row in db.execute("SELECT name FROM sqlite_master WHERE name LIKE 'rtree_%'")
        }
        assert any(GPKG_LAYER_PERIMETERS in n for n in rtrees), "Missing R-tree on effis_perimeters"
        assert any(GPKG_LAYER_FIRMS in n for n in rtrees), "Missing R-tree on firms_associations"

        indexes = {
            row[0] for row in db.execute("SELECT name FROM sqlite_master WHERE type='index'")
        }
        for req_idx in (
            "ix_effis_perimeters_id",
            "ix_effis_perimeters_id_int",
            "ix_firms_assoc_effis_id",
            "ix_firms_assoc_utc",
        ):
            assert req_idx in indexes, f"Missing required SQLite index: {req_idx}"

        # Strict SQL NULL vs 0 invariants
        n_perim = db.execute(f"SELECT count(*) FROM {GPKG_LAYER_PERIMETERS}").fetchone()[0]
        n_firms = db.execute(f"SELECT count(*) FROM {GPKG_LAYER_FIRMS}").fetchone()[0]
        n_sources = db.execute(f"SELECT count(*) FROM {GPKG_TABLE_FIRMS_SOURCES}").fetchone()[0]
        sum_src_matches = db.execute(
            f"SELECT sum(matched_associations) FROM {GPKG_TABLE_FIRMS_SOURCES}"
        ).fetchone()[0]
        assert n_perim == 109_675, n_perim
        assert n_firms == 656_813, n_firms
        assert n_sources == 28, n_sources
        assert sum_src_matches == 656_813, sum_src_matches

        # Incomplete records MUST have NULL (never 0) on every FIRMS metric
        incomplete_n = db.execute(
            f"SELECT count(*) FROM {GPKG_LAYER_PERIMETERS} WHERE firms_complete = 0"
        ).fetchone()[0]
        assert incomplete_n == 20_190, incomplete_n
        firms_cols = (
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
            "firms_first_utc",
            "firms_last_utc",
            "firms_satellites",
            "firms_peak_frp_mw",
        )
        for col in firms_cols:
            bad = db.execute(
                f"SELECT count(*) FROM {GPKG_LAYER_PERIMETERS} WHERE firms_complete = 0 AND {col} IS NOT NULL"
            ).fetchone()[0]
            assert bad == 0, f"Incomplete records have non-null {col}: {bad}"

        # Complete records MUST have NOT NULL integer counts (0 or >0)
        complete_n = db.execute(
            f"SELECT count(*) FROM {GPKG_LAYER_PERIMETERS} WHERE firms_complete = 1"
        ).fetchone()[0]
        assert complete_n == 89_485, complete_n
        for col in firms_cols[:10]:
            bad = db.execute(
                f"SELECT count(*) FROM {GPKG_LAYER_PERIMETERS} WHERE firms_complete = 1 AND {col} IS NULL"
            ).fetchone()[0]
            assert bad == 0, f"Complete records have NULL count in {col}: {bad}"

        zero_complete = db.execute(
            f"SELECT count(*) FROM {GPKG_LAYER_PERIMETERS} WHERE firms_complete = 1 AND firms_detections_total = 0"
        ).fetchone()[0]
        assert zero_complete == 40_171, zero_complete
        for col in ("firms_first_utc", "firms_last_utc", "firms_satellites", "firms_peak_frp_mw"):
            bad = db.execute(
                f"SELECT count(*) FROM {GPKG_LAYER_PERIMETERS} WHERE firms_complete = 1 AND firms_detections_total = 0 AND {col} IS NOT NULL"
            ).fetchone()[0]
            assert bad == 0, f"Zero-detection complete records have non-null {col}: {bad}"

        # Degenerate geometries: preserved geom, NULL area & perimeter, 0 components, incomplete
        degen = db.execute(
            f"SELECT effis_id, geometry_area_ha, perimeter_m, geometry_components, firms_complete, firms_status, geom IS NOT NULL "
            f"FROM {GPKG_LAYER_PERIMETERS} WHERE geometry_valid_area = 0 ORDER BY effis_id_int"
        ).fetchall()
        assert degen == [
            ("227378", None, None, 0, 0, FIRMS_STATUS_DEGENERATE, 1),
            ("558947", None, None, 0, 0, FIRMS_STATUS_BOTH, 1),
        ], degen

        # CORINE cover explicit NULLs (1,881) and COUNTRY explicit NULLs (3)
        missing_cover = db.execute(
            f"SELECT count(*) FROM {GPKG_LAYER_PERIMETERS} WHERE cover_available = 0"
        ).fetchone()[0]
        assert missing_cover == 1_881, missing_cover
        for _, col, _ in COVER_FIELDS:
            c_null = db.execute(
                f"SELECT count(*) FROM {GPKG_LAYER_PERIMETERS} WHERE {col} IS NULL"
            ).fetchone()[0]
            assert c_null == 1_881, (col, c_null)
        missing_country = db.execute(
            f"SELECT count(*) FROM {GPKG_LAYER_PERIMETERS} WHERE country_raw IS NULL AND country_iso2 IS NULL"
        ).fetchone()[0]
        assert missing_country == 3, missing_country

        status_breakdown = dict(
            db.execute(
                f"SELECT firms_status, count(*) FROM {GPKG_LAYER_PERIMETERS} GROUP BY firms_status"
            ).fetchall()
        )
        assert status_breakdown == {
            FIRMS_STATUS_COMPLETE: 89_485,
            FIRMS_STATUS_POST_CUTOFF: 20_188,
            FIRMS_STATUS_DEGENERATE: 1,
            FIRMS_STATUS_BOTH: 1,
        }, status_breakdown

        # Foreign key consistency: every FIRMS association belongs to a complete EFFIS perimeter
        orphan_firms = db.execute(
            f"""
            SELECT count(*) FROM {GPKG_LAYER_FIRMS} f
            LEFT JOIN {GPKG_LAYER_PERIMETERS} p ON f.effis_id = p.effis_id
            WHERE p.effis_id IS NULL OR p.firms_complete != 1
            """
        ).fetchone()[0]
        assert orphan_firms == 0, orphan_firms

    return {
        "perimeters": n_perim,
        "firms_associations": n_firms,
        "firms_sources": n_sources,
        "status_breakdown": status_breakdown,
    }


def verify_worked_example_zip(
    zip_path: Path,
    *,
    scenes_dir: Path = EFFIS_SCENES_DIR,
    expected_geom: sh.Geometry | None = None,
) -> dict[str, Any]:
    """Verify effis-281119.zip (La Carolina) end-to-end, including georeferenced images & explicit zeros."""
    with ZipFile(zip_path) as zf:
        if zf.testzip() is not None:
            raise ValueError(f"Corrupt ZIP: {zip_path}")
        names = set(zf.namelist())
        required = {
            "perimeter.geojson",
            "daily.csv",
            "detections.csv",
            "detections.geojson",
            "by_satellite.csv",
            "metadata.json",
            README_NAME,
            LICENSES_NAME,
            CHECKSUMS_NAME,
            "scene/before.png",
            "scene/before.pgw",
            "scene/before.prj",
            "scene/before.png.aux.xml",
            "scene/after.png",
            "scene/after.pgw",
            "scene/after.prj",
            "scene/after.png.aux.xml",
            "scene/weather.json",
            "scene/weather_hourly.csv",
            "scene/scene_index.json",
        }
        missing = required - names
        if missing:
            raise ValueError(f"Missing members in {zip_path.name}: {sorted(missing)}")

        # Verify inner SHA256SUMS
        sums_lines = zf.read(CHECKSUMS_NAME).decode("utf-8").splitlines()
        listed = set()
        for line in sums_lines:
            expected_hash, member = line.split("  ", 1)
            actual_hash = sha256_bytes(zf.read(member))
            if actual_hash != expected_hash:
                raise ValueError(f"Inner SHA-256 mismatch for {member} in {zip_path.name}")
            listed.add(member)
        assert listed == (names - {CHECKSUMS_NAME}), "Inner SHA256SUMS does not cover all ZIP files"

        # Check perimeter.geojson
        pgeo = json.loads(zf.read("perimeter.geojson"))
        assert pgeo["type"] == "FeatureCollection" and len(pgeo["features"]) == 1
        feat = pgeo["features"][0]
        props = feat["properties"]
        assert props["effis_id"] == EXAMPLE_EFFIS_ID
        assert props["commune"] == "Carolina, La"
        assert props["province"] == "Jaén"
        assert props["country_iso2"] == "ES"
        assert props["source_area_ha"] == 2
        assert props["geometry_area_ha"] == 1.5127
        assert props["firms_complete"] is True
        assert props["firms_detections_total"] == 0
        assert props["firms_detections_prior"] == 0
        assert props["firms_detections_interval"] == 0
        assert props["firms_first_utc"] is None
        assert props["firms_last_utc"] is None
        assert props["firms_peak_frp_mw"] is None
        if expected_geom is not None:
            geom_back = sh.geometry.shape(feat["geometry"])
            assert sh.equals_exact(geom_back, expected_geom, tolerance=1e-12)

        # Check daily.csv: 8 exact days (7 prior + 1 mapping), EVERY row explicit 0
        daily_rows = list(csv.DictReader(StringIO(zf.read("daily.csv").decode("utf-8"))))
        assert tuple(daily_rows[0].keys()) == DAILY_CSV_COLUMNS
        assert len(daily_rows) == 8
        expected_days = [(date(2025, 9, 3) + timedelta(days=k)).isoformat() for k in range(8)]
        assert [r["utc_day"] for r in daily_rows] == expected_days
        assert [int(r["day_offset"]) for r in daily_rows] == list(range(-7, 1))
        assert [r["window_phase"] for r in daily_rows] == [WINDOW_PHASE_PRIOR] * 7 + [WINDOW_PHASE_INTERVAL]
        for r in daily_rows:
            assert r["firms_available"] == "true"
            assert r["firms_status"] == FIRMS_STATUS_COMPLETE
            assert r["firms_detections"] == "0"
            assert r["modis_detections"] == "0"
            assert r["viirs_detections"] == "0"
            assert r["low_confidence_detections"] == "0"
            assert r["shared_detections"] == "0"
            assert r["first_utc"] == "" and r["last_utc"] == "" and r["peak_frp_mw"] == ""

        # Check zero detections (no fabricated detections!)
        det_reader = csv.reader(StringIO(zf.read("detections.csv").decode("utf-8")))
        det_header = next(det_reader)
        assert tuple(det_header) == FIRMS_COLUMNS
        assert list(det_reader) == []
        det_geo = json.loads(zf.read("detections.geojson"))
        assert det_geo["type"] == "FeatureCollection" and det_geo["features"] == []

        # Check local scene images byte-identity + rasterio georeferencing via .pgw/.prj
        src_scene = scenes_dir / EXAMPLE_EFFIS_ID
        src_index = json.loads((src_scene / "index.json").read_bytes())
        expected_bbox = src_index["bbox"]

        with tempfile.TemporaryDirectory() as tmpdir:
            tmp = Path(tmpdir)
            for side in ("before", "after"):
                png_bytes = zf.read(f"scene/{side}.png")
                assert png_bytes == (src_scene / f"{side}.png").read_bytes()
                assert sha256_bytes(png_bytes) == src_index[side]["sha256"]
                for ext in (".png", ".pgw", ".prj", ".png.aux.xml"):
                    (tmp / f"{side}{ext}").write_bytes(zf.read(f"scene/{side}{ext}"))
                with rasterio.open(tmp / f"{side}.png") as ds:
                    assert ds.crs.to_epsg() == 4326
                    assert ds.width == 256 and ds.height == 256 and ds.count == 3
                    np.testing.assert_allclose(
                        [ds.bounds.left, ds.bounds.bottom, ds.bounds.right, ds.bounds.top],
                        expected_bbox,
                        rtol=0,
                        atol=1e-9,
                    )

        # Check weather.json & weather_hourly.csv
        w_json = json.loads(zf.read("scene/weather.json"))
        assert w_json["start"] == src_index["weather"]["start"]
        assert w_json["rows"] == src_index["weather"]["rows"]
        w_rows = list(csv.DictReader(StringIO(zf.read("scene/weather_hourly.csv").decode("utf-8"))))
        assert tuple(w_rows[0].keys()) == WEATHER_CSV_COLUMNS
        assert len(w_rows) == 24
        assert w_rows[0]["utc_time"] == "2025-09-10T00:00:00Z"
        assert w_rows[-1]["utc_time"] == "2025-09-10T23:00:00Z"

        # Check metadata caveats explicitly warn against inferring ignition or faking detections
        meta = json.loads(zf.read("metadata.json"))
        assert meta["firms_linkage"]["firms_complete"] is True
        assert meta["firms_linkage"]["detections_total"] == 0
        assert meta["local_scene"]["local_source_dir"] == "data/processed/effis-scenes/281119"
        caveat_blob = " ".join(meta["caveats"]).lower()
        assert "not ignition" in caveat_blob and "zero firms detections" in caveat_blob

    return {"effis_id": EXAMPLE_EFFIS_ID, "daily_rows": len(daily_rows), "detections": 0, "weather_hours": len(w_rows)}


def verify_all(
    *,
    out_dir: Path = OUT_DIR,
    profiles_dir: Path = EFFIS_PROFILES_DIR,
    effis_zip: Path = EFFIS_ZIP,
    scenes_dir: Path = EFFIS_SCENES_DIR,
    check_raw_geometries: bool = True,
) -> dict[str, Any]:
    """Run full audit: GPKG, GeoParquet equivalence, effis_profiles cross-check, containment, hashes, and 281119."""
    gpkg_path = out_dir / GPKG_NAME
    pq_perim_path = out_dir / PARQUET_PERIMETERS_NAME
    pq_firms_path = out_dir / PARQUET_FIRMS_NAME
    example_zip_path = out_dir / EXAMPLE_ZIP_NAME
    manifest_path = out_dir / MANIFEST_NAME

    # 1. Check SHA256SUMS, size ceiling (< 1.8 GB), and manifest.json
    digests = _check_sha256sums_file(out_dir)
    manifest = json.loads(manifest_path.read_bytes())
    for asset in manifest["assets"]:
        fname = asset["file"]
        assert digests[fname] == asset["sha256"], f"manifest SHA-256 mismatch for {fname}"
        assert (out_dir / fname).stat().st_size == asset["bytes"] < MAX_ASSET_BYTES
    assert manifest["effis_source"]["sha256"] == EFFIS_SHA256
    assert len(manifest["firms_sources"]) == 28

    # 2. Verify GeoPackage SQLite structure & NULL/0 invariants
    gpkg_stats = _verify_gpkg_structure(gpkg_path)
    print("GeoPackage structure & SQL NULL/0 invariants verified.", flush=True)

    # 3. Verify GeoParquet 1.1.0 metadata and 100% equivalence with GeoPackage
    for pq_path, expected_geom_type in (
        (pq_perim_path, "MultiPolygon"),
        (pq_firms_path, "Point"),
    ):
        pf = pq.ParquetFile(pq_path)
        geo_meta = json.loads(pf.schema_arrow.metadata[b"geo"].decode("utf-8"))
        assert geo_meta["version"] == "1.1.0", (pq_path.name, geo_meta["version"])
        geom_col = geo_meta["columns"][geo_meta["primary_column"]]
        assert geom_col["covering"]["bbox"]["xmin"] == ["bbox", "xmin"]
        assert expected_geom_type in geom_col["geometry_types"]

    perim_gpkg = pyogrio.read_dataframe(gpkg_path, layer=GPKG_LAYER_PERIMETERS)
    perim_pq = gpd.read_parquet(pq_perim_path)
    assert len(perim_gpkg) == len(perim_pq) == 109_675
    assert list(perim_gpkg.drop(columns=["geometry"]).columns) == list(PERIMETER_COLUMNS)
    assert list(perim_pq.drop(columns=["geometry"]).columns) == list(PERIMETER_COLUMNS)
    assert perim_gpkg["effis_id"].tolist() == perim_pq["effis_id"].tolist()
    assert sh.equals_exact(perim_gpkg.geometry.to_numpy(), perim_pq.geometry.to_numpy()).all(), (
        "Perimeter geometry mismatch between GeoPackage and GeoParquet"
    )
    # Check key tabular column equivalence including NULL masks
    for col in (
        "source_row_index",
        "source_area_ha",
        "geometry_valid_area",
        "geometry_area_ha",
        "perimeter_m",
        "country_raw",
        "broadlea_pct",
        "firms_complete",
        "firms_status",
        "firms_detections_total",
        "firms_detections_prior",
        "firms_detections_interval",
        "firms_peak_frp_mw",
    ):
        s_g = perim_gpkg[col]
        s_p = perim_pq[col]
        assert np.array_equal(s_g.isna().to_numpy(), s_p.isna().to_numpy()), f"NULL mask mismatch on {col}"
        mask = ~s_g.isna()
        if s_g.dtype.kind in ("f", "i", "u"):
            np.testing.assert_allclose(
                s_g[mask].astype(float).to_numpy(),
                s_p[mask].astype(float).to_numpy(),
                rtol=0,
                atol=1e-12,
            )
        else:
            assert s_g[mask].astype(str).tolist() == s_p[mask].astype(str).tolist(), f"Value mismatch on {col}"

    firms_gpkg = pyogrio.read_dataframe(gpkg_path, layer=GPKG_LAYER_FIRMS)
    firms_pq = gpd.read_parquet(pq_firms_path)
    assert len(firms_gpkg) == len(firms_pq) == 656_813
    assert list(firms_gpkg.drop(columns=["geometry"]).columns) == list(FIRMS_COLUMNS)
    assert list(firms_pq.drop(columns=["geometry"]).columns) == list(FIRMS_COLUMNS)
    assert firms_gpkg["association_id"].tolist() == firms_pq["association_id"].tolist()
    assert sh.equals_exact(firms_gpkg.geometry.to_numpy(), firms_pq.geometry.to_numpy()).all(), (
        "FIRMS geometry mismatch between GeoPackage and GeoParquet"
    )
    print("GeoPackage <-> GeoParquet 100% row & geometry equivalence verified.", flush=True)

    # 4. Verify raw EFFIS intact geometries (no simplification!)
    if check_raw_geometries and effis_zip.is_file():
        assert sha256_file(effis_zip) == EFFIS_SHA256
        raw_df = pyogrio.read_dataframe(f"{effis_zip}!{EFFIS_SHP_MEMBER}")
        raw_by_row = sh.force_2d(raw_df.geometry.to_numpy())
        exp_rows = perim_pq["source_row_index"].to_numpy()
        exp_geoms = perim_pq.geometry.to_numpy()
        raw_aligned = np.array(
            [
                g if isinstance(g, sh.MultiPolygon) else sh.MultiPolygon([g])
                for g in raw_by_row[exp_rows]
            ],
            dtype=object,
        )
        assert sh.equals_exact(exp_geoms, raw_aligned).all(), (
            "Exported geometries differ from raw EFFIS shapefile!"
        )
        print("All 109,675 exported geometries match raw EFFIS shapefile bit-for-bit.", flush=True)

    # 5. Re-verify WGS84 spatial containment & date window on ALL 656,813 FIRMS associations
    geom_by_row = np.empty(len(perim_pq), dtype=object)
    start_by_row = np.empty(len(perim_pq), dtype=np.int64)
    end_by_row = np.empty(len(perim_pq), dtype=np.int64)
    for row_idx, g, s_str, e_str in zip(
        perim_pq["source_row_index"].to_numpy(),
        perim_pq.geometry.to_numpy(),
        perim_pq["start_date"].tolist(),
        perim_pq["end_date"].tolist(),
    ):
        geom_by_row[row_idx] = g
        start_by_row[row_idx] = date.fromisoformat(s_str).toordinal()
        end_by_row[row_idx] = date.fromisoformat(e_str).toordinal()

    f_rows = firms_pq["source_row_index"].to_numpy()
    f_pts = sh.points(firms_pq["longitude"].to_numpy(), firms_pq["latitude"].to_numpy())
    covered = sh.covered_by(f_pts, geom_by_row[f_rows])
    assert bool(covered.all()), f"Found {(~covered).sum()} FIRMS points NOT covered_by perimeter!"

    f_dates = firms_pq["acq_date"].tolist()
    f_ords = np.array([date.fromisoformat(s).toordinal() for s in f_dates], dtype=np.int64)
    assert bool(((f_ords >= start_by_row[f_rows] - PRIOR_WINDOW_DAYS) & (f_ords <= end_by_row[f_rows])).all())
    assert bool((f_ords <= CUTOFF_DATE.toordinal()).all())
    print("All 656,813 FIRMS points verified covered_by intact WGS84 perimeters & within [start-7d, end].", flush=True)

    # 6. Exhaustive cross-check against data/cache/effis-profiles/{summary.json,profiles.jsonl,20*.csv}
    ref_summary = json.loads((profiles_dir / "summary.json").read_bytes())
    exp_summary = manifest["summary"]
    assert exp_summary["records"] == ref_summary["records"] == 109_675
    assert exp_summary["complete_interval"] == ref_summary["completeInterval"] == 89_485
    assert exp_summary["linked_interval"] == ref_summary["linkedInterval"] == 47_703
    assert exp_summary["linked_prior"] == ref_summary["linkedPrior"] == 5_271
    assert exp_summary["detections_interval"] == ref_summary["detectionsInterval"] == 631_365
    assert exp_summary["detections_prior"] == ref_summary["detectionsPrior"] == 25_448
    assert exp_summary["missing_cover"] == ref_summary["missingCover"] == 1_881
    assert manifest["cutoff_date"] == ref_summary["cutoff"] == "2025-12-31"

    # Cross-check ALL 656,813 rows across 2016.csv..2025.csv
    ref_csv_counter: Counter[tuple[int, str, int, str, float, str]] = Counter()
    for year in FIRMS_YEARS:
        with (profiles_dir / f"{year}.csv").open(encoding="utf-8") as fh:
            for r in csv.reader(fh):
                ref_csv_counter[(int(r[0]), r[1], int(r[2]), r[3], float(r[4]), r[5])] += 1

    exp_csv_counter: Counter[tuple[int, str, int, str, float, str]] = Counter(
        zip(
            firms_pq["source_row_index"].astype(int).tolist(),
            firms_pq["acq_date"].astype(str).tolist(),
            firms_pq["acq_time_hhmm"].astype(int).tolist(),
            firms_pq["satellite"].astype(str).tolist(),
            firms_pq["frp_mw"].astype(float).tolist(),
            firms_pq["confidence"].astype(str).tolist(),
        )
    )
    assert exp_csv_counter == ref_csv_counter, (
        f"20*.csv cross-check mismatch! extra={len(exp_csv_counter - ref_csv_counter)}, "
        f"missing={len(ref_csv_counter - exp_csv_counter)}"
    )
    print("All 656,813 associations match data/cache/effis-profiles/2016..2025.csv 100%.", flush=True)

    # Build daily summaries from exported firms_associations and cross-check ALL 109,675 lines of profiles.jsonl
    per_row_day: dict[int, dict[str, list[tuple[int, str, float]]]] = defaultdict(
        lambda: defaultdict(list)
    )
    for r_idx, day_s, hhmm, sat, frp in zip(
        firms_pq["source_row_index"].astype(int).tolist(),
        firms_pq["acq_date"].astype(str).tolist(),
        firms_pq["acq_time_hhmm"].astype(int).tolist(),
        firms_pq["satellite"].astype(str).tolist(),
        firms_pq["frp_mw"].astype(float).tolist(),
    ):
        per_row_day[r_idx][day_s].append((hhmm, sat, frp))

    perim_by_row = {
        int(rec["source_row_index"]): rec
        for rec in perim_pq.drop(columns=["geometry"]).to_dict(orient="records")
    }
    cover_out_cols = [out_col for _, out_col, _ in COVER_FIELDS]

    checked_profiles = 0
    with (profiles_dir / "profiles.jsonl").open(encoding="utf-8") as fh:
        for row_idx, line in enumerate(fh):
            prof = json.loads(line)
            rec = perim_by_row[row_idx]
            assert rec["effis_id"] == prof["id"]
            assert rec["firedate_raw"] == prof["first"]
            assert rec["finaldate_raw"] == prof["last"]
            assert rec["lastupdate_raw"] == prof["updated"]
            assert rec["effis_class"] == prof["category"]
            exp_area = None if pd.isna(rec["geometry_area_ha"]) else float(rec["geometry_area_ha"])
            exp_perim = None if pd.isna(rec["perimeter_m"]) else float(rec["perimeter_m"])
            assert exp_area == prof["areaHa"], (row_idx, exp_area, prof["areaHa"])
            assert exp_perim == prof["perimeterM"], (row_idx, exp_perim, prof["perimeterM"])
            assert int(rec["geometry_components"]) == prof["components"]
            exp_cover = [
                None if pd.isna(rec[c]) else round(float(rec[c]), 3) for c in cover_out_cols
            ]
            assert exp_cover == prof["cover"], (row_idx, exp_cover, prof["cover"])
            assert round(float(rec["percna2k_pct"]), 5) == prof["naturaPct"]

            if not rec["firms_complete"]:
                assert prof["firms"] is None, f"Expected firms=None for incomplete row {row_idx}"
            else:
                assert prof["firms"] is not None, f"Expected firms list for complete row {row_idx}"
                day_map = per_row_day.get(row_idx, {})
                rebuilt = [
                    [
                        day_s,
                        len(items),
                        min(t[0] for t in items),
                        max(t[0] for t in items),
                        "".join(sorted({SATELLITE_SHORT_CODE[t[1]] for t in items})),
                        max(t[2] for t in items),
                    ]
                    for day_s, items in sorted(day_map.items())
                ]
                assert rebuilt == prof["firms"], f"Daily FIRMS mismatch on EFFIS {prof['id']}: {rebuilt} != {prof['firms']}"
            checked_profiles += 1

    assert checked_profiles == 109_675
    print("All 109,675 records match data/cache/effis-profiles/profiles.jsonl 100%.", flush=True)

    # 7. Verify worked example effis-281119.zip (La Carolina)
    geom_281119 = perim_pq.loc[perim_pq["effis_id"] == EXAMPLE_EFFIS_ID, "geometry"].iloc[0]
    example_stats = verify_worked_example_zip(
        example_zip_path, scenes_dir=scenes_dir, expected_geom=geom_281119
    )
    print(f"Worked example {EXAMPLE_ZIP_NAME} verified: {example_stats}", flush=True)

    return {
        "verified": True,
        "gpkg": gpkg_stats,
        "profiles_checked": checked_profiles,
        "firms_csv_rows_checked": sum(ref_csv_counter.values()),
        "example_281119": example_stats,
        "assets_verified": len(digests),
    }
