"""Unit, adversarial, and release-verification tests for pipeline.effis_export."""

from __future__ import annotations

import csv
import json
import sqlite3
from io import BytesIO, StringIO
from pathlib import Path
from zipfile import ZipFile

import geopandas as gpd
import numpy as np
import pandas as pd
import pyarrow.parquet as pq
import pyogrio
import pytest
import rasterio
import shapely as sh
from PIL import Image

from pipeline.effis_export.__main__ import main as cli_main
from pipeline.effis_export.build import (
    _annotate_shared_observations,
    _write_non_spatial_gpkg_table,
)
from pipeline.effis_export.extract import build_daily_rows, extract_case
from pipeline.effis_export.schema import (
    CHECKSUMS_NAME,
    COVER_FIELDS,
    EFFIS_PROFILES_DIR,
    EFFIS_SCENES_DIR,
    EXAMPLE_EFFIS_ID,
    EXAMPLE_ZIP_NAME,
    FIRMS_COLUMNS,
    FIRMS_STATUS_BOTH,
    FIRMS_STATUS_COMPLETE,
    FIRMS_STATUS_DEGENERATE,
    FIRMS_STATUS_POST_CUTOFF,
    GPKG_LAYER_FIRMS,
    GPKG_LAYER_PERIMETERS,
    GPKG_NAME,
    GPKG_TABLE_FIRMS_SOURCES,
    GPKG_TABLE_METADATA,
    MANIFEST_NAME,
    MAX_ASSET_BYTES,
    OUT_DIR,
    PARQUET_FIRMS_NAME,
    PARQUET_PERIMETERS_NAME,
    PERIMETER_COLUMNS,
    WINDOW_PHASE_INTERVAL,
    WINDOW_PHASE_PRIOR,
    format_hhmm_utc,
    is_low_confidence,
    sha256_bytes,
    sha256_file,
)
from pipeline.effis_export.verify import verify_worked_example_zip

# ---------------------------------------------------------------------------
# Fast offline unit & adversarial tests (zero dependency on large cache)
# ---------------------------------------------------------------------------


def test_confidence_and_hhmm_validation():
    assert is_low_confidence("VIIRS", "l") is True
    assert is_low_confidence("VIIRS", "n") is False
    assert is_low_confidence("VIIRS", "h") is False
    assert is_low_confidence("MODIS", "0") is True
    assert is_low_confidence("MODIS", "29") is True
    assert is_low_confidence("MODIS", "30") is False
    assert is_low_confidence("MODIS", "100") is False

    assert format_hhmm_utc(0) == "00:00"
    assert format_hhmm_utc(24) == "00:24"
    assert format_hhmm_utc(1345) == "13:45"
    assert format_hhmm_utc(2359) == "23:59"
    for bad in (-1, 60, 1260, 2400, 9999):
        with pytest.raises(ValueError):
            format_hhmm_utc(bad)


