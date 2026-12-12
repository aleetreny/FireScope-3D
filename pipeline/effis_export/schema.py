"""Shared constants, schemas, attribution notices, and caveats for EFFIS scientific exports."""

from __future__ import annotations

import hashlib
import json
from datetime import date
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
DATA = ROOT / "data"
EFFIS_ZIP = DATA / "raw/spain-atlas/effis.zip"
EFFIS_SHP_MEMBER = "effis_layer/modis.ba.poly.shp"
EFFIS_README_MEMBER = "effis_layer/readme.txt"
FIRMS_TABLES_DIR = DATA / "cache/chronicle/tables"
FIRMS_MANIFEST_PATH = DATA / "cache/chronicle/firms.json"
EFFIS_PROFILES_DIR = DATA / "cache/effis-profiles"
EFFIS_SCENES_DIR = DATA / "processed/effis-scenes"
OUT_DIR = DATA / "cache/effis-export"

RELEASE_TAG = "atlas-effis-export-v1"
RELEASE_BASE_URL = f"https://github.com/aleetreny/fireline-atlas/releases/download/{RELEASE_TAG}/"
SNAPSHOT_DATE = "2026-12-12"
ZIP_TIMESTAMP = (2026, 12, 12, 0, 0, 0)

EFFIS_SHA256 = "01211e2308df1fdeeb9a292af65551ea68fb8fa7e8e003a822f20681c6bce541"
EFFIS_URL = "https://forest-fire.emergency.copernicus.eu/applications/data-and-services"
EFFIS_DOWNLOAD_URL = "https://forest-fire.emergency.copernicus.eu/downloads/data.request.form/effis_layer.zip"
EFFIS_LICENSE_URL = "https://forest-fire.emergency.copernicus.eu/about-effis/data-license"
CC_BY_4_URL = "https://creativecommons.org/licenses/by/4.0/"
FIRMS_URL = "https://firms.modaps.eosdis.nasa.gov/country/"
OPEN_METEO_LICENSE_URL = "https://open-meteo.com/en/licence"
EARTH_SEARCH_URL = "https://earth-search.aws.element84.com/v1"

CUTOFF_DATE = date(2025, 12, 31)
PRIOR_WINDOW_DAYS = 7
FIRMS_YEARS = tuple(range(2016, 2026))
EXAMPLE_EFFIS_ID = "281119"

# Strict GitHub Release safety ceiling (< 1.8 GB per asset).
MAX_ASSET_BYTES = 1_800_000_000

GPKG_NAME = "effis-firms-2016-2026.gpkg"
PARQUET_PERIMETERS_NAME = "effis-perimeters.parquet"
PARQUET_FIRMS_NAME = "effis-firms.parquet"
EXAMPLE_ZIP_NAME = f"effis-{EXAMPLE_EFFIS_ID}.zip"
MANIFEST_NAME = "manifest.json"
CHECKSUMS_NAME = "SHA256SUMS"
LICENSES_NAME = "LICENSES.txt"
README_NAME = "README.txt"

GPKG_LAYER_PERIMETERS = "effis_perimeters"
GPKG_LAYER_FIRMS = "firms_associations"
GPKG_TABLE_FIRMS_SOURCES = "firms_sources"
GPKG_TABLE_METADATA = "dataset_metadata"

# Same CORINE cover columns as pipeline/spain_atlas/catalogue.py and pipeline/atlas/effis_profiles.py.
COVER_FIELDS: tuple[tuple[str, str, str], ...] = (
    ("BROADLEA", "broadlea_pct", "broad-leaved forest"),
    ("CONIFER", "conifer_pct", "coniferous forest"),
    ("MIXED", "mixed_pct", "mixed forest"),
    ("SCLEROPH", "scleroph_pct", "sclerophyllous vegetation"),
    ("TRANSIT", "transit_pct", "transitional woodland and scrub"),
    ("OTHERNATLC", "othernatlc_pct", "other natural cover"),
    ("AGRIAREAS", "agriareas_pct", "agricultural land"),
    ("ARTIFSURF", "artifsurf_pct", "artificial surfaces"),
    ("OTHERLC", "otherlc_pct", "other cover"),
)

