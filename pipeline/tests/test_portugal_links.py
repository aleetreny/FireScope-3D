"""Offline unit and artifact-integrity tests for the PT-FireSprd v2 ↔ ICNF cross-reference.

All tests run completely offline without data/cache/ or data/raw/, using:
1. Small synthetic in-memory geometries to validate equal-area IoU, ID linking,
   1:N split detection, N:1 shared perimeters, ID divergence, date discrepancies,
   non-identity flags, and PII rejection.
2. Verification of the committed outputs under data/processed/portugal-links/
   against data/processed/euro-atlas/index.json and SHA256SUMS.
"""

from __future__ import annotations

import csv
import json
from collections import Counter
from pathlib import Path

import pandas as pd
import pytest
import shapely as sh
from pyproj import Transformer
from shapely import wkb
from shapely.geometry import MultiPolygon, Polygon

from pipeline.portugal_links.build import (
    CANDIDATES_CSV_NAME,
    CANDIDATE_COLUMNS,
    CHECKSUMS_NAME,
    DEFAULT_EURO_ATLAS_DIR,
    EQUAL_AREA_CRS,
    ICNF_DOWNLOAD_DATE,
    ICNF_TERMS_URL,
    ICNF_WFS_ENDPOINT,
    INDEX_JSON_NAME,
    MAX_TOTAL_BYTES,
    OUT_DIR,
    PT_FIRESPRD_CREDIT,
    PT_FIRESPRD_LICENSE,
    PT_FIRESPRD_TITLE,
    PT_FIRESPRD_ZENODO_URL,
    SUMMARY_COLUMNS,
    SUMMARY_CSV_NAME,
    cross_reference_records,
    normalize_incident_id,
    screen_text_for_pii,
    sha256_file,
    wfs_layer_url,
)

TO_4326 = Transformer.from_crs(3035, 4326, always_xy=True)


def _rect_3035(x0: float, y0: float, x1: float, y1: float) -> Polygon:
    """Create a metric rectangle in EPSG:3035 near central Portugal."""
    return Polygon([(x0, y0), (x1, y0), (x1, y1), (x0, y1), (x0, y0)])


def _make_pt(
    pt_id: str,
    geom_3035: Polygon,
    *,
    year: int = 2024,
    inc_ids: list[str] | None = None,
    cat_start: str = "2024-08-10",
    cat_end: str = "2024-08-11",
    zone_start: str | None = "2024-08-10T10:00Z",
    step_start: str = "2024-08-10T12:00Z",
    step_end: str = "2024-08-11T12:00Z",
    name: str = "Test · Parish",
) -> dict[str, object]:
    wgs = sh.transform(geom_3035, TO_4326.transform, interleaved=False)
    return {
        "pt_id": pt_id,
        "pt_source_name": f"Test_{pt_id}",
        "pt_name": name,
        "pt_year": year,
        "pt_confidence": 4,
        "pt_reported_ha": round(geom_3035.area / 10_000.0, 2),
        "pt_catalogue_start": cat_start,
        "pt_catalogue_end": cat_end,
        "pt_zone_start_utc": zone_start,
        "pt_step_start_utc": step_start,
        "pt_step_end_utc": step_end,
        "pt_incident_ids": list(inc_ids or []),
        "geometry_3035": geom_3035,
        "bounds_wgs84": wgs.bounds,
    }


