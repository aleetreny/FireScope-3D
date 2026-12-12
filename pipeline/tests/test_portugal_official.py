"""Offline verification tests for the independent Portugal official ICNF burned-area dataset."""

from __future__ import annotations

import csv
import json
import re
from collections import Counter

import duckdb
import geopandas as gpd
import pyarrow.parquet as pq
import pytest
import shapely as sh
from shapely.geometry import Point, Polygon

from pipeline.portugal_official.build import (
    CHECKSUMS_NAME,
    CSV_INDEX_NAME,
    INDEX_COLUMNS,
    JSON_INDEX_NAME,
    MAX_FILE_BYTES,
    PARQUET_NAME,
    classify_duration_flags,
    extract_source_feature_key,
    repair_to_multipolygon,
    screen_text_for_pii,
)
from pipeline.portugal_official.sources import (
    LAYERS,
    OUT,
    WFS_ENDPOINT,
    LayerSpec,
    sha256_file,
)

PARQUET_PATH = OUT / PARQUET_NAME
CSV_PATH = OUT / CSV_INDEX_NAME
JSON_PATH = OUT / JSON_INDEX_NAME
CHECKSUMS_PATH = OUT / CHECKSUMS_NAME

# Verified live WFS GetFeature counts across all 20 layers (snapshot 12 December 2026).
EXPECTED_LAYER_COUNTS: dict[str, int] = {
    "BDG:ardida_1975_1989": 12654,
    "BDG:ardida_1990_1999": 10564,
    "BDG:ardida_2000_2008": 10981,
    "BDG:ardida_2009": 1441,
    "BDG:ardida_2010": 2513,
    "BDG:ardida_2011": 3686,
    "BDG:ardida_2012": 2971,
    "BDG:ardida_2013": 3150,
    "BDG:ardida_2014": 1100,
    "BDG:ardida_2015": 1651,
    "BDG:ardida_2016": 2838,
    "BDG:ardida_2017": 2765,
    "BDG:ardida_2018": 537,
    "BDG:ardida_2019": 1725,
    "BDG:ardida_2020": 1777,
    "BDG:ardida_2021": 918,
    "BDG:ardida_2022": 1786,
    "BDG:ardida_2023": 1736,
    "BDG:ardida_2024": 1558,
    "BDG:ardida_2025": 2084,
}


# ---------------------------------------------------------------------------
# Pure unit tests (require no cached files)
# ---------------------------------------------------------------------------


def test_extract_source_feature_key():
    s2025 = LayerSpec("BDG:ardida_2025", "ardida_2025", 2025, 2025, True)
    assert extract_source_feature_key(s2025, {"id": "ardida_2025.110660", "properties": {}}) == "110660"

    s2022 = LayerSpec("BDG:ardida_2022", "ardida_2022", 2022, 2022, True)
    assert (
        extract_source_feature_key(
            s2022,
            {"id": "ardida_2022.fid-random", "properties": {"id": 59924}},
        )
        == "59924"
    )

    with pytest.raises(ValueError):
        extract_source_feature_key(s2025, {"id": "ardida_2025.fid-random", "properties": {}})
    with pytest.raises(ValueError):
        extract_source_feature_key(s2022, {"id": "ardida_2022.fid-random", "properties": {}})


def test_repair_to_multipolygon():
    # Self-intersecting bowtie polygon with Z coordinates
    bowtie = Polygon([(0, 0, 5), (2, 2, 5), (2, 0, 5), (0, 2, 5), (0, 0, 5)])
    assert not bowtie.is_valid
    repaired, was_repaired = repair_to_multipolygon(bowtie)
    assert was_repaired is True
    assert repaired.is_valid
    assert repaired.geom_type == "MultiPolygon"
    assert not sh.has_z(repaired)
    assert repaired.area == pytest.approx(2.0)

    with pytest.raises(ValueError):
        repair_to_multipolygon(Point(0, 0))


def test_classify_duration_flags():
    # Normal duration
    mins, flags = classify_duration_flags("2025-07-01T10:00:00Z", "2025-07-01T11:30:00Z", 90)
    assert mins == 90 and flags == []

    # Autumn DST transition in Europe/Lisbon (2017-10-28 WEST -> 2017-10-29 WET)
    mins, flags = classify_duration_flags("2017-10-28T22:40:00Z", "2017-10-29T01:50:00Z", 130)
    assert mins == 190 and flags == ["dst_duration_offset"]

    # Spring DST transition in Europe/Lisbon (2019-03-30 WET -> 2019-03-31 WEST)
    mins, flags = classify_duration_flags("2019-03-30T22:37:00Z", "2019-03-31T01:30:00Z", 233)
    assert mins == 173 and flags == ["dst_duration_offset"]

    # Midnight-truncated local WEST date-only timestamps (23:00Z = 00:00 WEST)
    mins, flags = classify_duration_flags("2025-07-04T23:00:00Z", "2025-07-04T23:00:00Z", 167)
    assert mins == 0 and flags == ["midnight_truncated_timestamps"]

    # Reversed timestamps rejected
    with pytest.raises(ValueError):
        classify_duration_flags("2025-07-02T10:00:00Z", "2025-07-01T10:00:00Z", 60)