COUNTRY_ISO2_MAP: dict[str, str] = {
    "UK": "GB",
    "EL": "GR",
    "KS": "XK",
}

SATELLITE_NAMES: dict[str, str] = {
    "Terra": "Terra",
    "Aqua": "Aqua",
    "N": "Suomi NPP",
    "N20": "NOAA-20",
}

SATELLITE_SHORT_CODE: dict[str, str] = {
    "Terra": "T",
    "Aqua": "A",
    "N": "N",
    "N20": "1",
}

FIRMS_STATUS_COMPLETE = "complete"
FIRMS_STATUS_POST_CUTOFF = "incomplete_post_cutoff"
FIRMS_STATUS_DEGENERATE = "incomplete_degenerate_geometry"
FIRMS_STATUS_BOTH = "incomplete_post_cutoff_and_degenerate_geometry"

WINDOW_PHASE_PRIOR = "prior_7d"
WINDOW_PHASE_INTERVAL = "mapping_interval"

PERIMETER_COLUMNS: tuple[str, ...] = (
    "effis_id",
    "effis_id_int",
    "source_row_index",
    "firedate_raw",
    "finaldate_raw",
    "lastupdate_raw",
    "start_date",
    "end_date",
    "prior_window_start",
    "mapping_days",
    "fire_year",
    "effis_class",
    "country_raw",
    "country_iso2",
    "province",
    "commune",
    "source_area_ha",
    "geometry_valid_area",
    "geometry_area_ha",
    "perimeter_m",
    "geometry_components",
    "rep_lon",
    "rep_lat",
    "cover_available",
    "broadlea_pct",
    "conifer_pct",
    "mixed_pct",
    "scleroph_pct",
    "transit_pct",
    "othernatlc_pct",
    "agriareas_pct",
    "artifsurf_pct",
    "otherlc_pct",
    "percna2k_pct",
    "firms_cutoff_date",
    "firms_complete",
    "firms_status",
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
    "has_local_scene",
)

FIRMS_COLUMNS: tuple[str, ...] = (
    "association_id",
    "effis_id",
    "effis_id_int",
    "source_row_index",
    "acq_date",
    "acq_time_hhmm",
    "acquired_utc",
    "day_offset",
    "window_phase",
    "longitude",
    "latitude",
    "instrument",
    "satellite",
    "satellite_name",
    "confidence",
    "low_confidence",
    "frp_mw",
    "valid_frp",
    "bright_k",
    "thermal_k",
    "scan_km",
    "track_km",
    "daynight",
    "version",
    "fire_type",
    "source_platform",
    "source_year",
    "source_archive",
    "source_table",
    "shared_perimeter_count",
    "shared_effis_ids",
)

DAILY_CSV_COLUMNS: tuple[str, ...] = (
    "effis_id",
    "utc_day",
    "day_offset",
    "window_phase",
    "firms_available",
    "firms_status",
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
)

BY_SATELLITE_CSV_COLUMNS: tuple[str, ...] = (
    "effis_id",
    "utc_day",
    "day_offset",
    "window_phase",
    "satellite",
    "satellite_name",
    "instrument",
    "detections",
    "low_confidence_detections",
    "valid_frp_count",
    "first_utc",
    "last_utc",
    "peak_frp_mw",
)

WEATHER_CSV_COLUMNS: tuple[str, ...] = (
    "utc_time",
    "temperature_2m_c",
    "relative_humidity_2m_pct",
    "wind_speed_10m_kmh",
    "wind_direction_10m_deg",
    "precipitation_mm",
)