def _make_icnf_df(rows: list[dict[str, object]]) -> pd.DataFrame:
    prepared = []
    for r in rows:
        geom_3035 = r["geom_3035"]
        geom_wgs = sh.transform(geom_3035, TO_4326.transform, interleaved=False)
        mp_wgs = MultiPolygon([geom_wgs]) if geom_wgs.geom_type == "Polygon" else geom_wgs
        minx, miny, maxx, maxy = mp_wgs.bounds
        area_ha = geom_3035.area / 10_000.0
        prepared.append(
            {
                "record_id": r["record_id"],
                "source_layer": r.get("source_layer", f"BDG:ardida_{r.get('year', 2024)}"),
                "year": int(r.get("year", 2024)),
                "cod_sgif": r.get("cod_sgif"),
                "cod_anepc": r.get("cod_anepc"),
                "start_utc": r.get("start_utc"),
                "end_utc": r.get("end_utc"),
                "district": r.get("district", "Viseu"),
                "municipality": r.get("municipality", "Vila Nova de Paiva"),
                "parish": r.get("parish", "Alhais"),
                "cause_type": r.get("cause_type", "Negligente"),
                "area_ha_sig": area_ha,
                "area_ha_epsg3035": area_ha,
                "area_ha_sgif": area_ha,
                "bbox_min_lon": minx,
                "bbox_min_lat": miny,
                "bbox_max_lon": maxx,
                "bbox_max_lat": maxy,
                "quality_flags": r.get("quality_flags", ""),
                "geometry": wkb.dumps(mp_wgs),
            }
        )
    return pd.DataFrame(prepared)


# ---------------------------------------------------------------------------
# Suite A: Synthetic offline unit tests (require zero cached or repo files)
# ---------------------------------------------------------------------------


def test_normalize_incident_id_and_pii_screening():
    assert normalize_incident_id("2022_10_0042647") == "2022100042647"
    assert normalize_incident_id("  20241152423 ") == "20241152423"
    assert normalize_incident_id("") is None
    assert normalize_incident_id(None) is None

    # 13-digit official ANEPC incident IDs must NOT trigger Portuguese 9-digit phone regex.
    clean = {
        "pt_name": "Oliveira de Frades · Arcozelo das Maias",
        "icnf_district": "Viseu",
        "icnf_municipality": "Oliveira de Frades",
        "icnf_parish": "Arcozelo das Maias",
        "review_notes": "Dominant polygon carries cod_anepc=2017180056272 (IoU 0.912).",
    }
    assert screen_text_for_pii(clean) == []

    # Real PII patterns MUST trigger findings.
    assert screen_text_for_pii({"icnf_parish": "contact user@example.pt"}) == ["icnf_parish:email"]
    assert screen_text_for_pii({"icnf_parish": "tel 912 345 678"}) == ["icnf_parish:phone"]
    assert screen_text_for_pii({"icnf_parish": "Rua Principal 4805-251"}) == [
        "icnf_parish:postal_code"
    ]
    assert screen_text_for_pii({"review_notes": "NIF 123456789"}) == ["review_notes:nif"]


def test_synthetic_1to1_id_and_normalized_sgif_match():
    base_x, base_y = 2_800_000.0, 2_050_000.0
    pt_geom = _rect_3035(base_x, base_y, base_x + 1000.0, base_y + 1000.0)  # 100 ha
    icnf_geom = _rect_3035(base_x, base_y, base_x + 950.0, base_y + 1000.0)  # 95 ha -> IoU = 0.95

    pts = [_make_pt("pt-t01", pt_geom, year=2022, inc_ids=["2022100042647"], cat_start="2022-07-12", cat_end="2022-07-13", zone_start="2022-07-12T11:00Z", step_start="2022-07-12T12:00Z", step_end="2022-07-13T12:00Z")]
    icnf_df = _make_icnf_df(
        [
            {
                "record_id": "pt-icnf-ardida_2022-1",
                "year": 2022,
                "cod_sgif": "2022_10_0042647",
                "cod_anepc": "2022100042647",
                "start_utc": "2022-07-12T11:06:00Z",
                "end_utc": "2022-07-13T10:00:00Z",
                "geom_3035": icnf_geom,
            }
        ]
    )
    summary, candidates, stats = cross_reference_records(pts, icnf_df)
    assert len(summary) == 1 and len(candidates) == 1
    row = summary[0]
    assert row["is_identity_claim"] is False
    assert row["link_class"] == "id_and_geometry_1to1"
    assert row["cardinality_type"] == "1:1"
    assert row["id_link_status"] == "all_ids_matched"
    assert row["split_record_flag"] is False
    assert row["date_discrepancy_flag"] is False
    assert row["id_union_iou_epsg3035"] == pytest.approx(0.95, abs=1e-3)
    assert candidates[0]["id_match_type"] == "anepc_and_sgif"
    assert candidates[0]["is_identity_claim"] is False
    assert stats["pii_screen_matches"] == 0