def test_daily_calendar_explicit_zeros_leap_year_and_year_boundary():
    # Complete fire crossing year boundary (Dec 30 -> Jan 2) with 0-detection gaps
    perim = {
        "effis_id": "900001",
        "start_date": "2024-12-30",
        "end_date": "2025-01-02",
        "firms_complete": True,
        "firms_status": FIRMS_STATUS_COMPLETE,
    }
    dets = [
        {
            "acq_date": "2024-12-23",
            "acq_time_hhmm": 15,
            "acquired_utc": "2024-12-23T00:15:00Z",
            "day_offset": -7,
            "window_phase": WINDOW_PHASE_PRIOR,
            "instrument": "VIIRS",
            "satellite": "N",
            "low_confidence": True,
            "frp_mw": 2.5,
            "valid_frp": True,
            "shared_perimeter_count": 1,
        },
        {
            "acq_date": "2025-01-01",
            "acq_time_hhmm": 1320,
            "acquired_utc": "2025-01-01T13:20:00Z",
            "day_offset": 2,
            "window_phase": WINDOW_PHASE_INTERVAL,
            "instrument": "MODIS",
            "satellite": "Aqua",
            "low_confidence": False,
            "frp_mw": 41.25,
            "valid_frp": True,
            "shared_perimeter_count": 2,
        },
    ]
    rows = build_daily_rows(perim, dets)
    # 7 prior days (Dec 23..29) + 4 mapping days (Dec 30..Jan 2) = 11 rows
    assert len(rows) == 11
    assert rows[0]["utc_day"] == "2024-12-23" and rows[0]["day_offset"] == -7
    assert rows[0]["window_phase"] == WINDOW_PHASE_PRIOR
    assert rows[0]["firms_detections"] == 1 and rows[0]["first_utc"] == "00:15"
    assert rows[0]["low_confidence_detections"] == 1
    # Gap day inside prior window has explicit 0, NOT None, and NULL peak/timestamps
    assert rows[1]["utc_day"] == "2024-12-24"
    assert rows[1]["firms_available"] is True
    assert rows[1]["firms_detections"] == 0
    assert rows[1]["modis_detections"] == 0 and rows[1]["viirs_detections"] == 0
    assert rows[1]["first_utc"] is None and rows[1]["peak_frp_mw"] is None
    # Active mapping day
    jan1 = next(r for r in rows if r["utc_day"] == "2025-01-01")
    assert jan1["window_phase"] == WINDOW_PHASE_INTERVAL
    assert jan1["firms_detections"] == 1 and jan1["shared_detections"] == 1
    assert jan1["peak_frp_mw"] == 41.25 and jan1["satellites"] == "Aqua"
    assert rows[-1]["utc_day"] == "2025-01-02" and rows[-1]["firms_detections"] == 0

    # Leap day check (2024-02-28 -> 2024-03-01 includes 2024-02-29)
    leap_perim = {
        "effis_id": "900002",
        "start_date": "2024-02-28",
        "end_date": "2024-03-01",
        "firms_complete": True,
        "firms_status": FIRMS_STATUS_COMPLETE,
    }
    leap_rows = build_daily_rows(leap_perim, [])
    assert "2024-02-29" in [r["utc_day"] for r in leap_rows]
    assert len(leap_rows) == 10 and all(r["firms_detections"] == 0 for r in leap_rows)


def test_daily_calendar_incomplete_never_emits_zeros_and_rejects_injected_detections():
    for status in (FIRMS_STATUS_POST_CUTOFF, FIRMS_STATUS_DEGENERATE, FIRMS_STATUS_BOTH):
        perim = {
            "effis_id": "900003",
            "start_date": "2026-06-06",
            "end_date": "2026-06-06",
            "firms_complete": False,
            "firms_status": status,
        }
        rows = build_daily_rows(perim, [])
        assert len(rows) == 8
        for r in rows:
            assert r["firms_available"] is False
            assert r["firms_status"] == status
            for col in (
                "firms_detections",
                "modis_detections",
                "viirs_detections",
                "low_confidence_detections",
                "shared_detections",
                "first_utc",
                "last_utc",
                "satellites",
                "instruments",
                "peak_frp_mw",
            ):
                assert r[col] is None, f"Incomplete record leaked non-null {col}: {r[col]!r}"

        with pytest.raises(ValueError, match="Incomplete record"):
            build_daily_rows(perim, [{"acq_date": "2026-06-06"}])


def test_shared_observations_annotated_and_same_perimeter_duplicates_rejected():
    base = {
        "acq_date": "2025-08-15",
        "acq_time_hhmm": 1310,
        "satellite": "N",
        "instrument": "VIIRS",
        "longitude": -7.1234,
        "latitude": 42.3456,
        "frp_mw": 18.4,
        "confidence": "n",
        "version": "2",
        "daynight": "D",
        "bright_k": 340.1,
        "thermal_k": 298.5,
        "scan_km": 0.42,
        "track_km": 0.38,
        "source_archive": "viirs-snpp_2025_all_countries.zip",
    }
    rows = [
        dict(base, effis_id="200"),
        dict(base, effis_id="100"),
        dict(base, effis_id="300", longitude=-7.5),
    ]
    stats = _annotate_shared_observations(rows)
    assert stats == {
        "distinct_observations": 2,
        "shared_observations": 1,
        "shared_associations": 2,
        "excess_associations": 1,
        "max_multiplicity": 2,
        "affected_perimeters": 2,
    }
    assert rows[0]["shared_perimeter_count"] == 2 and rows[0]["shared_effis_ids"] == "100"
    assert rows[1]["shared_perimeter_count"] == 2 and rows[1]["shared_effis_ids"] == "200"
    assert rows[2]["shared_perimeter_count"] == 1 and rows[2]["shared_effis_ids"] is None

    with pytest.raises(ValueError, match="Duplicate FIRMS observation"):
        _annotate_shared_observations([dict(base, effis_id="100"), dict(base, effis_id="100")])