FORMAT_DECISION: dict[str, object] = {
    "primary_gis_format": "GeoPackage (.gpkg, OGC 12-128r18 / SQLite 3)",
    "analytical_companion_format": "GeoParquet 1.1.0 (.parquet, ZSTD + covering bbox)",
    "rationale": [
        "GeoPackage is natively readable out of the box in QGIS, ArcGIS Pro, GRASS, GDAL/OGR, R sf, and Python (pyogrio/geopandas/sqlite3) without requiring optional Arrow/Parquet GDAL drivers (notably absent from standard PyPI GDAL/pyogrio builds).",
        "A single offline .gpkg file bundles both full-resolution spatial layers (109,675 unsimplified EFFIS MultiPolygons and 656,813 exact FIRMS Points) plus non-spatial provenance tables (firms_sources, dataset_metadata), R-tree spatial indexes, and B-tree indexes on effis_id and dates for millisecond single-ID extraction.",
        "SQLite preserves strict SQL NULL vs 0 semantics, unlike ESRI Shapefile DBF numeric fields, and keeps the full uncompressed multi-layer database comfortably below the 1.8 GB release asset cap.",
        "GeoParquet 1.1.0 companions (effis-perimeters.parquet and effis-firms.parquet) provide ~3x smaller downloads and fast columnar scans for DuckDB, PyArrow, Polars, and GeoPandas sorted by effis_id_int for row-group pruning.",
    ],
}

SCIENTIFIC_CAVEATS: tuple[str, ...] = (
    "EFFIS FIREDATE and FINALDATE are satellite mapping product timestamps, NOT ignition or extinction times. Never infer exact ignition hour or burning duration from them.",
    "Zero FIRMS detections (0) on a complete record (firms_complete=true) means no MODIS/VIIRS type=0 pixel centre fell inside the WGS84 perimeter during the 7 prior UTC days or the inclusive mapping interval. Small, brief, cloud-obscured, or under-canopy fires frequently produce 0 FIRMS detections; zero detections never means no fire occurred.",
    "Incomplete records (firms_complete=false: mapping interval ending after 2025-12-31 or degenerate <1 m² geometry) have explicit NULL FIRMS metrics, never 0. Do not coalesce NULL to 0.",
    "Two EFFIS records (227378 in 2024 and 558947 in 2026) have degenerate sub-metre polygons (<1 m² in EPSG:3035). Their raw WGS84 geometries are preserved intact, while geometry_area_ha, perimeter_m, and FIRMS linkage are explicitly NULL.",
    "EFFIS geometries are retained unsimplified in WGS84 (EPSG:4326). source_area_ha is the verbatim EFFIS integer AREA_HA (which rounds sub-hectare scars to 0 on 1,142 records); geometry_area_ha is planar EPSG:3035 area. Keep both distinct.",
    "EFFIS does not separate wildland fires from prescribed or agricultural burns, and consecutive fires can merge into one mapped scar. Multiple records can overlap spatially or temporally; do not sum hectares indiscriminately.",
    "EFFIS CORINE land cover percentages are NULL on 1,881 records; PROVINCE ('N.A.' on 37,133 rows) and COMMUNE ('N.A.' on 52,312 rows) keep verbatim source sentinels; COUNTRY is NULL on 3 records; PERCNA2K can slightly exceed 100.0 (up to 100.246%) in the upstream shapefile.",
    "FIRMS associations link exact pixel centres (WGS84 covered_by predicate) from NASA FIRMS annual country archives (MODIS Terra/Aqua 2016–2025, VIIRS Suomi NPP 2016–2025, VIIRS NOAA-20 from 2018-04-01 through 2025-12-31; type=0 presumed vegetation fire only; NOAA-21 is not present). Sensor availability changes across years.",
    "38 distinct FIRMS observations fall inside two overlapping EFFIS perimeters simultaneously (76 of 656,813 associations across 16 perimeters), flagged via shared_perimeter_count and shared_effis_ids. Deduplicate before global thermal totals.",
    "Confidence scales differ by instrument (MODIS 0–100 integer; VIIRS l/n/h categorical). low_confidence flags VIIRS 'l' and MODIS <30 while retaining them in counts. Never sum FRP across pixels or overpasses as total released energy.",
    "Representative points (rep_lon, rep_lat) lie inside/on the mapped perimeter for orientation only and are NOT ignition points.",
)