def test_synthetic_split_1toN_explicit_and_implicit():
    base_x, base_y = 2_810_000.0, 2_060_000.0
    # PT 1: Explicit 2 incident IDs matching 2 contiguous ICNF halves (union IoU = 1.0)
    pt1_geom = _rect_3035(base_x, base_y, base_x + 2000.0, base_y + 1000.0)
    ic1_a = _rect_3035(base_x, base_y, base_x + 1200.0, base_y + 1000.0)
    ic1_b = _rect_3035(base_x + 1200.0, base_y, base_x + 2000.0, base_y + 1000.0)

    # PT 2: 1 incident ID matching 65% + 1 contemporaneous unlinked polygon matching 35%
    bx2 = base_x + 50_000.0
    pt2_geom = _rect_3035(bx2, base_y, bx2 + 1000.0, base_y + 1000.0)
    ic2_id = _rect_3035(bx2, base_y, bx2 + 650.0, base_y + 1000.0)
    ic2_extra = _rect_3035(bx2 + 650.0, base_y, bx2 + 1000.0, base_y + 1000.0)

    pts = [
        _make_pt("pt-s1", pt1_geom, inc_ids=["20240000001", "20240000002"]),
        _make_pt("pt-s2", pt2_geom, inc_ids=["20240000003"]),
    ]
    icnf_df = _make_icnf_df(
        [
            {
                "record_id": "pt-icnf-ardida_2024-10",
                "cod_sgif": "20240000001",
                "cod_anepc": "20240000001",
                "start_utc": "2024-08-10T10:00:00Z",
                "end_utc": "2024-08-11T10:00:00Z",
                "geom_3035": ic1_a,
            },
            {
                "record_id": "pt-icnf-ardida_2024-11",
                "cod_sgif": "20240000002",
                "cod_anepc": "20240000002",
                "start_utc": "2024-08-10T11:00:00Z",
                "end_utc": "2024-08-11T12:00:00Z",
                "geom_3035": ic1_b,
            },
            {
                "record_id": "pt-icnf-ardida_2024-20",
                "cod_sgif": "20240000003",
                "cod_anepc": "20240000003",
                "start_utc": "2024-08-10T10:00:00Z",
                "end_utc": "2024-08-11T12:00:00Z",
                "geom_3035": ic2_id,
            },
            {
                "record_id": "pt-icnf-ardida_2024-21",
                "cod_sgif": None,
                "cod_anepc": None,
                "start_utc": None,
                "end_utc": None,
                "geom_3035": ic2_extra,
            },
        ]
    )
    summary, _, _ = cross_reference_records(pts, icnf_df)
    by_id = {r["pt_id"]: r for r in summary}

    assert by_id["pt-s1"]["link_class"] == "id_and_geometry_split_1toN"
    assert by_id["pt-s1"]["cardinality_type"] == "1:N_split_icnf"
    assert by_id["pt-s1"]["split_record_flag"] is True
    assert by_id["pt-s1"]["id_union_iou_epsg3035"] == pytest.approx(1.0, abs=1e-3)

    assert by_id["pt-s2"]["link_class"] == "id_and_geometry_split_1toN"
    assert by_id["pt-s2"]["id_union_iou_epsg3035"] == pytest.approx(0.65, abs=1e-3)
    assert by_id["pt-s2"]["combined_union_iou_epsg3035"] == pytest.approx(1.0, abs=1e-3)
    assert by_id["pt-s2"]["split_component_count"] == 2


