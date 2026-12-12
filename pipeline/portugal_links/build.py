"""Build reproducible conservative cross-reference between PT-FireSprd v2 and ICNF burned areas.

This module computes equal-area (EPSG:3035) spatial intersection / IoU metrics,
ID-based links (cod_anepc / cod_sgif), split-record detection (1:N, N:1, M:N),
date-discrepancy diagnostics, and conservative candidate classifications across
all 155 PT-FireSprd v2 reconstructions and the local ICNF GeoParquet archive.

Non-identity principle
----------------------
PT-FireSprd v2 and ICNF Áreas Ardidas are strictly independent catalogues built
under different protocols, mapping thresholds, and timestamp definitions. Every
row emitted by this pipeline is a *candidate cross-reference* for comparative
analysis and quality auditing — never a claim of ground-truth identity, merger,
or deduplication.
"""

from __future__ import annotations

import csv
import hashlib
import io
import json
import re
from collections import Counter, defaultdict
from datetime import date, datetime
from itertools import groupby
from pathlib import Path
from typing import Any
from urllib.parse import urlencode
from zipfile import ZipFile
from zoneinfo import ZoneInfo

import numpy as np
import pandas as pd
import pyarrow.parquet as pq
import shapely as sh
from pyproj import Transformer
from shapely import wkb

HERE = Path(__file__).resolve().parent
ROOT = HERE.parents[1]
DATA = ROOT / "data"

DEFAULT_ICNF_PARQUET = (
    DATA / "cache" / "portugal-official" / "portugal_icnf_areas_ardidas_1975_2025.parquet"
)
DEFAULT_ICNF_INDEX = DATA / "processed" / "portugal-official" / "index.json"
DEFAULT_EURO_ATLAS_DIR = DATA / "processed" / "euro-atlas"
DEFAULT_PT_ZIP = DATA / "raw" / "euro-atlas" / "ZENODO_PT-FireSprd_v2.0.zip"
OUT_DIR = DATA / "processed" / "portugal-links"

SUMMARY_CSV_NAME = "pt_firesprd_icnf_summary.csv"
CANDIDATES_CSV_NAME = "pt_firesprd_icnf_candidates.csv"
INDEX_JSON_NAME = "index.json"
CHECKSUMS_NAME = "SHA256SUMS"
MAX_TOTAL_BYTES = 3_000_000  # Strict < 3 MB total budget for committed outputs

# Attribution and provenance constants (must be preserved in all derivatives).
ICNF_PROVIDER = "ICNF, I. P. (Instituto da Conservação da Natureza e das Florestas)"
ICNF_DATASET_TITLE = "ICNF, Áreas ardidas (desde 1975)"
ICNF_WFS_ENDPOINT = "https://si.icnf.pt/wfs/areas_ardidas"
ICNF_TERMS_URL = "https://geocatalogo.icnf.pt/dados/condicoes_utilizacao.pdf"
ICNF_DOWNLOAD_DATE = "2026-12-12"
PT_FIRESPRD_TITLE = "PT-FireSprd v2"
PT_FIRESPRD_CREDIT = "Benali et al. (2025)"
PT_FIRESPRD_ZENODO_URL = "https://zenodo.org/records/16279793"
PT_FIRESPRD_LICENSE = "CC BY 4.0"

EQUAL_AREA_CRS = "EPSG:3035"
LISBON = ZoneInfo("Europe/Lisbon")

TO_3035_FROM_32629 = Transformer.from_crs(32629, 3035, always_xy=True)
TO_3035_FROM_4326 = Transformer.from_crs(4326, 3035, always_xy=True)
TO_4326_FROM_3035 = Transformer.from_crs(3035, 4326, always_xy=True)

# Conservative classification thresholds.
HIGH_IOU_THRESHOLD = 0.70
MODERATE_IOU_THRESHOLD = 0.50
SPLIT_MIN_COV_PT = 0.05
SPLIT_MIN_COV_ICNF = 0.25
SHARED_PEER_MIN_COV_PT = 0.15
CANDIDATE_MIN_COV_PT = 0.005
CANDIDATE_MIN_COV_ICNF = 0.05
CANDIDATE_MIN_IOU = 0.005
CONTEMPORANEOUS_WINDOW_DAYS = 7

# Zero-PII screening regexes (consistent with pipeline/portugal_official/build.py).
EMAIL_RE = re.compile(r"[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}")
PHONE_RE = re.compile(r"(?<!\d)(?:\+351[\s-]?)?(?:9[1236]\d|2\d\d)[\s.-]?\d{3}[\s.-]?\d{3}(?!\d)")
NIF_RE = re.compile(r"\b\d{9}\b")
POSTAL_CODE_RE = re.compile(r"\b\d{4}-\d{3}\b")

EXCLUDED_PERSONAL_FIELDS: tuple[str, ...] = ("PI_Local",)

PII_SCREEN_TEXT_COLUMNS: tuple[str, ...] = (
    "pt_name",
    "pt_source_name",
    "best_icnf_district",
    "best_icnf_municipality",
    "best_icnf_cause_type",
    "icnf_district",
    "icnf_municipality",
    "icnf_parish",
    "icnf_cause_type",
    "review_notes",
)

SUMMARY_COLUMNS: tuple[str, ...] = (
    "pt_id",
    "pt_source_name",
    "pt_name",
    "pt_year",
    "pt_confidence",
    "pt_reported_ha",
    "pt_footprint_ha_epsg3035",
    "pt_catalogue_start",
    "pt_catalogue_end",
    "pt_zone_start_utc",
    "pt_step_start_utc",
    "pt_step_end_utc",
    "pt_incident_ids",
    "pt_incident_id_count",
    "is_identity_claim",
    "link_class",
    "cardinality_type",
    "id_link_status",
    "split_record_flag",
    "date_discrepancy_flag",
    "date_discrepancy_flags",
    "best_icnf_record_id",
    "best_icnf_source_layer",
    "best_icnf_wfs_url",
    "best_icnf_cod_sgif",
    "best_icnf_cod_anepc",
    "best_icnf_start_utc",
    "best_icnf_end_utc",
    "best_icnf_area_ha_epsg3035",
    "best_icnf_area_ha_sig",
    "best_icnf_area_ha_sgif",
    "best_icnf_cause_type",
    "best_icnf_district",
    "best_icnf_municipality",
    "best_iou_epsg3035",
    "best_cov_pt",
    "best_cov_icnf",
    "id_matched_icnf_count",
    "id_matched_icnf_ids",
    "id_union_area_ha_epsg3035",
    "id_union_intersection_ha_epsg3035",
    "id_union_iou_epsg3035",
    "id_union_cov_pt",
    "id_union_cov_icnf",
    "same_year_intersecting_count",
    "split_component_count",
    "combined_candidate_icnf_ids",
    "combined_union_area_ha_epsg3035",
    "combined_union_intersection_ha_epsg3035",
    "combined_union_iou_epsg3035",
    "combined_union_cov_pt",
    "combined_union_cov_icnf",
    "shared_icnf_peer_pt_ids",
    "start_diff_days_icnf_minus_pt_cat",
    "start_diff_days_icnf_minus_pt_step",
    "start_diff_days_icnf_minus_pt_zone",
    "end_diff_days_icnf_minus_pt_step",
    "review_notes",
)

CANDIDATE_COLUMNS: tuple[str, ...] = (
    "pt_id",
    "pt_source_name",
    "pt_year",
    "pt_footprint_ha_epsg3035",
    "pt_catalogue_start",
    "pt_catalogue_end",
    "pt_incident_ids",
    "icnf_record_id",
    "icnf_source_layer",
    "icnf_wfs_url",
    "icnf_year",
    "icnf_cod_sgif",
    "icnf_cod_anepc",
    "icnf_start_utc",
    "icnf_end_utc",
    "icnf_area_ha_epsg3035",
    "icnf_area_ha_sig",
    "icnf_area_ha_sgif",
    "icnf_district",
    "icnf_municipality",
    "icnf_parish",
    "icnf_cause_type",
    "icnf_quality_flags",
    "is_identity_claim",
    "id_match_type",
    "matched_incident_id",
    "intersection_ha_epsg3035",
    "union_ha_epsg3035",
    "iou_epsg3035",
    "cov_pt",
    "cov_icnf",
    "area_ratio_icnf_to_pt",
    "temporal_relation",
    "start_diff_days_icnf_minus_pt_cat",
    "start_diff_days_icnf_minus_pt_step",
    "start_diff_days_icnf_minus_pt_zone",
    "end_diff_days_icnf_minus_pt_step",
    "candidate_role",
    "rank_by_intersection",
)