def _make_mini_fixture(tmp_path: Path) -> tuple[Path, Path, Path]:
    """Create a self-contained mini GPKG + GeoParquet + local scene covering all 4 record states."""
    poly_a = sh.MultiPolygon([sh.Polygon([(-3.62, 38.28), (-3.61, 38.28), (-3.61, 38.29), (-3.62, 38.29), (-3.62, 38.28)])])
    poly_b = sh.MultiPolygon([sh.Polygon([(-7.10, 42.30), (-7.00, 42.30), (-7.00, 42.40), (-7.10, 42.40), (-7.10, 42.30)])])
    poly_c = sh.MultiPolygon([sh.Polygon([(1.0, 41.0), (1.1, 41.0), (1.1, 41.1), (1.0, 41.1), (1.0, 41.0)])])
    poly_degen = sh.MultiPolygon([sh.Polygon([(14.01844, 37.12370), (14.01845, 37.12374), (14.01844, 37.12370), (14.01844, 37.12370)])])

    def _row(
        eid: str,
        row_idx: int,
        start: str,
        end: str,
        country: str | None,
        valid_area: bool,
        complete: bool,
        status: str,
        has_cover: bool,
        total_firms: int | None,
        has_scene: bool = False,
    ) -> dict:
        cover = {out: (100.0 if out == "othernatlc_pct" else 0.0) if has_cover else None for _, out, _ in COVER_FIELDS}
        return {
            "effis_id": eid,
            "effis_id_int": int(eid),
            "source_row_index": row_idx,
            "firedate_raw": f"{start} 12:00:00",
            "finaldate_raw": f"{end} 12:00:00",
            "lastupdate_raw": f"{end} 18:00:00.000000",
            "start_date": start,
            "end_date": end,
            "prior_window_start": (pd.Timestamp(start) - pd.Timedelta(days=7)).strftime("%Y-%m-%d"),
            "mapping_days": (pd.Timestamp(end) - pd.Timestamp(start)).days + 1,
            "fire_year": int(start[:4]),
            "effis_class": "FireSeason",
            "country_raw": country,
            "country_iso2": country,
            "province": "Jaén" if eid == "281119" else "N.A.",
            "commune": "Carolina, La" if eid == "281119" else "N.A.",
            "source_area_ha": 2 if valid_area else 0,
            "geometry_valid_area": valid_area,
            "geometry_area_ha": 1.5127 if valid_area else None,
            "perimeter_m": 606.9 if valid_area else None,
            "geometry_components": 1 if valid_area else 0,
            "rep_lon": -3.615,
            "rep_lat": 38.285,
            "cover_available": has_cover,
            **cover,
            "percna2k_pct": 0.0,
            "firms_cutoff_date": "2025-12-31",
            "firms_complete": complete,
            "firms_status": status,
            "firms_detections_total": total_firms,
            "firms_detections_prior": 0 if total_firms is not None else None,
            "firms_detections_interval": total_firms,
            "firms_days_total": (1 if total_firms and total_firms > 0 else 0) if total_firms is not None else None,
            "firms_days_prior": 0 if total_firms is not None else None,
            "firms_days_interval": (1 if total_firms and total_firms > 0 else 0) if total_firms is not None else None,
            "firms_modis_count": 0 if total_firms is not None else None,
            "firms_viirs_count": total_firms,
            "firms_low_confidence_count": 0 if total_firms is not None else None,
            "firms_shared_matches": 0 if total_firms is not None else None,
            "firms_first_utc": "2025-08-14T13:15:00Z" if total_firms and total_firms > 0 else None,
            "firms_last_utc": "2025-08-14T13:15:00Z" if total_firms and total_firms > 0 else None,
            "firms_satellites": "N" if total_firms and total_firms > 0 else None,
            "firms_peak_frp_mw": 15.2 if total_firms and total_firms > 0 else None,
            "has_local_scene": has_scene,
        }

    p_rows = [
        _row("227378", 3, "2024-02-11", "2024-02-11", "RS", False, False, FIRMS_STATUS_DEGENERATE, True, None),
        _row("278475", 1, "2025-08-14", "2025-08-15", "ES", True, True, FIRMS_STATUS_COMPLETE, True, 1),
        _row("281119", 0, "2025-09-10", "2025-09-10", "ES", True, True, FIRMS_STATUS_COMPLETE, True, 0, has_scene=True),
        _row("574984", 2, "2026-07-24", "2026-07-25", None, True, False, FIRMS_STATUS_POST_CUTOFF, False, None),
    ]
    pdf = pd.DataFrame(p_rows, columns=list(PERIMETER_COLUMNS))
    for col in ("effis_id_int", "source_row_index", "mapping_days", "source_area_ha", "geometry_components"):
        pdf[col] = pdf[col].astype("int32")
    pdf["fire_year"] = pdf["fire_year"].astype("int16")
    for col in ("geometry_valid_area", "cover_available", "firms_complete", "has_local_scene"):
        pdf[col] = pdf[col].astype("bool")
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
        pdf[col] = pdf[col].astype("Int32")
    pgdf = gpd.GeoDataFrame(pdf, geometry=[poly_degen, poly_b, poly_a, poly_c], crs="EPSG:4326")

    f_rows = [
        {
            "association_id": 1,
            "effis_id": "278475",
            "effis_id_int": 278475,
            "source_row_index": 1,
            "acq_date": "2025-08-14",
            "acq_time_hhmm": 1315,
            "acquired_utc": pd.Timestamp("2025-08-14T13:15:00Z"),
            "day_offset": 0,
            "window_phase": WINDOW_PHASE_INTERVAL,
            "longitude": -7.05,
            "latitude": 42.35,
            "instrument": "VIIRS",
            "satellite": "N",
            "satellite_name": "Suomi NPP",
            "confidence": "n",
            "low_confidence": False,
            "frp_mw": 15.2,
            "valid_frp": True,
            "bright_k": 345.0,
            "thermal_k": 300.0,
            "scan_km": 0.4,
            "track_km": 0.4,
            "daynight": "D",
            "version": "2",
            "fire_type": 0,
            "source_platform": "viirs-snpp",
            "source_year": 2025,
            "source_archive": "viirs-snpp_2025_all_countries.zip",
            "source_table": "viirs-snpp_2025.parquet",
            "shared_perimeter_count": 1,
            "shared_effis_ids": None,
        }
    ]
    fdf = pd.DataFrame(f_rows, columns=list(FIRMS_COLUMNS))
    for col in ("association_id", "effis_id_int", "source_row_index"):
        fdf[col] = fdf[col].astype("int32")
    for col in ("acq_time_hhmm", "day_offset", "fire_type", "source_year", "shared_perimeter_count"):
        fdf[col] = fdf[col].astype("int16")
    fdf["shared_effis_ids"] = fdf["shared_effis_ids"].astype("string")
    fgdf = gpd.GeoDataFrame(fdf, geometry=[sh.Point(-7.05, 42.35)], crs="EPSG:4326")

    gpkg_path = tmp_path / GPKG_NAME
    pyogrio.write_dataframe(pgdf, gpkg_path, layer=GPKG_LAYER_PERIMETERS, driver="GPKG", geometry_type="MultiPolygon")
    pyogrio.write_dataframe(fgdf, gpkg_path, layer=GPKG_LAYER_FIRMS, driver="GPKG", geometry_type="Point")
    with sqlite3.connect(gpkg_path) as db:
        _write_non_spatial_gpkg_table(
            db,
            GPKG_TABLE_FIRMS_SOURCES,
            [
                ("source_archive", "TEXT"),
                ("source_table", "TEXT"),
                ("platform", "TEXT"),
                ("year", "INTEGER"),
                ("url", "TEXT"),
                ("archive_sha256", "TEXT"),
                ("archive_bytes", "INTEGER"),
                ("parquet_sha256", "TEXT"),
                ("parquet_bytes", "INTEGER"),
                ("total_rows", "INTEGER"),
                ("vegetation_rows", "INTEGER"),
                ("unique_rows", "INTEGER"),
                ("null_frp_rows", "INTEGER"),
                ("matched_associations", "INTEGER"),
            ],
            [
                (
                    "viirs-snpp_2025_all_countries.zip",
                    "viirs-snpp_2025.parquet",
                    "viirs-snpp",
                    2025,
                    "https://firms.modaps.eosdis.nasa.gov/data/country/viirs-snpp/2025/viirs-snpp_2025_all_countries.zip",
                    "a" * 64,
                    123,
                    "b" * 64,
                    456,
                    10,
                    10,
                    10,
                    0,
                    1,
                )
            ],
            "Test sources",
        )
        _write_non_spatial_gpkg_table(
            db,
            GPKG_TABLE_METADATA,
            [("key", "TEXT"), ("value", "TEXT")],
            [("release_tag", "atlas-effis-export-v1"), ("snapshot_date", "2026-12-12")],
            "Test metadata",
        )

    pq_perim = tmp_path / PARQUET_PERIMETERS_NAME
    pq_firms = tmp_path / PARQUET_FIRMS_NAME
    pgdf.to_parquet(pq_perim, index=False, compression="zstd", schema_version="1.1.0", write_covering_bbox=True)
    fgdf.to_parquet(pq_firms, index=False, compression="zstd", schema_version="1.1.0", write_covering_bbox=True)

    # Create synthetic local scene for 281119
    scenes_dir = tmp_path / "scenes"
    s281 = scenes_dir / "281119"
    s281.mkdir(parents=True)
    img_hashes = {}
    for side, color in (("before", (10, 120, 40)), ("after", (90, 45, 25))):
        buf = BytesIO()
        Image.new("RGB", (32, 32), color).save(buf, format="PNG")
        data = buf.getvalue()
        (s281 / f"{side}.png").write_bytes(data)
        img_hashes[side] = sha256_bytes(data)
    scene_idx = {
        "id": "281119",
        "bbox": [-3.63, 38.27, -3.60, 38.29],
        "credit": "Contains modified Copernicus Sentinel data.",
        "weather": {
            "start": "2025-09-10T00:00Z",
            "lat": 38.25,
            "lon": -3.5,
            "fields": ["temperature_2m", "relative_humidity_2m", "wind_speed_10m", "wind_direction_10m", "precipitation"],
            "rows": [[20.0, 40, 10.0, 250, 0.0] for _ in range(24)],
            "url": "https://archive-api.open-meteo.com/v1/archive?test=1",
        },
        "before": {
            "time": "2025-09-06T11:10:49Z",
            "item": "S2A_TEST_BEFORE",
            "assets": [],
            "usableShare": 1.0,
            "image": "before.png",
            "sha256": img_hashes["before"],
        },
        "after": {
            "time": "2025-09-14T11:10:49Z",
            "item": "S2C_TEST_AFTER",
            "assets": [],
            "usableShare": 1.0,
            "image": "after.png",
            "sha256": img_hashes["after"],
        },
    }
    (s281 / "index.json").write_text(json.dumps(scene_idx), encoding="utf-8")
    return gpkg_path, pq_perim, scenes_dir