def test_synthetic_shared_Nto1_complex_and_id_divergence():
    base_x, base_y = 2_820_000.0, 2_070_000.0
    # Shared merged ICNF polygon covering two distinct PT reconstructions (N:1)
    icnf_merged = _rect_3035(base_x, base_y, base_x + 2000.0, base_y + 1000.0)
    pt_a = _rect_3035(base_x, base_y, base_x + 1000.0, base_y + 1000.0)
    pt_b = _rect_3035(base_x + 1000.0, base_y, base_x + 2000.0, base_y + 1000.0)

    # ID-divergent case: ID points to tiny 1% precursor while 95% overlaps another polygon
    bx3 = base_x + 50_000.0
    pt_div = _rect_3035(bx3, base_y, bx3 + 1000.0, base_y + 1000.0)
    ic_tiny = _rect_3035(bx3, base_y, bx3 + 100.0, base_y + 100.0)  # 1% of pt_div
    ic_main = _rect_3035(bx3, base_y, bx3 + 950.0, base_y + 1000.0)  # 95% of pt_div

    pts = [
        _make_pt("pt-c1", pt_a, inc_ids=["20240000101"]),
        _make_pt("pt-c2", pt_b, inc_ids=["20240000102"]),
        _make_pt("pt-c3", pt_div, inc_ids=["20240000201"]),
    ]
    icnf_df = _make_icnf_df(
        [
            {
                "record_id": "pt-icnf-ardida_2024-101",
                "cod_sgif": "20240000101",
                "cod_anepc": "20240000101",
                "start_utc": "2024-08-10T10:00:00Z",
                "end_utc": "2024-08-11T12:00:00Z",
                "geom_3035": icnf_merged,
            },
            {
                "record_id": "pt-icnf-ardida_2024-201",
                "cod_sgif": "20240000201",
                "cod_anepc": "20240000201",
                "start_utc": "2024-08-10T10:00:00Z",
                "end_utc": "2024-08-10T14:00:00Z",
                "geom_3035": ic_tiny,
            },
            {
                "record_id": "pt-icnf-ardida_2024-202",
                "cod_sgif": "20240000202",
                "cod_anepc": "20240000202",
                "start_utc": "2024-08-10T16:00:00Z",
                "end_utc": "2024-08-11T18:00:00Z",
                "geom_3035": ic_main,
            },
        ]
    )
    summary, _, _ = cross_reference_records(pts, icnf_df)
    by_id = {r["pt_id"]: r for r in summary}

    assert by_id["pt-c1"]["link_class"] == "complex_shared_or_conflicting_perimeter"
    assert by_id["pt-c2"]["link_class"] == "complex_shared_or_conflicting_perimeter"
    assert by_id["pt-c1"]["shared_icnf_peer_pt_ids"] == "pt-c2"
    assert by_id["pt-c2"]["shared_icnf_peer_pt_ids"] == "pt-c1"

    assert by_id["pt-c3"]["link_class"] == "complex_shared_or_conflicting_perimeter"
    assert by_id["pt-c3"]["best_icnf_record_id"] == "pt-icnf-ardida_2024-202"
    assert by_id["pt-c3"]["id_union_iou_epsg3035"] == pytest.approx(0.01, abs=1e-3)
    assert "diverges from dominant spatial overlap" in by_id["pt-c3"]["review_notes"]