def sha256_file(path: Path) -> str:
    with path.open("rb") as fh:
        return hashlib.file_digest(fh, "sha256").hexdigest()


def wfs_layer_url(type_name: str) -> str:
    query = urlencode(
        {
            "service": "WFS",
            "version": "2.0.0",
            "request": "GetFeature",
            "typeNames": type_name,
            "outputFormat": "application/json",
        }
    )
    return f"{ICNF_WFS_ENDPOINT}?{query}"


def clean_str(value: object) -> str | None:
    if value is None or (isinstance(value, float) and np.isnan(value)):
        return None
    if pd.isna(value):
        return None
    text = str(value).strip()
    return text if text else None


def normalize_incident_id(value: object) -> str | None:
    """Return canonical ID stripped of whitespace and underscores for cross-year matching."""
    text = clean_str(value)
    if not text:
        return None
    return text.replace("_", "").strip()


def screen_text_for_pii(values: dict[str, object]) -> list[str]:
    """Return any PII-pattern findings across free-text fields."""
    findings: list[str] = []
    for key, raw in values.items():
        if key not in PII_SCREEN_TEXT_COLUMNS:
            continue
        text = clean_str(raw)
        if not text:
            continue
        if EMAIL_RE.search(text):
            findings.append(f"{key}:email")
        if PHONE_RE.search(text):
            findings.append(f"{key}:phone")
        if NIF_RE.search(text):
            findings.append(f"{key}:nif")
        if POSTAL_CODE_RE.search(text):
            findings.append(f"{key}:postal_code")
    return findings


def _polygonal_only(geom: sh.Geometry) -> sh.Geometry:
    if geom is None or geom.is_empty:
        return sh.Polygon()
    if not geom.is_valid:
        geom = sh.make_valid(geom)
    if geom.geom_type in ("Polygon", "MultiPolygon"):
        return geom
    polys: list[sh.Polygon] = []
    if geom.geom_type == "GeometryCollection":
        for sub in geom.geoms:
            if sub.geom_type == "Polygon" and not sub.is_empty:
                polys.append(sub)
            elif sub.geom_type == "MultiPolygon":
                polys.extend(p for p in sub.geoms if not p.is_empty)
    return sh.union_all(polys) if polys else sh.Polygon()


def _parse_iso_date(value: str | None) -> date | None:
    if not value:
        return None
    return date.fromisoformat(value[:10])


def _iso_utc_to_lisbon_date(value: str | None) -> date | None:
    if not value:
        return None
    dt = datetime.fromisoformat(value.replace("Z", "+00:00"))
    return dt.astimezone(LISBON).date()


def _safe_day_diff(a: date | None, b: date | None) -> int | None:
    if a is None or b is None:
        return None
    return (a - b).days


def _classify_temporal_relation(
    *,
    pt_cat_start: date | None,
    pt_cat_end: date | None,
    pt_step_start: date | None,
    pt_step_end: date | None,
    icnf_start: date | None,
    icnf_end: date | None,
) -> str:
    if icnf_start is None:
        return "icnf_undated"
    ic_end = icnf_end or icnf_start

    # Check both catalogue and step intervals so a catalogue/step bug on one side
    # does not hide a genuine contemporaneous overlap on the other.
    windows: list[tuple[date, date]] = []
    if pt_cat_start is not None:
        c_end = pt_cat_end if (pt_cat_end and pt_cat_end >= pt_cat_start) else pt_cat_start
        windows.append((pt_cat_start, c_end))
    if pt_step_start is not None:
        s_end = pt_step_end if (pt_step_end and pt_step_end >= pt_step_start) else pt_step_start
        windows.append((pt_step_start, s_end))

    min_gap: int | None = None
    for w_start, w_end in windows:
        if icnf_start <= w_end and ic_end >= w_start:
            return "contemporaneous_overlap"
        gap = (w_start - ic_end).days if ic_end < w_start else (icnf_start - w_end).days
        if min_gap is None or gap < min_gap:
            min_gap = gap

    if min_gap is not None and min_gap <= CONTEMPORANEOUS_WINDOW_DAYS:
        return "contemporaneous_within_7d"
    return "discrepant_dates_same_year"


def _evaluate_date_discrepancies(
    *,
    pt_cat_start: date | None,
    pt_cat_end: date | None,
    pt_step_start: date | None,
    pt_step_end: date | None,
    pt_zone_start: date | None,
    icnf_start: date | None,
    icnf_end: date | None,
    has_id_match: bool,
) -> tuple[list[str], int | None, int | None, int | None, int | None]:
    flags: list[str] = []
    if pt_cat_start and pt_cat_end and pt_cat_start > pt_cat_end:
        flags.append("pt_catalogue_dates_reversed")

    d_cat = _safe_day_diff(icnf_start, pt_cat_start)
    d_step = _safe_day_diff(icnf_start, pt_step_start)
    d_zone = _safe_day_diff(icnf_start, pt_zone_start)
    d_end = _safe_day_diff(icnf_end, pt_step_end)

    if icnf_start is None:
        flags.append("icnf_missing_dates")
    else:
        if d_cat is not None and abs(d_cat) >= 1:
            flags.append("pt_cat_vs_icnf_start_offset")
        if d_step is not None and abs(d_step) >= 2:
            flags.append("pt_step_vs_icnf_start_offset")
        if d_zone is not None and abs(d_zone) >= 2:
            flags.append("pt_zone_vs_icnf_start_offset")
        if d_end is not None and d_end >= 7:
            flags.append("icnf_end_much_later_than_pt")
        if d_end is not None and d_end <= -2:
            flags.append("icnf_end_before_pt_end")
        if not has_id_match and (
            (d_cat is not None and abs(d_cat) >= 2)
            or (d_step is not None and abs(d_step) >= 2)
        ):
            flags.append("spatial_candidate_date_conflict")

    return flags, d_cat, d_step, d_zone, d_end


def _read_shapefile_polygon(shape_obj: Any) -> sh.Geometry:
    cuts = list(shape_obj.parts) + [len(shape_obj.points)]
    rings = [shape_obj.points[i:j] for i, j in zip(cuts, cuts[1:]) if j - i >= 4]
    if not rings:
        return sh.Polygon()
    return _polygonal_only(sh.build_area(sh.node(sh.MultiLineString(rings))))


def _rings_to_geom(rings: list[list[list[float]]]) -> sh.Geometry:
    lines = [sh.LineString(ring) for ring in rings if len(ring) >= 4]
    if not lines:
        return sh.Polygon()
    return _polygonal_only(sh.build_area(sh.node(sh.MultiLineString(lines))))