def test_mini_extract_gpkg_parquet_determinism_nulls_and_scene(tmp_path: Path):
    gpkg_path, pq_perim, scenes_dir = _make_mini_fixture(tmp_path)

    # 1. Invalid IDs rejected; unknown ID raises KeyError
    for bad_id in ("", "abc", "281119' OR '1'='1", "-5"):
        with pytest.raises(ValueError):
            extract_case(bad_id, source=gpkg_path, scenes_dir=None)
    with pytest.raises(KeyError):
        extract_case("99999999", source=gpkg_path, scenes_dir=None)

    # 2. Deterministic byte-identical ZIP on repeated runs & GPKG vs GeoParquet
    z1 = tmp_path / "out1.zip"
    z2 = tmp_path / "out2.zip"
    z_pq = tmp_path / "out_pq.zip"
    extract_case("281119", source=gpkg_path, output=z1, scenes_dir=scenes_dir)
    extract_case("281119", source=gpkg_path, output=z2, scenes_dir=scenes_dir)
    extract_case("281119", source=pq_perim, output=z_pq, scenes_dir=scenes_dir)
    assert sha256_file(z1) == sha256_file(z2)

    # Verify scene georeferencing with rasterio & explicit zeros
    extract_dir = tmp_path / "dir_281119"
    extract_case("281119", source=gpkg_path, output=extract_dir, output_format="dir", scenes_dir=scenes_dir)
    with rasterio.open(extract_dir / "scene/before.png") as ds:
        assert ds.crs.to_epsg() == 4326
        np.testing.assert_allclose(
            [ds.bounds.left, ds.bounds.bottom, ds.bounds.right, ds.bounds.top],
            [-3.63, 38.27, -3.60, 38.29],
            rtol=0,
            atol=1e-9,
        )

    # 3. Corrupted scene image SHA-256 fails closed
    (scenes_dir / "281119/before.png").write_bytes(b"corrupted")
    with pytest.raises(ValueError, match="SHA-256 mismatch"):
        extract_case("281119", source=gpkg_path, output=tmp_path / "bad.zip", scenes_dir=scenes_dir)

    # 4. Incomplete record (post-cutoff & degenerate): NO detections.csv, empty NULL cells in daily.csv
    for inc_id, expected_status in (("574984", FIRMS_STATUS_POST_CUTOFF), ("227378", FIRMS_STATUS_DEGENERATE)):
        inc_zip = tmp_path / f"effis-{inc_id}.zip"
        meta = extract_case(inc_id, source=gpkg_path, output=inc_zip, scenes_dir=None)
        assert meta["firms_linkage"]["firms_complete"] is False
        assert meta["firms_linkage"]["firms_status"] == expected_status
        assert meta["firms_linkage"]["detections_included"] is False
        assert meta["firms_linkage"]["detections_total"] is None
        with ZipFile(inc_zip) as zf:
            names = set(zf.namelist())
            assert "detections.csv" not in names and "detections.geojson" not in names
            rows = list(csv.DictReader(StringIO(zf.read("daily.csv").decode("utf-8"))))
            assert all(r["firms_available"] == "false" and r["firms_detections"] == "" for r in rows)

    # 5. Linked record (278475): exact detection preserved identically from GPKG and GeoParquet
    z_g = tmp_path / "linked_gpkg.zip"
    z_p = tmp_path / "linked_pq.zip"
    extract_case("278475", source=gpkg_path, output=z_g, scenes_dir=None)
    extract_case("278475", source=pq_perim, output=z_p, scenes_dir=None)
    with ZipFile(z_g) as zfg, ZipFile(z_p) as zfp:
        assert zfg.read("detections.csv") == zfp.read("detections.csv")
        assert zfg.read("daily.csv") == zfp.read("daily.csv")
        assert zfg.read("perimeter.geojson") == zfp.read("perimeter.geojson")

    # 6. CLI single-command extraction works for both zip and dir (--no-scenes)
    cli_zip = tmp_path / "cli-278475.zip"
    assert cli_main(["extract", "278475", "--source", str(gpkg_path), "--out", str(cli_zip), "--no-scenes"]) == 0
    assert sha256_file(cli_zip) == sha256_file(z_g)

    cli_dir = tmp_path / "cli-dir-574984"
    assert cli_main(["extract", "574984", "--source", str(pq_perim), "--out", str(cli_dir), "--format", "dir", "--no-scenes"]) == 0
    assert (cli_dir / "perimeter.geojson").is_file()
    assert (cli_dir / "daily.csv").is_file()
    assert not (cli_dir / "detections.csv").exists()
    assert (cli_dir / CHECKSUMS_NAME).is_file()