def test_synthetic_spatial_only_date_discrepancies_and_unmatched():
    base_x, base_y = 2_830_000.0, 2_080_000.0
    g1 = _rect_3035(base_x, base_y, base_x + 1000.0, base_y + 1000.0)
    g2 = _rect_3035(base_x + 30_000.0, base_y, base_x + 31_000.0, base_y + 1000.0)
    g3 = _rect_3035(base_x + 60_000.0, base_y, base_x + 61_000.0, base_y + 1000.0)
    g4 = _rect_3035(base_x + 90_000.0, base_y, base_x + 91_000.0, base_y + 1000.0)

    pts = [
        # Unlinked ICNF polygon (no_sgif_link)
        _make_pt("pt-u1", g1, inc_ids=["20240000301"]),
        # Conflicting ANEPC ID + 8-day date conflict
        _make_pt("pt-u2", g2, inc_ids=["20240000302"], cat_start="2024-09-06", cat_end="2024-09-07", zone_start="2024-09-06T12:00Z", step_start="2024-09-06T14:00Z", step_end="2024-09-07T14:00Z"),
        # No spatial or ID match at all
        _make_pt("pt-u3", g3, inc_ids=["20240000303"]),
        # Reversed catalogue dates + swapped step/zone date + late ICNF closure
        _make_pt(
            "pt-u4",
            g4,
            inc_ids=["20240000304"],
            cat_start="2024-08-06",
            cat_end="2024-08-05",
            zone_start="2024-06-08T14:55Z",
            step_start="2024-06-08T15:20Z",
            step_end="2024-06-08T16:40Z",
        ),
    ]
    icnf_df = _make_icnf_df(
        [
            {
                "record_id": "pt-icnf-ardida_2024-301",
                "cod_sgif": None,
                "cod_anepc": None,
                "start_utc": None,
                "end_utc": None,
                "quality_flags": "no_sgif_link",
                "geom_3035": g1,
            },
            {
                "record_id": "pt-icnf-ardida_2024-302",
                "cod_sgif": "20249999999",
                "cod_anepc": "20249999999",
                "start_utc": "2024-08-29T19:40:00Z",
                "end_utc": "2024-08-29T21:36:00Z",
                "geom_3035": g2,
            },
            {
                "record_id": "pt-icnf-ardida_2024-304",
                "cod_sgif": "20240000304",
                "cod_anepc": "20240000304",
                "start_utc": "2024-08-06T14:55:00Z",
                "end_utc": "2024-08-06T17:29:00Z",
                "geom_3035": g4,
            },
        ]
    )
    summary, _, _ = cross_reference_records(pts, icnf_df)
    by_id = {r["pt_id"]: r for r in summary}

    assert by_id["pt-u1"]["link_class"] == "spatial_only_unlinked_icnf"
    assert by_id["pt-u1"]["date_discrepancy_flags"] == "icnf_missing_dates"

    assert by_id["pt-u2"]["link_class"] == "spatial_only_id_or_date_conflict"
    assert "spatial_candidate_date_conflict" in by_id["pt-u2"]["date_discrepancy_flags"]
    assert by_id["pt-u2"]["start_diff_days_icnf_minus_pt_cat"] == -8

    assert by_id["pt-u3"]["link_class"] == "unmatched_or_weak_spatial"
    assert by_id["pt-u3"]["cardinality_type"] == "1:0_unmatched"

    u4_flags = set(by_id["pt-u4"]["date_discrepancy_flags"].split(";"))
    assert "pt_catalogue_dates_reversed" in u4_flags
    assert "pt_step_vs_icnf_start_offset" in u4_flags
    assert "pt_zone_vs_icnf_start_offset" in u4_flags
    assert by_id["pt-u4"]["start_diff_days_icnf_minus_pt_step"] == 59


def test_synthetic_pii_rejection():
    base_x, base_y = 2_800_000.0, 2_050_000.0
    geom = _rect_3035(base_x, base_y, base_x + 1000.0, base_y + 1000.0)
    pts = [_make_pt("pt-pii", geom, inc_ids=["20240000999"])]
    icnf_df = _make_icnf_df(
        [
            {
                "record_id": "pt-icnf-ardida_2024-999",
                "cod_sgif": "20240000999",
                "cod_anepc": "20240000999",
                "start_utc": "2024-08-10T10:00:00Z",
                "end_utc": "2024-08-11T10:00:00Z",
                "parish": "Rua das Flores 4805-251",
                "geom_3035": geom,
            }
        ]
    )
    with pytest.raises(ValueError, match="PII screening failed"):
        cross_reference_records(pts, icnf_df)


# ---------------------------------------------------------------------------
# Suite B: Offline integrity checks on committed data/processed/portugal-links/
# (runs without data/cache/ or data/raw/, including on GitHub Linux CI)
# ---------------------------------------------------------------------------