LOCAL_SCENE_CAVEATS: tuple[str, ...] = (
    "Local Sentinel-2 L2A RGB comparisons (before.png, after.png) are 10 m true-colour visual crops reprojected to EPSG:4326 with world files and CRS sidecars (.pgw, .prj, .png.aux.xml). They only bracket surface change between two cloud-screened passes and cannot determine ignition time, fire spread path, or field burn severity.",
    "Local hourly weather comes from retrospective ERA5 reanalysis via Open-Meteo on a coarse ~0.25° grid (grid coordinates recorded in weather.json). It provides regional synoptic context only and does not represent local station observations, terrain channelling, or gusts.",
)

LICENSES_METADATA: dict[str, dict[str, str]] = {
    "effis": {
        "name": "EFFIS/WILDFIRE Database (MODIS Burnt Areas)",
        "copyright": "© European Union, 1995–2026, European Commission Joint Research Centre (JRC)",
        "license": "CC BY 4.0 / European Commission Reuse Decision (2011/833/EU)",
        "license_url": EFFIS_LICENSE_URL,
        "spdx_url": CC_BY_4_URL,
        "source_url": EFFIS_URL,
        "modifications": (
            "Independent derivative packaging by Fireline Atlas: full WGS84 geometries promoted "
            "losslessly to MultiPolygon, derived equal-area EPSG:3035 area and WGS84 geodesic "
            "perimeter metrics, explicit null/zero flags, and conservative WGS84 linkage to NASA FIRMS."
        ),
    },
    "firms": {
        "name": "NASA FIRMS Annual Country Active Fire Archives (MODIS C6/C6.1, VIIRS S-NPP & NOAA-20)",
        "copyright": "NASA EOSDIS LANCE / Fire Information for Resource Management System (FIRMS)",
        "license": "NASA Open Data Policy (public access with attribution/acknowledgment)",
        "source_url": FIRMS_URL,
        "acknowledgment": (
            "We acknowledge the use of data and/or imagery from NASA's Fire Information for "
            "Resource Management System (FIRMS) (https://earthdata.nasa.gov/firms), part of "
            "NASA's Earth Science Data and Information System (ESDIS)."
        ),
    },
    "sentinel2_scenes": {
        "name": "Copernicus Sentinel-2 L2A visual scenes via Element 84 Earth Search (where local scene is included)",
        "copyright": "Contains modified Copernicus Sentinel data",
        "license": "Copernicus Sentinel Data Legal Notice (free, full and open access with attribution)",
        "source_url": EARTH_SEARCH_URL,
    },
    "era5_weather": {
        "name": "Hourly ERA5 reanalysis via Open-Meteo Archive API (where local scene is included)",
        "copyright": "Contains modified Copernicus Climate Change Service information; served via Open-Meteo",
        "license": "CC BY 4.0",
        "license_url": OPEN_METEO_LICENSE_URL,
    },
    "code": {
        "name": "Fireline Atlas export pipeline (pipeline/effis_export/)",
        "copyright": "Copyright (c) 2026 aleetreny and the FireScope 3D contributors",
        "license": "MIT",
    },
}


def sha256_file(path: Path) -> str:
    with path.open("rb") as fh:
        return hashlib.file_digest(fh, "sha256").hexdigest()


def sha256_bytes(data: bytes) -> str:
    return hashlib.sha256(data).hexdigest()


def json_dumps_pretty(obj: object) -> bytes:
    return (json.dumps(obj, indent=2, ensure_ascii=False, allow_nan=False) + "\n").encode("utf-8")


def json_dumps_compact(obj: object) -> bytes:
    return json.dumps(obj, separators=(",", ":"), ensure_ascii=False, allow_nan=False).encode("utf-8")


def is_low_confidence(instrument: str, confidence: str) -> bool:
    if instrument == "VIIRS":
        return confidence == "l"
    return int(confidence) < 30


def format_hhmm_utc(hhmm: int) -> str:
    hour, minute = divmod(int(hhmm), 100)
    if not (0 <= hour <= 23 and 0 <= minute <= 59):
        raise ValueError(f"Invalid HHMM value: {hhmm}")
    return f"{hour:02d}:{minute:02d}"