def test_screen_text_for_pii():
    clean = {
        "nuts3": "Viseu Dão Lafões",
        "district": "Viseu",
        "municipality": "Vila Nova de Paiva",
        "parish": "União das freguesias de Vila Nova de Paiva, Alhais e Fráguas",
        "cause_type": "Negligente",
        "cause_desc": "Queimadas de sobrantes florestais ou agrícolas",
    }
    assert screen_text_for_pii(clean) == []
    assert screen_text_for_pii({"parish": "contact user@example.pt"})
    assert screen_text_for_pii({"parish": "tel 912 345 678"})
    assert screen_text_for_pii({"parish": "Rua X 4805-251"})
    assert screen_text_for_pii({"parish": "NIF 123456789"})


# ---------------------------------------------------------------------------
# Offline artifact integrity, metadata, privacy, and geometry checks
# ---------------------------------------------------------------------------


@pytest.mark.skipif(not OUT.exists(), reason="release not staged, see Tests workflow")
def test_artifacts_checksums_and_size_budgets():
    for path in (PARQUET_PATH, CSV_PATH, JSON_PATH, CHECKSUMS_PATH):
        assert path.exists(), f"Missing artifact: {path}"
        assert 0 < path.stat().st_size < MAX_FILE_BYTES

    checksum_lines = [
        line.strip().split("  ", 1)
        for line in CHECKSUMS_PATH.read_text(encoding="utf-8").splitlines()
        if line.strip()
    ]
    checksum_map = {name: digest for digest, name in checksum_lines}
    assert set(checksum_map) == {PARQUET_NAME, CSV_INDEX_NAME, JSON_INDEX_NAME}
    for name, expected_sha in checksum_map.items():
        assert sha256_file(OUT / name) == expected_sha

    index = json.loads(JSON_PATH.read_text(encoding="utf-8"))
    for name in (PARQUET_NAME, CSV_INDEX_NAME):
        assert index["artifacts"][name]["sha256"] == checksum_map[name]
        assert index["artifacts"][name]["bytes"] == (OUT / name).stat().st_size


@pytest.mark.skipif(not OUT.exists(), reason="release not staged, see Tests workflow")
def test_index_metadata_legal_and_independence():
    index = json.loads(JSON_PATH.read_text(encoding="utf-8"))
    assert index["country"] == "PT"
    assert index["independent_from_other_catalogues"] is True
    assert index["source_endpoint"] == WFS_ENDPOINT
    assert index["native_crs"] == "EPSG:3763"
    assert index["output_crs"] == "EPSG:4326"
    assert index["period"] == {"start_year": 1975, "end_year": 2025, "distinct_years": 51}
    assert index["counts"]["total_records"] == 68435
    assert index["counts"]["layers_count"] == 20
    assert index["counts"]["legacy_schema_records_1975_2013"] == 47960
    assert index["counts"]["sgif_schema_records_2014_2025"] == 20475
    assert index["counts"]["records_with_cod_sgif"] == 19574
    assert index["counts"]["distinct_cod_sgif"] == 19574
    assert index["counts"]["records_with_cod_anepc"] == 19568
    assert index["counts"]["distinct_cod_anepc"] == 19568
    assert index["counts"]["records_with_start_utc"] == 19575
    assert index["counts"]["records_with_cause_type"] == 18955

    assert [layer["type_name"] for layer in index["layers"]] == [s.type_name for s in LAYERS]
    assert {
        layer["type_name"]: layer["record_count"] for layer in index["layers"]
    } == EXPECTED_LAYER_COUNTS
    assert [y["year"] for y in index["years"]] == list(range(1975, 2026))
    assert sum(y["record_count"] for y in index["years"]) == 68435

    legal = index["legal_and_reuse"]
    assert legal["wfs_fees"] == "sem restrições"
    assert legal["wfs_access_constraints"] == "Nenhum"
    assert legal["snig_access_constraint"] == "Acesso público sem restrições"
    assert "Sem restrições" in legal["snig_use_constraints"]
    assert legal["dados_gov_license_field"] == "notspecified"
    assert "icnf_sgif_xlsx_portal" in legal["evaluated_non_redistributed_alternatives"]
    assert "icnf_sgif_xml_webservice" in legal["evaluated_non_redistributed_alternatives"]
    assert "PI_Local" in index["excluded_raw_fields"]