def load_pt_firesprd_records(
    euro_atlas_dir: Path = DEFAULT_EURO_ATLAS_DIR,
    pt_zip: Path | None = DEFAULT_PT_ZIP,
) -> tuple[list[dict[str, Any]], str]:
    """Load all 155 PT-FireSprd v2 reconstructions with equal-area EPSG:3035 geometries.

    Prefers native unsimplified L2 geometries from ZENODO_PT-FireSprd_v2.0.zip when
    present and pyshp is installed; otherwise falls back cleanly to the committed
    WGS84 case JSON files under data/processed/euro-atlas/.
    """
    index_path = euro_atlas_dir / "index.json"
    all_cases = json.loads(index_path.read_text(encoding="utf-8"))
    pt_cases = [c for c in all_cases if c.get("source") == PT_FIRESPRD_TITLE]
    if not pt_cases:
        raise ValueError(f"No {PT_FIRESPRD_TITLE} records found in {index_path}")

    use_native = False
    shapefile_mod = None
    if pt_zip is not None and pt_zip.exists():
        try:
            import shapefile as shapefile_mod  # type: ignore[import-untyped]

            use_native = True
        except ImportError:
            use_native = False

    geoms_by_source_name: dict[str, sh.Geometry] = {}
    if use_native and shapefile_mod is not None and pt_zip is not None:
        with ZipFile(pt_zip) as zf:
            base = "L2_FireBehavior/PT-FireProg_v2.0_L2."
            reader = shapefile_mod.Reader(
                **{ext: io.BytesIO(zf.read(base + ext)) for ext in ("shp", "dbf", "shx")}
            )
            for key, rows in groupby(reader.iterShapeRecords(), key=lambda x: x.record.fname):
                parts = []
                for row in rows:
                    if row.record.type == "z":
                        continue
                    poly = _read_shapefile_polygon(row.shape)
                    if not poly.is_empty:
                        parts.append(poly)
                fp_32629 = _polygonal_only(sh.union_all(parts)) if parts else sh.Polygon()
                fp_3035 = _polygonal_only(
                    sh.transform(fp_32629, TO_3035_FROM_32629.transform, interleaved=False)
                )
                geoms_by_source_name[key] = fp_3035
        geom_source = "zenodo_l2_native_epsg32629"
    else:
        for case in pt_cases:
            case_data = json.loads((euro_atlas_dir / case["file"]).read_text(encoding="utf-8"))
            parts = [_rings_to_geom(case_data["steps"][-1]["rings"])]
            if "undated" in case_data and case_data["undated"].get("rings"):
                parts.append(_rings_to_geom(case_data["undated"]["rings"]))
            fp_wgs = _polygonal_only(sh.union_all(parts))
            fp_3035 = _polygonal_only(
                sh.transform(fp_wgs, TO_3035_FROM_4326.transform, interleaved=False)
            )
            geoms_by_source_name[case["sourceName"]] = fp_3035
        geom_source = "processed_euro_atlas_wgs84"

    records: list[dict[str, Any]] = []
    for case in sorted(pt_cases, key=lambda item: item["id"]):
        geom_3035 = geoms_by_source_name[case["sourceName"]]
        geom_wgs = sh.transform(geom_3035, TO_4326_FROM_3035.transform, interleaved=False)
        inc_ids = [
            str(x).strip()
            for x in (case.get("incidentIds") or [])
            if str(x).strip()
        ]
        records.append(
            {
                "pt_id": case["id"],
                "pt_source_name": case["sourceName"],
                "pt_name": case["name"],
                "pt_year": int(case["catalogueStart"][:4]),
                "pt_confidence": int(case["confidence"]),
                "pt_reported_ha": float(case["reportedHa"]),
                "pt_catalogue_start": case["catalogueStart"],
                "pt_catalogue_end": case["catalogueEnd"],
                "pt_zone_start_utc": case.get("zoneStart"),
                "pt_step_start_utc": case["start"],
                "pt_step_end_utc": case["end"],
                "pt_incident_ids": inc_ids,
                "geometry_3035": geom_3035,
                "bounds_wgs84": geom_wgs.bounds,
            }
        )
    return records, geom_source


def load_icnf_parquet_records(icnf_parquet: Path = DEFAULT_ICNF_PARQUET) -> pd.DataFrame:
    """Load non-personal attributes and WKB geometry from the local ICNF GeoParquet."""
    needed_columns = [
        "record_id",
        "source_layer",
        "year",
        "cod_sgif",
        "cod_anepc",
        "start_utc",
        "end_utc",
        "district",
        "municipality",
        "parish",
        "cause_type",
        "area_ha_sig",
        "area_ha_epsg3035",
        "area_ha_sgif",
        "bbox_min_lon",
        "bbox_min_lat",
        "bbox_max_lon",
        "bbox_max_lat",
        "quality_flags",
        "geometry",
    ]
    schema_names = set(pq.ParquetFile(icnf_parquet).schema_arrow.names)
    for forbidden in EXCLUDED_PERSONAL_FIELDS:
        if forbidden in schema_names:
            raise ValueError(f"Personal field {forbidden!r} must not exist in ICNF GeoParquet")
    table = pq.read_table(icnf_parquet, columns=needed_columns)
    return table.to_pandas()