def build_licenses_text(effis_readme: str | None = None, include_scene_sources: bool = True) -> str:
    lines = [
        "FIRELINE ATLAS — EFFIS + NASA FIRMS SCIENTIFIC EXPORT",
        f"Release: {RELEASE_TAG} (EFFIS snapshot {SNAPSHOT_DATE}; FIRMS cutoff {CUTOFF_DATE.isoformat()})",
        "========================================================================",
        "",
        "1. EFFIS / WILDFIRE DATABASE (BURNED AREA PERIMETERS)",
        "   Source: European Commission Joint Research Centre (JRC), EFFIS Rapid Damage Assessment",
        f"   Portal: {EFFIS_URL}",
        f"   Snapshot archive: {EFFIS_DOWNLOAD_URL}",
        f"   Snapshot SHA-256: {EFFIS_SHA256}",
        "   Copyright: © European Union, 1995–2026",
        f"   Licence: CC BY 4.0 ({CC_BY_4_URL}) / EC Reuse Decision 2011/833/EU",
        f"   EFFIS Data Licence: {EFFIS_LICENSE_URL}",
        "   Modifications: Unsimplified WGS84 geometries promoted losslessly to MultiPolygon,",
        "   EPSG:3035 planar area & WGS84 geodesic perimeter added, explicit null/zero flags,",
        "   and spatial-temporal linkage to NASA FIRMS active fire pixel centres.",
        "",
        "2. NASA FIRMS (MODIS & VIIRS ACTIVE FIRE DETECTIONS)",
        "   Source: NASA EOSDIS LANCE — FIRMS Annual Country Archives (2016–2025)",
        f"   Portal: {FIRMS_URL}",
        "   Acknowledgment: We acknowledge the use of data and/or imagery from NASA's Fire",
        "   Information for Resource Management System (FIRMS) (https://earthdata.nasa.gov/firms),",
        "   part of NASA's Earth Science Data and Information System (ESDIS).",
        "   Coverage: MODIS Terra/Aqua (2016–2025), VIIRS Suomi NPP (2016–2025),",
        "   VIIRS NOAA-20 (2018-04-01 to 2025-12-31), type=0 (presumed vegetation fire) only.",
        "",
    ]
    if include_scene_sources:
        lines.extend(
            [
                "3. LOCAL SENTINEL-2 VISUAL COMPARISONS (WHEN INCLUDED IN CASE EXPORTS)",
                "   Credit: Contains modified Copernicus Sentinel data. Sentinel-2 L2A via Element 84 Earth Search.",
                f"   Catalog: {EARTH_SEARCH_URL}",
                "   Licence: Copernicus Sentinel Data free, full and open access with attribution.",
                "",
                "4. LOCAL HOURLY WEATHER CONTEXT (WHEN INCLUDED IN CASE EXPORTS)",
                "   Source: ERA5 reanalysis via Open-Meteo Archive API (Copernicus Climate Change Service).",
                f"   Licence: CC BY 4.0 ({OPEN_METEO_LICENSE_URL}).",
                "",
                "5. EXPORT PIPELINE CODE",
                "   Licence: MIT License — Copyright (c) 2026 aleetreny and the FireScope 3D contributors.",
                "   Note: The MIT licence applies to pipeline code only and does not supersede upstream data licences.",
                "",
            ]
        )
    else:
        lines.extend(
            [
                "3. EXPORT PIPELINE CODE",
                "   Licence: MIT License — Copyright (c) 2026 aleetreny and the FireScope 3D contributors.",
                "   Note: The MIT licence applies to pipeline code only and does not supersede upstream data licences.",
                "",
            ]
        )
    if effis_readme:
        lines.extend(
            [
                "------------------------------------------------------------------------",
                "VERBATIM UPSTREAM EFFIS ARCHIVE NOTICE (effis_layer/readme.txt)",
                "------------------------------------------------------------------------",
                effis_readme.strip(),
                "",
            ]
        )
    return "\n".join(lines)