def test_committed_artifacts_checksums_and_size_budget():
    summary_csv = OUT_DIR / SUMMARY_CSV_NAME
    candidates_csv = OUT_DIR / CANDIDATES_CSV_NAME
    index_json = OUT_DIR / INDEX_JSON_NAME
    checksums = OUT_DIR / CHECKSUMS_NAME

    for path in (summary_csv, candidates_csv, index_json, checksums):
        assert path.exists(), f"Missing committed artifact: {path}"
        assert path.stat().st_size > 0

    total_bytes = sum(
        p.stat().st_size for p in (summary_csv, candidates_csv, index_json, checksums)
    )
    assert total_bytes < MAX_TOTAL_BYTES, f"Exceeded 3 MB budget: {total_bytes}"

    checksum_map = {
        name: digest
        for line in checksums.read_text(encoding="utf-8").splitlines()
        if line.strip()
        for digest, name in [line.strip().split("  ", 1)]
    }
    assert set(checksum_map) == {SUMMARY_CSV_NAME, CANDIDATES_CSV_NAME, INDEX_JSON_NAME}
    for name, expected in checksum_map.items():
        assert sha256_file(OUT_DIR / name) == expected

    index = json.loads(index_json.read_text(encoding="utf-8"))
    for name in (SUMMARY_CSV_NAME, CANDIDATES_CSV_NAME):
        assert index["artifacts"][name]["sha256"] == checksum_map[name]
        assert index["artifacts"][name]["bytes"] == (OUT_DIR / name).stat().st_size


def test_committed_attribution_non_identity_and_privacy():
    index = json.loads((OUT_DIR / INDEX_JSON_NAME).read_text(encoding="utf-8"))

    # Non-identity transparency
    assert index["equal_area_crs"] == EQUAL_AREA_CRS
    assert index["non_identity_transparency"]["independent_catalogues"] is True
    assert index["non_identity_transparency"]["is_identity_claim"] is False

    # Required ICNF attribution (layer, date 2026-12-12, WFS URL, condicoes_utilizacao.pdf)
    icnf_attr = index["attribution"]["icnf"]
    assert icnf_attr["downloaded_date"] == ICNF_DOWNLOAD_DATE == "2026-12-12"
    assert icnf_attr["wfs_endpoint"] == ICNF_WFS_ENDPOINT == "https://si.icnf.pt/wfs/areas_ardidas"
    assert icnf_attr["terms_url"] == ICNF_TERMS_URL == "https://geocatalogo.icnf.pt/dados/condicoes_utilizacao.pdf"
    layers = icnf_attr["referenced_layers"]
    assert [l["type_name"] for l in layers] == [f"BDG:ardida_{y}" for y in range(2015, 2025)]
    for layer in layers:
        assert layer["wfs_getfeature_url"] == wfs_layer_url(layer["type_name"])
        assert layer["downloaded_date"] == "2026-12-12"
        assert layer["terms_url"] == ICNF_TERMS_URL

    # Required PT-FireSprd attribution
    pt_attr = index["attribution"]["pt_firesprd"]
    assert pt_attr["dataset"] == PT_FIRESPRD_TITLE
    assert pt_attr["credit"] == PT_FIRESPRD_CREDIT
    assert pt_attr["url"] == PT_FIRESPRD_ZENODO_URL
    assert pt_attr["license"] == PT_FIRESPRD_LICENSE

    # Privacy checks
    assert index["privacy"]["contains_personal_data"] is False
    assert "PI_Local" in index["privacy"]["excluded_fields"]
    assert index["privacy"]["pii_screen_matches"] == 0