def cross_reference_records(
    pt_records: list[dict[str, Any]],
    icnf_df: pd.DataFrame,
    *,
    icnf_geoms_3035: dict[int, sh.Geometry] | None = None,
) -> tuple[list[dict[str, Any]], list[dict[str, Any]], dict[str, Any]]:
    """Run deterministic equal-area + ID cross-reference between PT-FireSprd and ICNF records.

    Works identically on the full 155 × 68,435 production inputs and on small synthetic
    in-memory inputs for offline unit testing.
    """
    anepc_index: dict[str, list[int]] = defaultdict(list)
    sgif_exact_index: dict[str, list[int]] = defaultdict(list)
    sgif_norm_index: dict[str, list[int]] = defaultdict(list)

    for idx, (anepc_val, sgif_val) in enumerate(
        zip(icnf_df["cod_anepc"], icnf_df["cod_sgif"])
    ):
        anepc_str = clean_str(anepc_val)
        if anepc_str:
            anepc_index[anepc_str].append(idx)
        sgif_str = clean_str(sgif_val)
        if sgif_str:
            sgif_exact_index[sgif_str].append(idx)
            sgif_norm = normalize_incident_id(sgif_str)
            if sgif_norm and sgif_norm != sgif_str:
                sgif_norm_index[sgif_norm].append(idx)

    years = icnf_df["year"].to_numpy()
    bminx = icnf_df["bbox_min_lon"].to_numpy()
    bminy = icnf_df["bbox_min_lat"].to_numpy()
    bmaxx = icnf_df["bbox_max_lon"].to_numpy()
    bmaxy = icnf_df["bbox_max_lat"].to_numpy()

    geom_cache: dict[int, sh.Geometry] = dict(icnf_geoms_3035 or {})

    def get_icnf_geom_3035(row_idx: int) -> sh.Geometry:
        if row_idx not in geom_cache:
            raw_geom = icnf_df.at[row_idx, "geometry"]
            geom_wgs = wkb.loads(raw_geom) if isinstance(raw_geom, (bytes, bytearray)) else raw_geom
            geom_3035 = _polygonal_only(
                sh.transform(geom_wgs, TO_3035_FROM_4326.transform, interleaved=False)
            )
            geom_cache[row_idx] = geom_3035
        return geom_cache[row_idx]

    # Pass 1: Gather all candidate pairs per PT reconstruction.
    per_pt_work: list[dict[str, Any]] = []
    icnf_to_significant_pts: dict[str, list[str]] = defaultdict(list)

    for pt in sorted(pt_records, key=lambda item: item["pt_id"]):
        pt_id = pt["pt_id"]
        pt_year = int(pt["pt_year"])
        pt_geom = _polygonal_only(pt["geometry_3035"])
        pt_area_m2 = pt_geom.area
        pt_area_ha = pt_area_m2 / 10_000.0
        inc_ids = [str(x).strip() for x in pt.get("pt_incident_ids", []) if str(x).strip()]

        pt_cat_start = _parse_iso_date(pt.get("pt_catalogue_start"))
        pt_cat_end = _parse_iso_date(pt.get("pt_catalogue_end"))
        pt_step_start = _iso_utc_to_lisbon_date(pt.get("pt_step_start_utc"))
        pt_step_end = _iso_utc_to_lisbon_date(pt.get("pt_step_end_utc"))
        pt_zone_start = _iso_utc_to_lisbon_date(pt.get("pt_zone_start_utc"))

        # Direct ID matches across ALL years (to detect any cross-year ID links).
        id_match_info: dict[int, tuple[str, str]] = {}
        matched_inc_ids: set[str] = set()
        for inc_id in inc_ids:
            norm_inc = normalize_incident_id(inc_id) or inc_id
            a_hits = set(anepc_index.get(inc_id, []))
            s_exact_hits = set(sgif_exact_index.get(inc_id, []))
            s_norm_hits = set(sgif_norm_index.get(norm_inc, []))
            for row_idx in sorted(a_hits | s_exact_hits | s_norm_hits):
                if row_idx in a_hits and (row_idx in s_exact_hits or row_idx in s_norm_hits):
                    mtype = "anepc_and_sgif"
                elif row_idx in a_hits:
                    mtype = "anepc_only"
                elif row_idx in s_exact_hits:
                    mtype = "sgif_only"
                else:
                    mtype = "sgif_normalized"
                id_match_info[row_idx] = (mtype, inc_id)
                matched_inc_ids.add(inc_id)

        # Fast WGS84 bbox pre-filter for same-year spatial candidates.
        minx, miny, maxx, maxy = pt["bounds_wgs84"]
        bbox_mask = (
            (years == pt_year)
            & (bmaxx >= minx)
            & (bminx <= maxx)
            & (bmaxy >= miny)
            & (bminy <= maxy)
        )
        candidate_indices = set(np.nonzero(bbox_mask)[0].tolist()) | set(id_match_info.keys())

        raw_hits: list[dict[str, Any]] = []
        for ci in sorted(candidate_indices):
            ic_geom = get_icnf_geom_3035(ci)
            inter_m2 = pt_geom.intersection(ic_geom).area if (not pt_geom.is_empty and not ic_geom.is_empty) else 0.0
            is_id = ci in id_match_info
            if inter_m2 <= 0.0 and not is_id:
                continue

            ic_area_m2 = ic_geom.area
            union_m2 = pt_area_m2 + ic_area_m2 - inter_m2
            iou = (inter_m2 / union_m2) if union_m2 > 0 else 0.0
            cov_pt = (inter_m2 / pt_area_m2) if pt_area_m2 > 0 else 0.0
            cov_icnf = (inter_m2 / ic_area_m2) if ic_area_m2 > 0 else 0.0
            area_ratio = (ic_area_m2 / pt_area_m2) if pt_area_m2 > 0 else 0.0

            row = icnf_df.iloc[ci]
            ic_start_utc = clean_str(row["start_utc"])
            ic_end_utc = clean_str(row["end_utc"])
            ic_start_d = _iso_utc_to_lisbon_date(ic_start_utc)
            ic_end_d = _iso_utc_to_lisbon_date(ic_end_utc)
            temporal_rel = _classify_temporal_relation(
                pt_cat_start=pt_cat_start,
                pt_cat_end=pt_cat_end,
                pt_step_start=pt_step_start,
                pt_step_end=pt_step_end,
                icnf_start=ic_start_d,
                icnf_end=ic_end_d,
            )

            id_match_type, matched_inc = id_match_info.get(ci, ("none", ""))
            source_layer = str(row["source_layer"])
            raw_hits.append(
                {
                    "ci": ci,
                    "icnf_geom": ic_geom,
                    "icnf_record_id": str(row["record_id"]),
                    "icnf_source_layer": source_layer,
                    "icnf_wfs_url": wfs_layer_url(source_layer),
                    "icnf_year": int(row["year"]),
                    "icnf_cod_sgif": clean_str(row["cod_sgif"]) or "",
                    "icnf_cod_anepc": clean_str(row["cod_anepc"]) or "",
                    "icnf_start_utc": ic_start_utc or "",
                    "icnf_end_utc": ic_end_utc or "",
                    "icnf_start_date": ic_start_d,
                    "icnf_end_date": ic_end_d,
                    "icnf_area_ha_epsg3035": round(ic_area_m2 / 10_000.0, 4),
                    "icnf_area_ha_sig": (
                        round(float(row["area_ha_sig"]), 4)
                        if pd.notna(row["area_ha_sig"])
                        else None
                    ),
                    "icnf_area_ha_sgif": (
                        round(float(row["area_ha_sgif"]), 4)
                        if pd.notna(row["area_ha_sgif"])
                        else None
                    ),
                    "icnf_district": clean_str(row["district"]) or "",
                    "icnf_municipality": clean_str(row["municipality"]) or "",
                    "icnf_parish": clean_str(row["parish"]) or "",
                    "icnf_cause_type": clean_str(row["cause_type"]) or "",
                    "icnf_quality_flags": clean_str(row["quality_flags"]) or "",
                    "id_match_type": id_match_type,
                    "matched_incident_id": matched_inc,
                    "is_id_match": is_id,
                    "intersection_ha": round(inter_m2 / 10_000.0, 4),
                    "union_ha": round(union_m2 / 10_000.0, 4),
                    "iou": iou,
                    "cov_pt": cov_pt,
                    "cov_icnf": cov_icnf,
                    "area_ratio": area_ratio,
                    "temporal_relation": temporal_rel,
                    "d_cat": _safe_day_diff(ic_start_d, pt_cat_start),
                    "d_step": _safe_day_diff(ic_start_d, pt_step_start),
                    "d_zone": _safe_day_diff(ic_start_d, pt_zone_start),
                    "d_end": _safe_day_diff(ic_end_d, pt_step_end),
                }
            )

        raw_hits.sort(
            key=lambda h: (h["intersection_ha"], h["iou"], h["is_id_match"], h["icnf_record_id"]),
            reverse=True,
        )
        for rank, hit in enumerate(raw_hits, start=1):
            hit["rank_by_intersection"] = rank

        # Register significant PT -> ICNF links for N:1 / M:N shared-perimeter detection.
        for hit in raw_hits:
            if hit["is_id_match"] or (
                hit["cov_pt"] >= SHARED_PEER_MIN_COV_PT
                and hit["temporal_relation"] != "discrepant_dates_same_year"
            ):
                if pt_id not in icnf_to_significant_pts[hit["icnf_record_id"]]:
                    icnf_to_significant_pts[hit["icnf_record_id"]].append(pt_id)

        per_pt_work.append(
            {
                "pt": pt,
                "pt_geom": pt_geom,
                "pt_area_m2": pt_area_m2,
                "pt_area_ha": pt_area_ha,
                "inc_ids": inc_ids,
                "matched_inc_ids": matched_inc_ids,
                "pt_cat_start": pt_cat_start,
                "pt_cat_end": pt_cat_end,
                "pt_step_start": pt_step_start,
                "pt_step_end": pt_step_end,
                "pt_zone_start": pt_zone_start,
                "raw_hits": raw_hits,
            }
        )

    # Pass 2: Classify every PT reconstruction conservatively and emit summary + candidate rows.
    summary_rows: list[dict[str, Any]] = []
    candidate_rows: list[dict[str, Any]] = []
    matched_layers: set[str] = set()

    for item in per_pt_work:
        pt = item["pt"]
        pt_id = pt["pt_id"]
        pt_geom = item["pt_geom"]
        pt_area_m2 = item["pt_area_m2"]
        pt_area_ha = item["pt_area_ha"]
        inc_ids: list[str] = item["inc_ids"]
        matched_inc_ids: set[str] = item["matched_inc_ids"]
        raw_hits: list[dict[str, Any]] = item["raw_hits"]

        id_hits = [h for h in raw_hits if h["is_id_match"]]
        same_year_intersecting = [
            h for h in raw_hits if h["icnf_year"] == int(pt["pt_year"]) and h["intersection_ha"] > 0
        ]

        # Compute equal-area union metrics over ID-matched ICNF records.
        id_union_area_ha: float | None = None
        id_union_inter_ha: float | None = None
        id_union_iou: float | None = None
        id_union_cov_pt: float | None = None
        id_union_cov_icnf: float | None = None
        if id_hits:
            u_id = _polygonal_only(sh.union_all([h["icnf_geom"] for h in id_hits]))
            ia = pt_geom.intersection(u_id).area
            ua = pt_area_m2 + u_id.area - ia
            id_union_area_ha = round(u_id.area / 10_000.0, 4)
            id_union_inter_ha = round(ia / 10_000.0, 4)
            id_union_iou = round(ia / ua, 6) if ua > 0 else 0.0
            id_union_cov_pt = round(ia / pt_area_m2, 6) if pt_area_m2 > 0 else 0.0
            id_union_cov_icnf = round(ia / u_id.area, 6) if u_id.area > 0 else 0.0

        # Primary candidate: highest-intersection ID hit if ID match covers >= 10% of PT,
        # otherwise highest-intersection spatial hit (with transparent note when ID diverges!).
        top_spatial = raw_hits[0] if raw_hits else None
        top_id = id_hits[0] if id_hits else None
        id_diverges_from_spatial = bool(
            top_id is not None
            and top_spatial is not None
            and top_id["icnf_record_id"] != top_spatial["icnf_record_id"]
            and (id_union_iou is not None and id_union_iou < MODERATE_IOU_THRESHOLD)
            and top_spatial["cov_pt"] > (top_id["cov_pt"] + 0.15)
        )

        best_hit = top_id if (top_id is not None and not id_diverges_from_spatial) else top_spatial

        # Additional split components (contemporaneous or undated same-year polygons
        # substantially contained inside PT and representing >= 5% of PT).
        id_record_set = {h["icnf_record_id"] for h in id_hits}
        extra_split_hits = [
            h
            for h in raw_hits
            if h["icnf_record_id"] not in id_record_set
            and h["temporal_relation"]
            in ("contemporaneous_overlap", "contemporaneous_within_7d", "icnf_undated")
            and h["cov_pt"] >= SPLIT_MIN_COV_PT
            and h["cov_icnf"] >= SPLIT_MIN_COV_ICNF
        ]
        # For spatial-only cases, best_hit is already in combined_hits; exclude it from "extra" count.
        combined_hits: list[dict[str, Any]] = []
        seen_ids: set[str] = set()
        for h in id_hits + ([best_hit] if best_hit is not None else []) + extra_split_hits:
            if h["icnf_record_id"] not in seen_ids:
                combined_hits.append(h)
                seen_ids.add(h["icnf_record_id"])

        comb_union_area_ha: float | None = None
        comb_union_inter_ha: float | None = None
        comb_union_iou: float | None = None
        comb_union_cov_pt: float | None = None
        comb_union_cov_icnf: float | None = None
        if combined_hits:
            u_comb = _polygonal_only(sh.union_all([h["icnf_geom"] for h in combined_hits]))
            ia = pt_geom.intersection(u_comb).area
            ua = pt_area_m2 + u_comb.area - ia
            comb_union_area_ha = round(u_comb.area / 10_000.0, 4)
            comb_union_inter_ha = round(ia / 10_000.0, 4)
            comb_union_iou = round(ia / ua, 6) if ua > 0 else 0.0
            comb_union_cov_pt = round(ia / pt_area_m2, 6) if pt_area_m2 > 0 else 0.0
            comb_union_cov_icnf = round(ia / u_comb.area, 6) if u_comb.area > 0 else 0.0

        # Peer PT reconstructions sharing any of this reconstruction's significant ICNF polygons.
        peer_pts: set[str] = set()
        for h in combined_hits:
            for peer_id in icnf_to_significant_pts.get(h["icnf_record_id"], []):
                if peer_id != pt_id:
                    peer_pts.add(peer_id)
        sorted_peers = sorted(peer_pts)

        # Determine ID link status.
        if not inc_ids:
            id_link_status = "pt_missing_incident_id"
        elif len(matched_inc_ids) == len(inc_ids):
            id_link_status = "all_ids_matched"
        elif len(matched_inc_ids) > 0:
            id_link_status = "partial_ids_matched"
        elif best_hit is not None and not best_hit["icnf_cod_sgif"] and not best_hit["icnf_cod_anepc"]:
            id_link_status = "no_id_in_icnf_unlinked_polygon"
        elif best_hit is not None:
            id_link_status = "no_id_in_icnf_conflicting_id"
        else:
            id_link_status = "no_id_and_no_spatial_hit"

        # Determine date discrepancies against the best/primary candidate (preferring ID hit when present).
        date_ref = top_id if top_id is not None else best_hit
        if date_ref is not None:
            date_flags, d_cat, d_step, d_zone, d_end = _evaluate_date_discrepancies(
                pt_cat_start=item["pt_cat_start"],
                pt_cat_end=item["pt_cat_end"],
                pt_step_start=item["pt_step_start"],
                pt_step_end=item["pt_step_end"],
                pt_zone_start=item["pt_zone_start"],
                icnf_start=date_ref["icnf_start_date"],
                icnf_end=date_ref["icnf_end_date"],
                has_id_match=bool(id_hits),
            )
            # Also capture start offset against any secondary ID match if larger (e.g. pt-155).
            for sec_id in id_hits[1:]:
                sec_flags, *_ = _evaluate_date_discrepancies(
                    pt_cat_start=item["pt_cat_start"],
                    pt_cat_end=item["pt_cat_end"],
                    pt_step_start=item["pt_step_start"],
                    pt_step_end=item["pt_step_end"],
                    pt_zone_start=item["pt_zone_start"],
                    icnf_start=sec_id["icnf_start_date"],
                    icnf_end=sec_id["icnf_end_date"],
                    has_id_match=True,
                )
                for f in sec_flags:
                    if f not in date_flags:
                        date_flags.append(f)
        else:
            date_flags, d_cat, d_step, d_zone, d_end = (["no_icnf_candidate"], None, None, None, None)

        # Conservative classification & cardinality.
        has_shared_conflict = bool(sorted_peers) and (
            not id_hits
            or (id_union_iou is not None and id_union_iou < HIGH_IOU_THRESHOLD)
            or id_diverges_from_spatial
        )
        is_split_1toN = len(combined_hits) >= 2 or len(inc_ids) >= 2

        if id_hits:
            if has_shared_conflict or id_diverges_from_spatial:
                link_class = "complex_shared_or_conflicting_perimeter"
                cardinality_type = (
                    "M:N_complex" if len(combined_hits) >= 2 else "N:1_shared_icnf"
                )
            elif is_split_1toN:
                link_class = "id_and_geometry_split_1toN"
                cardinality_type = "1:N_split_icnf"
            elif id_union_iou is not None and id_union_iou >= HIGH_IOU_THRESHOLD:
                link_class = "id_and_geometry_1to1"
                cardinality_type = "1:1"
            else:
                link_class = "id_and_geometry_partial_1to1"
                cardinality_type = "1:1_partial_extent"
        else:
            if best_hit is None or (
                (comb_union_iou or 0.0) < MODERATE_IOU_THRESHOLD
                and best_hit["cov_pt"] < MODERATE_IOU_THRESHOLD
            ):
                link_class = "unmatched_or_weak_spatial"
                cardinality_type = "1:0_unmatched"
            elif sorted_peers:
                link_class = "complex_shared_or_conflicting_perimeter"
                cardinality_type = "N:1_shared_icnf"
            elif (
                not best_hit["icnf_cod_sgif"]
                and not best_hit["icnf_cod_anepc"]
                and (comb_union_iou or 0.0) >= HIGH_IOU_THRESHOLD
            ):
                link_class = "spatial_only_unlinked_icnf"
                cardinality_type = "1:N_split_icnf" if len(combined_hits) >= 2 else "1:1"
            else:
                link_class = "spatial_only_id_or_date_conflict"
                cardinality_type = "1:N_split_icnf" if len(combined_hits) >= 2 else "1:1"

        split_record_flag = (
            cardinality_type in ("1:N_split_icnf", "N:1_shared_icnf", "M:N_complex")
            or id_link_status == "partial_ids_matched"
            or len(combined_hits) >= 2
        )

        # Build concise, factual, non-identity review note.
        notes_parts: list[str] = []
        if id_diverges_from_spatial and top_id is not None and top_spatial is not None:
            notes_parts.append(
                f"ID match {top_id['icnf_record_id']} (IoU {top_id['iou']:.3f}, "
                f"{top_id['icnf_area_ha_epsg3035']:.1f} ha) diverges from dominant spatial "
                f"overlap {top_spatial['icnf_record_id']} (IoU {top_spatial['iou']:.3f}, "
                f"cov_pt {top_spatial['cov_pt']:.3f})."
            )
        if id_link_status == "partial_ids_matched":
            missing_ids = sorted(set(inc_ids) - matched_inc_ids)
            notes_parts.append(f"PT lists {len(inc_ids)} incident IDs; absent in ICNF: {','.join(missing_ids)}.")
        if id_link_status == "no_id_in_icnf_unlinked_polygon":
            notes_parts.append("Spatial candidate is an ICNF no_sgif_link polygon lacking cod_sgif/cod_anepc.")
        if id_link_status == "no_id_in_icnf_conflicting_id" and best_hit is not None:
            notes_parts.append(
                f"PT incident ID(s) absent in ICNF; dominant spatial polygon carries different "
                f"cod_anepc={best_hit['icnf_cod_anepc']}."
            )
        if id_link_status == "pt_missing_incident_id":
            notes_parts.append("PT-FireSprd metadata omits Incident ID; spatial-only candidate.")
        if sorted_peers:
            notes_parts.append(f"Shares significant ICNF perimeter overlap with {', '.join(sorted_peers)}.")
        if len(combined_hits) >= 2:
            notes_parts.append(
                f"Spans {len(combined_hits)} contemporaneous/unlinked ICNF polygons "
                f"(combined union IoU {comb_union_iou:.3f})."
            )
        if "pt_step_vs_icnf_start_offset" in date_flags and d_step is not None:
            notes_parts.append(f"ICNF start differs from PT step start by {d_step:+d}d.")
        if "pt_zone_vs_icnf_start_offset" in date_flags and d_zone is not None:
            notes_parts.append(f"ICNF start differs from PT zoneStart by {d_zone:+d}d.")
        if "pt_cat_vs_icnf_start_offset" in date_flags and d_cat is not None:
            notes_parts.append(f"ICNF start differs from PT catalogueStart by {d_cat:+d}d.")
        if "icnf_end_much_later_than_pt" in date_flags and d_end is not None:
            notes_parts.append(f"ICNF end_utc is {d_end:+d}d after PT final step.")

        if best_hit is not None:
            matched_layers.add(best_hit["icnf_source_layer"])

        summary_row = {
            "pt_id": pt_id,
            "pt_source_name": pt["pt_source_name"],
            "pt_name": pt["pt_name"],
            "pt_year": int(pt["pt_year"]),
            "pt_confidence": int(pt["pt_confidence"]),
            "pt_reported_ha": round(float(pt["pt_reported_ha"]), 4),
            "pt_footprint_ha_epsg3035": round(pt_area_ha, 4),
            "pt_catalogue_start": pt["pt_catalogue_start"],
            "pt_catalogue_end": pt["pt_catalogue_end"],
            "pt_zone_start_utc": pt.get("pt_zone_start_utc") or "",
            "pt_step_start_utc": pt["pt_step_start_utc"],
            "pt_step_end_utc": pt["pt_step_end_utc"],
            "pt_incident_ids": ";".join(inc_ids),
            "pt_incident_id_count": len(inc_ids),
            "is_identity_claim": False,
            "link_class": link_class,
            "cardinality_type": cardinality_type,
            "id_link_status": id_link_status,
            "split_record_flag": split_record_flag,
            "date_discrepancy_flag": bool(date_flags),
            "date_discrepancy_flags": ";".join(date_flags),
            "best_icnf_record_id": best_hit["icnf_record_id"] if best_hit else "",
            "best_icnf_source_layer": best_hit["icnf_source_layer"] if best_hit else "",
            "best_icnf_wfs_url": best_hit["icnf_wfs_url"] if best_hit else "",
            "best_icnf_cod_sgif": best_hit["icnf_cod_sgif"] if best_hit else "",
            "best_icnf_cod_anepc": best_hit["icnf_cod_anepc"] if best_hit else "",
            "best_icnf_start_utc": best_hit["icnf_start_utc"] if best_hit else "",
            "best_icnf_end_utc": best_hit["icnf_end_utc"] if best_hit else "",
            "best_icnf_area_ha_epsg3035": best_hit["icnf_area_ha_epsg3035"] if best_hit else "",
            "best_icnf_area_ha_sig": (
                best_hit["icnf_area_ha_sig"]
                if (best_hit and best_hit["icnf_area_ha_sig"] is not None)
                else ""
            ),
            "best_icnf_area_ha_sgif": (
                best_hit["icnf_area_ha_sgif"]
                if (best_hit and best_hit["icnf_area_ha_sgif"] is not None)
                else ""
            ),
            "best_icnf_cause_type": best_hit["icnf_cause_type"] if best_hit else "",
            "best_icnf_district": best_hit["icnf_district"] if best_hit else "",
            "best_icnf_municipality": best_hit["icnf_municipality"] if best_hit else "",
            "best_iou_epsg3035": round(best_hit["iou"], 6) if best_hit else "",
            "best_cov_pt": round(best_hit["cov_pt"], 6) if best_hit else "",
            "best_cov_icnf": round(best_hit["cov_icnf"], 6) if best_hit else "",
            "id_matched_icnf_count": len(id_hits),
            "id_matched_icnf_ids": ";".join(h["icnf_record_id"] for h in id_hits),
            "id_union_area_ha_epsg3035": id_union_area_ha if id_union_area_ha is not None else "",
            "id_union_intersection_ha_epsg3035": (
                id_union_inter_ha if id_union_inter_ha is not None else ""
            ),
            "id_union_iou_epsg3035": id_union_iou if id_union_iou is not None else "",
            "id_union_cov_pt": id_union_cov_pt if id_union_cov_pt is not None else "",
            "id_union_cov_icnf": id_union_cov_icnf if id_union_cov_icnf is not None else "",
            "same_year_intersecting_count": len(same_year_intersecting),
            "split_component_count": len(combined_hits),
            "combined_candidate_icnf_ids": ";".join(h["icnf_record_id"] for h in combined_hits),
            "combined_union_area_ha_epsg3035": (
                comb_union_area_ha if comb_union_area_ha is not None else ""
            ),
            "combined_union_intersection_ha_epsg3035": (
                comb_union_inter_ha if comb_union_inter_ha is not None else ""
            ),
            "combined_union_iou_epsg3035": comb_union_iou if comb_union_iou is not None else "",
            "combined_union_cov_pt": comb_union_cov_pt if comb_union_cov_pt is not None else "",
            "combined_union_cov_icnf": comb_union_cov_icnf if comb_union_cov_icnf is not None else "",
            "shared_icnf_peer_pt_ids": ";".join(sorted_peers),
            "start_diff_days_icnf_minus_pt_cat": d_cat if d_cat is not None else "",
            "start_diff_days_icnf_minus_pt_step": d_step if d_step is not None else "",
            "start_diff_days_icnf_minus_pt_zone": d_zone if d_zone is not None else "",
            "end_diff_days_icnf_minus_pt_step": d_end if d_end is not None else "",
            "review_notes": " ".join(notes_parts),
        }
        summary_rows.append(summary_row)

        # Emit filtered pair-level candidate rows.
        combined_id_set = {h["icnf_record_id"] for h in combined_hits}
        emitted_for_pt = 0
        for hit in raw_hits:
            keep = (
                hit["is_id_match"]
                or hit["icnf_record_id"] in combined_id_set
                or hit["cov_pt"] >= CANDIDATE_MIN_COV_PT
                or hit["cov_icnf"] >= CANDIDATE_MIN_COV_ICNF
                or hit["iou"] >= CANDIDATE_MIN_IOU
                or (emitted_for_pt == 0 and hit["rank_by_intersection"] == 1)
            )
            if not keep:
                continue
            emitted_for_pt += 1
            matched_layers.add(hit["icnf_source_layer"])

            if hit["is_id_match"]:
                role = (
                    "primary_id_match"
                    if (top_id is not None and hit["icnf_record_id"] == top_id["icnf_record_id"])
                    else "secondary_id_match"
                )
            elif best_hit is not None and hit["icnf_record_id"] == best_hit["icnf_record_id"]:
                if not hit["icnf_cod_sgif"] and not hit["icnf_cod_anepc"]:
                    role = "primary_spatial_unlinked"
                else:
                    role = "primary_spatial_conflict"
            elif hit["icnf_record_id"] in combined_id_set:
                role = "additional_split_component"
            else:
                role = "incidental_same_year_overlap"

            candidate_rows.append(
                {
                    "pt_id": pt_id,
                    "pt_source_name": pt["pt_source_name"],
                    "pt_year": int(pt["pt_year"]),
                    "pt_footprint_ha_epsg3035": round(pt_area_ha, 4),
                    "pt_catalogue_start": pt["pt_catalogue_start"],
                    "pt_catalogue_end": pt["pt_catalogue_end"],
                    "pt_incident_ids": ";".join(inc_ids),
                    "icnf_record_id": hit["icnf_record_id"],
                    "icnf_source_layer": hit["icnf_source_layer"],
                    "icnf_wfs_url": hit["icnf_wfs_url"],
                    "icnf_year": hit["icnf_year"],
                    "icnf_cod_sgif": hit["icnf_cod_sgif"],
                    "icnf_cod_anepc": hit["icnf_cod_anepc"],
                    "icnf_start_utc": hit["icnf_start_utc"],
                    "icnf_end_utc": hit["icnf_end_utc"],
                    "icnf_area_ha_epsg3035": hit["icnf_area_ha_epsg3035"],
                    "icnf_area_ha_sig": (
                        hit["icnf_area_ha_sig"] if hit["icnf_area_ha_sig"] is not None else ""
                    ),
                    "icnf_area_ha_sgif": (
                        hit["icnf_area_ha_sgif"] if hit["icnf_area_ha_sgif"] is not None else ""
                    ),
                    "icnf_district": hit["icnf_district"],
                    "icnf_municipality": hit["icnf_municipality"],
                    "icnf_parish": hit["icnf_parish"],
                    "icnf_cause_type": hit["icnf_cause_type"],
                    "icnf_quality_flags": hit["icnf_quality_flags"],
                    "is_identity_claim": False,
                    "id_match_type": hit["id_match_type"],
                    "matched_incident_id": hit["matched_incident_id"],
                    "intersection_ha_epsg3035": hit["intersection_ha"],
                    "union_ha_epsg3035": hit["union_ha"],
                    "iou_epsg3035": round(hit["iou"], 6),
                    "cov_pt": round(hit["cov_pt"], 6),
                    "cov_icnf": round(hit["cov_icnf"], 6),
                    "area_ratio_icnf_to_pt": round(hit["area_ratio"], 6),
                    "temporal_relation": hit["temporal_relation"],
                    "start_diff_days_icnf_minus_pt_cat": (
                        hit["d_cat"] if hit["d_cat"] is not None else ""
                    ),
                    "start_diff_days_icnf_minus_pt_step": (
                        hit["d_step"] if hit["d_step"] is not None else ""
                    ),
                    "start_diff_days_icnf_minus_pt_zone": (
                        hit["d_zone"] if hit["d_zone"] is not None else ""
                    ),
                    "end_diff_days_icnf_minus_pt_step": (
                        hit["d_end"] if hit["d_end"] is not None else ""
                    ),
                    "candidate_role": role,
                    "rank_by_intersection": hit["rank_by_intersection"],
                }
            )

    # Privacy verification across all emitted rows.
    pii_hits: list[str] = []
    for row in summary_rows:
        pii_hits.extend(screen_text_for_pii(row))
    for row in candidate_rows:
        pii_hits.extend(screen_text_for_pii(row))
    if pii_hits:
        raise ValueError(f"PII screening failed on output rows: {pii_hits[:5]}")

    # Aggregate statistics for index.json.
    class_counts = Counter(r["link_class"] for r in summary_rows)
    cardinality_counts = Counter(r["cardinality_type"] for r in summary_rows)
    id_status_counts = Counter(r["id_link_status"] for r in summary_rows)
    date_flag_counts: Counter[str] = Counter()
    for r in summary_rows:
        if r["date_discrepancy_flags"]:
            for flag in r["date_discrepancy_flags"].split(";"):
                date_flag_counts[flag] += 1

    id_ious = [float(r["id_union_iou_epsg3035"]) for r in summary_rows if r["id_union_iou_epsg3035"] != ""]
    comb_ious = [
        float(r["combined_union_iou_epsg3035"])
        for r in summary_rows
        if r["combined_union_iou_epsg3035"] != ""
    ]

    def _quantiles(vals: list[float]) -> dict[str, float]:
        if not vals:
            return {}
        arr = np.asarray(vals, dtype=float)
        return {
            "min": round(float(np.min(arr)), 6),
            "p10": round(float(np.quantile(arr, 0.10)), 6),
            "p25": round(float(np.quantile(arr, 0.25)), 6),
            "median": round(float(np.median(arr)), 6),
            "p75": round(float(np.quantile(arr, 0.75)), 6),
            "p90": round(float(np.quantile(arr, 0.90)), 6),
            "max": round(float(np.max(arr)), 6),
        }

    stats = {
        "pt_reconstructions": len(summary_rows),
        "candidate_pairs": len(candidate_rows),
        "distinct_icnf_records_in_candidates": len({r["icnf_record_id"] for r in candidate_rows}),
        "id_matched_pt_reconstructions": sum(1 for r in summary_rows if int(r["id_matched_icnf_count"]) > 0),
        "no_id_match_pt_reconstructions": sum(1 for r in summary_rows if int(r["id_matched_icnf_count"]) == 0),
        "split_record_pt_reconstructions": sum(1 for r in summary_rows if r["split_record_flag"]),
        "shared_icnf_perimeter_pt_reconstructions": sum(
            1 for r in summary_rows if bool(r["shared_icnf_peer_pt_ids"])
        ),
        "date_discrepancy_pt_reconstructions": sum(1 for r in summary_rows if r["date_discrepancy_flag"]),
        "link_class_counts": dict(sorted(class_counts.items())),
        "cardinality_counts": dict(sorted(cardinality_counts.items())),
        "id_link_status_counts": dict(sorted(id_status_counts.items())),
        "date_discrepancy_flag_counts": dict(sorted(date_flag_counts.items())),
        "id_union_iou_quantiles": _quantiles(id_ious),
        "combined_union_iou_quantiles": _quantiles(comb_ious),
        "matched_icnf_layers": sorted(matched_layers),
        "pii_screen_matches": 0,
    }
    return summary_rows, candidate_rows, stats