@pytest.mark.skipif(not OUT.exists(), reason="release not staged, see Tests workflow")
def test_geoparquet_duckdb_and_csv_consistency_and_privacy():
    pf = pq.ParquetFile(PARQUET_PATH)
    geo_meta = json.loads(pf.schema_arrow.metadata[b"geo"])
    assert geo_meta["version"] == "1.1.0"
    assert geo_meta["primary_column"] == "geometry"
    assert "covering" in geo_meta["columns"]["geometry"]

    # Privacy and independence schema guards
    lower_cols = {c.lower() for c in pf.schema_arrow.names}
    for forbidden in ("pi_local", "operador", "email", "phone", "nif", "globfire", "effis"):
        assert not any(forbidden in col for col in lower_cols), f"Forbidden column match: {forbidden}"

    con = duckdb.connect()
    row = con.execute(
        f"""
        SELECT
            count(*),
            count(DISTINCT record_id),
            min(year),
            max(year),
            round(sum(area_ha_sig), 3),
            round(sum(area_ha_epsg3763), 3),
            round(sum(area_ha_epsg3035), 3),
            count(cod_sgif),
            count(DISTINCT cod_sgif),
            count(cod_anepc),
            count(DISTINCT cod_anepc)
        FROM read_parquet('{PARQUET_PATH}')
        """
    ).fetchone()
    index = json.loads(JSON_PATH.read_text(encoding="utf-8"))
    assert row == (
        68435,
        68435,
        1975,
        2025,
        index["area_totals_ha"]["sum_area_ha_sig"],
        index["area_totals_ha"]["sum_area_ha_epsg3763"],
        index["area_totals_ha"]["sum_area_ha_epsg3035"],
        19574,
        19574,
        19568,
        19568,
    )

    # Verify CSV index matches Parquet row count, column order, IDs, and has zero PII
    with CSV_PATH.open(encoding="utf-8", newline="") as fh:
        reader = csv.DictReader(fh)
        assert tuple(reader.fieldnames or ()) == INDEX_COLUMNS
        csv_ids = []
        layer_counts: Counter[str] = Counter()
        flag_counts: Counter[str] = Counter()
        for r in reader:
            csv_ids.append(r["record_id"])
            assert re.fullmatch(
                r"pt-icnf-ardida_(?:1975_1989|1990_1999|2000_2008|20[0-2][0-9])-[0-9]+",
                r["record_id"],
            )
            layer_counts[r["source_layer"]] += 1
            if r["quality_flags"]:
                for fl in r["quality_flags"].split(","):
                    flag_counts[fl] += 1
            if r["start_utc"] and r["end_utc"]:
                assert r["start_utc"] <= r["end_utc"]
            if r["has_sgif_schema"] == "False":
                assert r["cod_sgif"] == "" and r["start_utc"] == "" and r["cause_type"] == ""
            assert not screen_text_for_pii(r), f"PII pattern found in {r['record_id']}"

    assert len(csv_ids) == 68435 and len(set(csv_ids)) == 68435
    assert dict(layer_counts) == EXPECTED_LAYER_COUNTS
    assert dict(flag_counts) == index["quality_audit"]["quality_flags"]
    assert flag_counts["geometry_repaired"] == 1478
    assert flag_counts["dst_duration_offset"] == 12
    assert flag_counts["midnight_truncated_timestamps"] == 16
    assert flag_counts["no_sgif_link"] == 901
    assert flag_counts["sgif_partial_attributes"] == 6
    assert flag_counts["date_without_sgif_id"] == 7

    pq_ids = [
        r[0] for r in con.execute(f"SELECT record_id FROM read_parquet('{PARQUET_PATH}')").fetchall()
    ]
    assert csv_ids == pq_ids


@pytest.mark.skipif(not OUT.exists(), reason="release not staged, see Tests workflow")
def test_all_geometries_valid_bounded_and_area_consistent():
    gdf = gpd.read_parquet(PARQUET_PATH)
    assert len(gdf) == 68435
    assert gdf.crs is not None and gdf.crs.to_epsg() == 4326

    geoms = gdf.geometry.to_numpy()
    assert not sh.is_missing(geoms).any()
    assert not sh.is_empty(geoms).any()
    assert not sh.has_z(geoms).any()
    assert set(sh.get_type_id(geoms)) == {6}  # MultiPolygon only
    assert sh.is_valid(geoms).all()

    bounds = sh.bounds(geoms)
    assert (bounds[:, 0] >= -9.6).all() and (bounds[:, 2] <= -6.1).all()
    assert (bounds[:, 1] >= 36.9).all() and (bounds[:, 3] <= 42.2).all()

    # Every representative point sits within its polygon (allowing 1e-5 deg rounding tolerance)
    reps = sh.points(gdf["rep_lon"].to_numpy(), gdf["rep_lat"].to_numpy())
    assert (sh.distance(geoms, reps) <= 1e-5).all()

    # Area consistency across all 68,435 polygons
    area_sig = gdf["area_ha_sig"].to_numpy()
    area_3763 = gdf["area_ha_epsg3763"].to_numpy()
    area_3035 = gdf["area_ha_epsg3035"].to_numpy()
    assert (area_sig > 0).all()
    assert (area_3763 > 0).all()
    assert (area_3035 > 0).all()
    rel_diff = (
        abs(area_sig - area_3763) / gdf[["area_ha_sig", "area_ha_epsg3763"]].max(axis=1).to_numpy()
    )
    assert (rel_diff <= 0.002).all()