# ---------------------------------------------------------------------------
# Full release integration tests (against built data/cache/effis-export/)
# ---------------------------------------------------------------------------

HAS_BUILT_EXPORT = (OUT_DIR / GPKG_NAME).is_file() and (OUT_DIR / MANIFEST_NAME).is_file()


@pytest.mark.skipif(not HAS_BUILT_EXPORT, reason="Full effis-export cache not built locally")
def test_release_assets_size_hashes_and_manifest():
    manifest = json.loads((OUT_DIR / MANIFEST_NAME).read_bytes())
    assert manifest["release"] == "atlas-effis-export-v1"
    assert manifest["cutoff_date"] == "2025-12-31"
    assert len(manifest["firms_sources"]) == 28

    sums = {}
    for line in (OUT_DIR / CHECKSUMS_NAME).read_text(encoding="utf-8").splitlines():
        digest, fname = line.split("  ", 1)
        fpath = OUT_DIR / fname
        assert fpath.is_file()
        assert fpath.stat().st_size < MAX_ASSET_BYTES
        sums[fname] = digest
        assert sha256_file(fpath) == digest

    for asset in manifest["assets"]:
        assert sums[asset["file"]] == asset["sha256"]
        assert (OUT_DIR / asset["file"]).stat().st_size == asset["bytes"]