def _write_csv(path: Path, columns: tuple[str, ...], rows: list[dict[str, Any]]) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    with path.open("w", encoding="utf-8", newline="") as fh:
        writer = csv.DictWriter(fh, fieldnames=list(columns), extrasaction="raise", lineterminator="\n")
        writer.writeheader()
        for row in rows:
            writer.writerow(row)


def build_all(
    *,
    icnf_parquet: Path = DEFAULT_ICNF_PARQUET,
    euro_atlas_dir: Path = DEFAULT_EURO_ATLAS_DIR,
    pt_zip: Path | None = DEFAULT_PT_ZIP,
    out_dir: Path = OUT_DIR,
) -> dict[str, Any]:
    """Run the full reproducible cross-reference and write CSVs, index.json, and SHA256SUMS."""
    pt_records, pt_geom_source = load_pt_firesprd_records(
        euro_atlas_dir=euro_atlas_dir,
        pt_zip=pt_zip,
    )
    icnf_df = load_icnf_parquet_records(icnf_parquet=icnf_parquet)

    summary_rows, candidate_rows, stats = cross_reference_records(pt_records, icnf_df)

    out_dir.mkdir(parents=True, exist_ok=True)
    summary_csv = out_dir / SUMMARY_CSV_NAME
    candidates_csv = out_dir / CANDIDATES_CSV_NAME
    index_json = out_dir / INDEX_JSON_NAME
    checksums_path = out_dir / CHECKSUMS_NAME

    _write_csv(summary_csv, SUMMARY_COLUMNS, summary_rows)
    _write_csv(candidates_csv, CANDIDATE_COLUMNS, candidate_rows)

    # Per-layer ICNF attribution entries for all layers referenced in the cross-reference.
    layer_attributions = [
        {
            "type_name": layer_name,
            "wfs_getfeature_url": wfs_layer_url(layer_name),
            "downloaded_date": ICNF_DOWNLOAD_DATE,
            "terms_url": ICNF_TERMS_URL,
            "provider": ICNF_PROVIDER,
        }
        for layer_name in stats["matched_icnf_layers"]
    ]

    exceptions = {
        "split_1toN": [
            r["pt_id"] for r in summary_rows if r["link_class"] == "id_and_geometry_split_1toN"
        ],
        "partial_1to1": [
            r["pt_id"] for r in summary_rows if r["link_class"] == "id_and_geometry_partial_1to1"
        ],
        "complex_shared_or_conflicting": [
            r["pt_id"]
            for r in summary_rows
            if r["link_class"] == "complex_shared_or_conflicting_perimeter"
        ],
        "spatial_only_unlinked_icnf": [
            r["pt_id"] for r in summary_rows if r["link_class"] == "spatial_only_unlinked_icnf"
        ],
        "spatial_only_id_or_date_conflict": [
            r["pt_id"]
            for r in summary_rows
            if r["link_class"] == "spatial_only_id_or_date_conflict"
        ],
        "unmatched_or_weak_spatial": [
            r["pt_id"] for r in summary_rows if r["link_class"] == "unmatched_or_weak_spatial"
        ],
        "date_discrepancies": [
            {
                "pt_id": r["pt_id"],
                "pt_source_name": r["pt_source_name"],
                "best_icnf_record_id": r["best_icnf_record_id"],
                "flags": r["date_discrepancy_flags"].split(";"),
                "start_diff_days_icnf_minus_pt_cat": r["start_diff_days_icnf_minus_pt_cat"],
                "start_diff_days_icnf_minus_pt_step": r["start_diff_days_icnf_minus_pt_step"],
                "start_diff_days_icnf_minus_pt_zone": r["start_diff_days_icnf_minus_pt_zone"],
                "end_diff_days_icnf_minus_pt_step": r["end_diff_days_icnf_minus_pt_step"],
            }
            for r in summary_rows
            if r["date_discrepancy_flag"] and r["date_discrepancy_flags"] != "icnf_missing_dates"
        ],
    }

    input_digests: dict[str, Any] = {
        "icnf_parquet": {
            "path": icnf_parquet.name,
            "bytes": icnf_parquet.stat().st_size,
            "sha256": sha256_file(icnf_parquet),
            "record_count": len(icnf_df),
        },
        "euro_atlas_index": {
            "path": (euro_atlas_dir / "index.json").name,
            "bytes": (euro_atlas_dir / "index.json").stat().st_size,
            "sha256": sha256_file(euro_atlas_dir / "index.json"),
        },
    }
    if pt_zip is not None and pt_zip.exists() and pt_geom_source == "zenodo_l2_native_epsg32629":
        input_digests["pt_firesprd_zip"] = {
            "path": pt_zip.name,
            "bytes": pt_zip.stat().st_size,
            "sha256": sha256_file(pt_zip),
        }

    index_payload: dict[str, Any] = {
        "dataset": "pt-firesprd-icnf-conservative-links",
        "title": "PT-FireSprd v2 ↔ ICNF Áreas Ardidas Conservative Cross-Reference (155 Reconstructions)",
        "generated_date": ICNF_DOWNLOAD_DATE,
        "equal_area_crs": EQUAL_AREA_CRS,
        "pt_geometry_source": pt_geom_source,
        "non_identity_transparency": {
            "independent_catalogues": True,
            "is_identity_claim": False,
            "statement": (
                "Candidate cross-reference only. PT-FireSprd v2 (fire-spread progression "
                "reconstructions) and ICNF Áreas Ardidas (official national burned-area perimeters) "
                "are strictly independent catalogues with distinct protocols, mapping thresholds, "
                "and timestamp definitions. Never pool, sum, deduplicate, or treat a candidate link "
                "as ground-truth event identity."
            ),
        },
        "attribution": {
            "icnf": {
                "provider": ICNF_PROVIDER,
                "dataset": ICNF_DATASET_TITLE,
                "wfs_endpoint": ICNF_WFS_ENDPOINT,
                "downloaded_date": ICNF_DOWNLOAD_DATE,
                "terms_url": ICNF_TERMS_URL,
                "credit_line": (
                    f"{ICNF_DATASET_TITLE}, WFS {ICNF_WFS_ENDPOINT}, downloaded {ICNF_DOWNLOAD_DATE}. "
                    f"Use the layer name and full GetFeature URL alongside this date when reusing. "
                    f"Terms: {ICNF_TERMS_URL}."
                ),
                "referenced_layers": layer_attributions,
            },
            "pt_firesprd": {
                "dataset": PT_FIRESPRD_TITLE,
                "credit": PT_FIRESPRD_CREDIT,
                "url": PT_FIRESPRD_ZENODO_URL,
                "license": PT_FIRESPRD_LICENSE,
                "credit_line": (
                    f"{PT_FIRESPRD_TITLE} — {PT_FIRESPRD_CREDIT}, {PT_FIRESPRD_ZENODO_URL} "
                    f"({PT_FIRESPRD_LICENSE})."
                ),
            },
        },
        "privacy": {
            "contains_personal_data": False,
            "excluded_fields": list(EXCLUDED_PERSONAL_FIELDS),
            "pii_screen_matches": stats["pii_screen_matches"],
            "note": (
                "Zero personal fields. PI_Local is excluded upstream and absent from all outputs; "
                "only official administrative units (district, municipality, civil parish) and "
                "non-personal incident/spatial metrics are retained."
            ),
        },
        "thresholds": {
            "equal_area_crs": EQUAL_AREA_CRS,
            "high_iou_threshold": HIGH_IOU_THRESHOLD,
            "moderate_iou_threshold": MODERATE_IOU_THRESHOLD,
            "split_min_cov_pt": SPLIT_MIN_COV_PT,
            "split_min_cov_icnf": SPLIT_MIN_COV_ICNF,
            "shared_peer_min_cov_pt": SHARED_PEER_MIN_COV_PT,
            "contemporaneous_window_days": CONTEMPORANEOUS_WINDOW_DAYS,
            "candidate_pair_filters": {
                "min_cov_pt": CANDIDATE_MIN_COV_PT,
                "min_cov_icnf": CANDIDATE_MIN_COV_ICNF,
                "min_iou": CANDIDATE_MIN_IOU,
                "always_include_id_matches": True,
            },
        },
        "counts": {
            "pt_reconstructions": stats["pt_reconstructions"],
            "candidate_pairs": stats["candidate_pairs"],
            "distinct_icnf_records_in_candidates": stats["distinct_icnf_records_in_candidates"],
            "id_matched_pt_reconstructions": stats["id_matched_pt_reconstructions"],
            "no_id_match_pt_reconstructions": stats["no_id_match_pt_reconstructions"],
            "split_record_pt_reconstructions": stats["split_record_pt_reconstructions"],
            "shared_icnf_perimeter_pt_reconstructions": stats[
                "shared_icnf_perimeter_pt_reconstructions"
            ],
            "date_discrepancy_pt_reconstructions": stats["date_discrepancy_pt_reconstructions"],
        },
        "link_class_counts": stats["link_class_counts"],
        "cardinality_counts": stats["cardinality_counts"],
        "id_link_status_counts": stats["id_link_status_counts"],
        "date_discrepancy_flag_counts": stats["date_discrepancy_flag_counts"],
        "iou_quantiles": {
            "id_union_epsg3035": stats["id_union_iou_quantiles"],
            "combined_union_epsg3035": stats["combined_union_iou_quantiles"],
        },
        "exceptions": exceptions,
        "inputs": input_digests,
        "artifacts": {
            SUMMARY_CSV_NAME: {
                "bytes": summary_csv.stat().st_size,
                "sha256": sha256_file(summary_csv),
                "rows": len(summary_rows),
                "columns": list(SUMMARY_COLUMNS),
            },
            CANDIDATES_CSV_NAME: {
                "bytes": candidates_csv.stat().st_size,
                "sha256": sha256_file(candidates_csv),
                "rows": len(candidate_rows),
                "columns": list(CANDIDATE_COLUMNS),
            },
        },
    }

    index_payload["artifact_size_bytes"] = {
        SUMMARY_CSV_NAME: summary_csv.stat().st_size,
        CANDIDATES_CSV_NAME: candidates_csv.stat().st_size,
        "budget_bytes": MAX_TOTAL_BYTES,
    }
    index_json.write_text(
        json.dumps(index_payload, indent=2, ensure_ascii=False) + "\n",
        encoding="utf-8",
    )

    checksum_entries = [
        (sha256_file(summary_csv), SUMMARY_CSV_NAME),
        (sha256_file(candidates_csv), CANDIDATES_CSV_NAME),
        (sha256_file(index_json), INDEX_JSON_NAME),
    ]
    checksums_path.write_text(
        "".join(f"{digest}  {name}\n" for digest, name in checksum_entries),
        encoding="utf-8",
    )

    total_bytes = sum(
        p.stat().st_size for p in (summary_csv, candidates_csv, index_json, checksums_path)
    )
    if total_bytes >= MAX_TOTAL_BYTES:
        raise ValueError(
            f"Committed output budget exceeded: {total_bytes:,} bytes >= {MAX_TOTAL_BYTES:,}"
        )
    index_payload["artifact_size_bytes"]["total_bytes"] = total_bytes
    return index_payload