def test_committed_csv_coverage_parity_bounds_and_key_exceptions():
    index = json.loads((OUT_DIR / INDEX_JSON_NAME).read_text(encoding="utf-8"))
    euro_index = json.loads((DEFAULT_EURO_ATLAS_DIR / "index.json").read_text(encoding="utf-8"))
    expected_pt_ids = sorted(
        c["id"] for c in euro_index if c.get("source") == PT_FIRESPRD_TITLE
    )
    assert len(expected_pt_ids) == 155

    with (OUT_DIR / SUMMARY_CSV_NAME).open(encoding="utf-8", newline="") as fh:
        reader = csv.DictReader(fh)
        assert tuple(reader.fieldnames or ()) == SUMMARY_COLUMNS
        summary_rows = list(reader)

    with (OUT_DIR / CANDIDATES_CSV_NAME).open(encoding="utf-8", newline="") as fh:
        reader = csv.DictReader(fh)
        assert tuple(reader.fieldnames or ()) == CANDIDATE_COLUMNS
        candidate_rows = list(reader)

    # Guard against forbidden personal columns
    for cols in (SUMMARY_COLUMNS, CANDIDATE_COLUMNS):
        lower = {c.lower() for c in cols}
        for forbidden in ("pi_local", "operador", "email", "phone", "nif"):
            assert not any(forbidden in col for col in lower)

    # Exact 155 reconstructions parity
    assert len(summary_rows) == 155
    assert [r["pt_id"] for r in summary_rows] == expected_pt_ids
    assert len(candidate_rows) == index["counts"]["candidate_pairs"]

    # Every row declares non-identity, passes PII screening, and obeys metric bounds
    class_counts: Counter[str] = Counter()
    for r in summary_rows:
        assert r["is_identity_claim"] == "False"
        assert not screen_text_for_pii(r), f"PII in summary {r['pt_id']}"
        class_counts[r["link_class"]] += 1
        assert float(r["pt_footprint_ha_epsg3035"]) > 0
        for col in (
            "best_iou_epsg3035",
            "best_cov_pt",
            "best_cov_icnf",
            "id_union_iou_epsg3035",
            "id_union_cov_pt",
            "id_union_cov_icnf",
            "combined_union_iou_epsg3035",
            "combined_union_cov_pt",
            "combined_union_cov_icnf",
        ):
            if r[col] != "":
                val = float(r[col])
                assert 0.0 <= val <= 1.000001, f"{r['pt_id']} {col}={val}"
        if r["best_icnf_source_layer"]:
            assert r["best_icnf_wfs_url"] == wfs_layer_url(r["best_icnf_source_layer"])

    for r in candidate_rows:
        assert r["is_identity_claim"] == "False"
        assert not screen_text_for_pii(r), f"PII in candidate {r['pt_id']}/{r['icnf_record_id']}"
        assert 0.0 <= float(r["iou_epsg3035"]) <= 1.000001
        assert 0.0 <= float(r["cov_pt"]) <= 1.000001
        assert 0.0 <= float(r["cov_icnf"]) <= 1.000001
        assert float(r["intersection_ha_epsg3035"]) <= float(r["union_ha_epsg3035"]) + 1e-3
        assert r["icnf_wfs_url"] == wfs_layer_url(r["icnf_source_layer"])

    assert dict(class_counts) == index["link_class_counts"]
    assert sum(class_counts.values()) == 155

    # Verify key documented real-world exceptions remain faithfully captured
    by_id = {r["pt_id"]: r for r in summary_rows}
    assert by_id["pt-152"]["best_icnf_record_id"] == "pt-icnf-ardida_2024-93608"
    assert float(by_id["pt-152"]["id_union_iou_epsg3035"]) > 0.999
    assert "pt_catalogue_dates_reversed" in by_id["pt-152"]["date_discrepancy_flags"]

    assert by_id["pt-127"]["start_diff_days_icnf_minus_pt_cat"] == "0"
    assert by_id["pt-127"]["start_diff_days_icnf_minus_pt_step"] == "59"

    assert by_id["pt-118"]["start_diff_days_icnf_minus_pt_zone"] == "2922"
    assert by_id["pt-082"]["start_diff_days_icnf_minus_pt_cat"] == "3"
    assert by_id["pt-151"]["end_diff_days_icnf_minus_pt_step"] == "69"

    assert by_id["pt-155"]["link_class"] == "id_and_geometry_split_1toN"
    assert float(by_id["pt-155"]["id_union_iou_epsg3035"]) > 0.999

    assert by_id["pt-001"]["link_class"] == "spatial_only_unlinked_icnf"
    assert by_id["pt-014"]["link_class"] == "spatial_only_id_or_date_conflict"
    assert by_id["pt-045"]["shared_icnf_peer_pt_ids"] == "pt-046"
    assert by_id["pt-046"]["shared_icnf_peer_pt_ids"] == "pt-045"
    assert by_id["pt-140"]["link_class"] == "complex_shared_or_conflicting_perimeter"
    assert by_id["pt-145"]["id_link_status"] == "pt_missing_incident_id"