@pytest.mark.skipif(not HAS_BUILT_EXPORT, reason="Full effis-export cache not built locally")
def test_release_cross_checks_against_effis_profiles_and_sql_nulls():
    ref = json.loads((EFFIS_PROFILES_DIR / "summary.json").read_bytes())
    manifest = json.loads((OUT_DIR / MANIFEST_NAME).read_bytes())
    s = manifest["summary"]
    assert s["records"] == ref["records"] == 109_675
    assert s["complete_interval"] == ref["completeInterval"] == 89_485
    assert s["linked_interval"] == ref["linkedInterval"] == 47_703
    assert s["linked_prior"] == ref["linkedPrior"] == 5_271
    assert s["detections_interval"] == ref["detectionsInterval"] == 631_365
    assert s["detections_prior"] == ref["detectionsPrior"] == 25_448
    assert s["firms_associations_total"] == 656_813
    assert s["missing_cover"] == ref["missingCover"] == 1_881

    with sqlite3.connect(OUT_DIR / GPKG_NAME) as db:
        assert db.execute("PRAGMA integrity_check").fetchall() == [("ok",)]
        assert db.execute(f"SELECT count(*) FROM {GPKG_LAYER_PERIMETERS}").fetchone()[0] == 109_675
        assert db.execute(f"SELECT count(*) FROM {GPKG_LAYER_FIRMS}").fetchone()[0] == 656_813
        # Explicit NULL on incomplete vs explicit 0 on complete zero-detection
        assert (
            db.execute(
                f"SELECT count(*) FROM {GPKG_LAYER_PERIMETERS} WHERE firms_complete = 0 AND firms_detections_total IS NULL"
            ).fetchone()[0]
            == 20_190
        )
        assert (
            db.execute(
                f"SELECT count(*) FROM {GPKG_LAYER_PERIMETERS} WHERE firms_complete = 1 AND firms_detections_total = 0"
            ).fetchone()[0]
            == 40_171
        )
        assert (
            db.execute(
                f"SELECT count(*) FROM {GPKG_LAYER_PERIMETERS} WHERE country_raw IS NULL"
            ).fetchone()[0]
            == 3
        )

    # GeoParquet 1.1.0 metadata checks
    for name in (PARQUET_PERIMETERS_NAME, PARQUET_FIRMS_NAME):
        pf = pq.ParquetFile(OUT_DIR / name)
        geo = json.loads(pf.schema_arrow.metadata[b"geo"].decode("utf-8"))
        assert geo["version"] == "1.1.0"
        assert "bbox" in pf.schema_arrow.names


@pytest.mark.skipif(not HAS_BUILT_EXPORT, reason="Full effis-export cache not built locally")
def test_worked_example_la_carolina_281119_zip(tmp_path: Path):
    stats = verify_worked_example_zip(
        OUT_DIR / EXAMPLE_ZIP_NAME, scenes_dir=EFFIS_SCENES_DIR
    )
    assert stats == {"effis_id": EXAMPLE_EFFIS_ID, "daily_rows": 8, "detections": 0, "weather_hours": 24}

    # Re-extracting 281119 offline must produce byte-for-byte identical SHA-256
    rebuilt = tmp_path / EXAMPLE_ZIP_NAME
    extract_case(EXAMPLE_EFFIS_ID, source=OUT_DIR / GPKG_NAME, output=rebuilt, scenes_dir=EFFIS_SCENES_DIR)
    assert sha256_file(rebuilt) == sha256_file(OUT_DIR / EXAMPLE_ZIP_NAME)


@pytest.mark.skipif(not HAS_BUILT_EXPORT, reason="Full effis-export cache not built locally")
def test_extract_real_edge_cases_from_gpkg_and_parquet(tmp_path: Path):
    gpkg = OUT_DIR / GPKG_NAME
    pq_perim = OUT_DIR / PARQUET_PERIMETERS_NAME

    # Pick one real shared-observation EFFIS id and one real missing-cover complete id from SQLite
    with sqlite3.connect(gpkg) as db:
        shared_id = db.execute(
            f"SELECT effis_id FROM {GPKG_LAYER_FIRMS} WHERE shared_perimeter_count > 1 ORDER BY effis_id_int LIMIT 1"
        ).fetchone()[0]
        missing_cover_id = db.execute(
            f"SELECT effis_id FROM {GPKG_LAYER_PERIMETERS} WHERE cover_available = 0 AND firms_complete = 1 ORDER BY effis_id_int LIMIT 1"
        ).fetchone()[0]
        zero_source_ha_id = db.execute(
            f"SELECT effis_id FROM {GPKG_LAYER_PERIMETERS} WHERE source_area_ha = 0 AND geometry_valid_area = 1 AND firms_complete = 1 ORDER BY effis_id_int LIMIT 1"
        ).fetchone()[0]

    edge_ids = [
        "281119",          # La Carolina: complete, 0 detections, local scene
        "278475",          # Ourense 2025: multi-day, many MODIS+VIIRS detections
        shared_id,         # Shared FIRMS observations across overlapping EFFIS perimeters
        missing_cover_id,  # Explicit NULL CORINE land cover
        zero_source_ha_id, # Source AREA_HA=0 with positive geometry_area_ha
        "227378",          # Degenerate <1 m² geometry (2024)
        "558947",          # Degenerate <1 m² geometry + post-cutoff (2026)
        "574984",          # Post-cutoff + NULL COUNTRY
    ]

    for eid in edge_ids:
        zg = tmp_path / f"gpkg-{eid}.zip"
        zp = tmp_path / f"pq-{eid}.zip"
        mg = extract_case(eid, source=gpkg, output=zg, scenes_dir=EFFIS_SCENES_DIR)
        mp = extract_case(eid, source=pq_perim, output=zp, scenes_dir=EFFIS_SCENES_DIR)
        assert mg["firms_linkage"]["firms_status"] == mp["firms_linkage"]["firms_status"]
        assert mg["firms_linkage"]["detections_total"] == mp["firms_linkage"]["detections_total"]
        with ZipFile(zg) as zfg, ZipFile(zp) as zfp:
            assert zfg.read("perimeter.geojson") == zfp.read("perimeter.geojson")
            assert zfg.read("daily.csv") == zfp.read("daily.csv")
            if mg["firms_linkage"]["firms_complete"]:
                assert zfg.read("detections.csv") == zfp.read("detections.csv")
                assert zfg.read("detections.geojson") == zfp.read("detections.geojson")
            else:
                assert "detections.csv" not in zfg.namelist()
                assert "detections.csv" not in zfp.namelist()
