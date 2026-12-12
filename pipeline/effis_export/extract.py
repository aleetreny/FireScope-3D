"""Single-command offline analyst extractor for any EFFIS perimeter ID."""

from __future__ import annotations

import csv
import json
import sqlite3
from collections import defaultdict
from datetime import UTC, date, datetime, timedelta
from io import BytesIO, StringIO
from pathlib import Path
from typing import Any
from xml.sax import saxutils
from zipfile import ZIP_DEFLATED, ZIP_STORED, ZipFile, ZipInfo

import pandas as pd
import pyarrow.parquet as pq
import pyogrio
import shapely as sh
from PIL import Image
from pyproj import CRS

from .schema import (
    BY_SATELLITE_CSV_COLUMNS,
    CHECKSUMS_NAME,
    COVER_FIELDS,
    CUTOFF_DATE,
    DAILY_CSV_COLUMNS,
    EFFIS_README_MEMBER,
    EFFIS_SCENES_DIR,
    EFFIS_SHA256,
    EFFIS_ZIP,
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
    LICENSES_METADATA,
    LICENSES_NAME,
    LOCAL_SCENE_CAVEATS,
    MANIFEST_NAME,
    OUT_DIR,
    PARQUET_FIRMS_NAME,
    PARQUET_PERIMETERS_NAME,
    PRIOR_WINDOW_DAYS,
    README_NAME,
    RELEASE_TAG,
    ROOT,
    SCIENTIFIC_CAVEATS,
    SNAPSHOT_DATE,
    WEATHER_CSV_COLUMNS,
    WINDOW_PHASE_INTERVAL,
    WINDOW_PHASE_PRIOR,
    ZIP_TIMESTAMP,
    build_licenses_text,
    format_hhmm_utc,
    json_dumps_pretty,
    sha256_bytes,
)

WGS84_WKT = CRS.from_epsg(4326).to_wkt()
WGS84_PAM_XML = (
    f'<PAMDataset>\n  <SRS dataAxisToSRSAxisMapping="2,1">{saxutils.escape(WGS84_WKT)}</SRS>\n</PAMDataset>\n'
).encode()


def _clean_scalar(value: Any) -> Any:
    if value is None:
        return None
    if isinstance(value, pd.Timestamp):
        if pd.isna(value):
            return None
        if value.tzinfo is None:
            value = value.tz_localize("UTC")
        else:
            value = value.tz_convert("UTC")
        return value.strftime("%Y-%m-%dT%H:%M:%SZ")
    if isinstance(value, datetime):
        dt = value.replace(tzinfo=UTC) if value.tzinfo is None else value.astimezone(UTC)
        return dt.strftime("%Y-%m-%dT%H:%M:%SZ")
    if isinstance(value, date):
        return value.isoformat()
    try:
        if pd.isna(value):
            return None
    except (TypeError, ValueError):
        pass
    if hasattr(value, "item"):
        return value.item()
    return value


def _normalize_id(effis_id: str | int) -> str:
    eid = str(effis_id).strip()
    if not eid or not eid.isdecimal():
        raise ValueError(f"Invalid EFFIS id (must be base-10 digits): {effis_id!r}")
    return eid


def _to_csv_bytes(rows: list[dict[str, Any]], columns: tuple[str, ...]) -> bytes:
    buf = StringIO()
    writer = csv.DictWriter(buf, fieldnames=list(columns), lineterminator="\n")
    writer.writeheader()
    for row in rows:
        formatted: dict[str, Any] = {}
        for col in columns:
            val = row.get(col)
            if val is None:
                formatted[col] = ""
            elif isinstance(val, bool):
                formatted[col] = "true" if val else "false"
            else:
                formatted[col] = val
        writer.writerow(formatted)
    return buf.getvalue().encode("utf-8")


def _resolve_source(source: Path) -> tuple[str, Path, Path | None]:
    """Resolve source path to ('gpkg', gpkg_path, None) or ('parquet', perim_pq, firms_pq)."""
    if source.is_dir():
        gpkg = source / GPKG_NAME
        if gpkg.is_file():
            return "gpkg", gpkg, None
        perim = source / PARQUET_PERIMETERS_NAME
        firms = source / PARQUET_FIRMS_NAME
        if perim.is_file() and firms.is_file():
            return "parquet", perim, firms
        raise FileNotFoundError(
            f"No {GPKG_NAME} or ({PARQUET_PERIMETERS_NAME}, {PARQUET_FIRMS_NAME}) found in {source}"
        )
    if not source.is_file():
        raise FileNotFoundError(f"Source file not found: {source}")
    if source.suffix.lower() == ".gpkg":
        return "gpkg", source, None
    if source.suffix.lower() == ".parquet":
        firms = source.with_name(PARQUET_FIRMS_NAME)
        if not firms.is_file():
            raise FileNotFoundError(f"Companion FIRMS GeoParquet not found beside {source}: {firms}")
        return "parquet", source, firms
    raise ValueError(f"Unsupported source format (expected .gpkg, .parquet, or directory): {source}")


def _coerce_perimeter_record(raw: dict[str, Any]) -> dict[str, Any]:
    """Normalize nullable ints/bools/strings read from either GeoPackage or GeoParquet."""
    rec = {k: _clean_scalar(v) for k, v in raw.items() if k != "geometry"}
    int_fields = (
        "effis_id_int",
        "source_row_index",
        "mapping_days",
        "fire_year",
        "source_area_ha",
        "geometry_components",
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
    )
    for col in int_fields:
        if rec.get(col) is not None:
            rec[col] = int(rec[col])
    bool_fields = (
        "geometry_valid_area",
        "cover_available",
        "firms_complete",
        "has_local_scene",
    )
    for col in bool_fields:
        if rec.get(col) is not None:
            rec[col] = bool(rec[col])
    return rec


def _coerce_detection_record(raw: dict[str, Any]) -> dict[str, Any]:
    rec = {k: _clean_scalar(v) for k, v in raw.items() if k != "geometry"}
    for col in (
        "association_id",
        "effis_id_int",
        "source_row_index",
        "acq_time_hhmm",
        "day_offset",
        "fire_type",
        "source_year",
        "shared_perimeter_count",
    ):
        if rec.get(col) is not None:
            rec[col] = int(rec[col])
    for col in ("low_confidence", "valid_frp"):
        if rec.get(col) is not None:
            rec[col] = bool(rec[col])
    for col in ("longitude", "latitude", "frp_mw", "bright_k", "thermal_k", "scan_km", "track_km"):
        if rec.get(col) is not None:
            rec[col] = float(rec[col])
    return rec


def _read_case_from_gpkg(
    gpkg_path: Path, effis_id: str
) -> tuple[dict[str, Any], sh.Geometry, list[dict[str, Any]], list[dict[str, Any]], dict[str, str]]:
    perim_df = pyogrio.read_dataframe(
        gpkg_path, layer=GPKG_LAYER_PERIMETERS, where=f"effis_id = '{effis_id}'"
    )
    if len(perim_df) == 0:
        raise KeyError(f"EFFIS perimeter id {effis_id!r} not found in {gpkg_path}")
    if len(perim_df) != 1:
        raise ValueError(f"Duplicate EFFIS perimeter id {effis_id!r} in {gpkg_path}")

    geom = perim_df.geometry.iloc[0]
    row = _coerce_perimeter_record(perim_df.drop(columns=["geometry"]).iloc[0].to_dict())

    firms_df = pyogrio.read_dataframe(
        gpkg_path, layer=GPKG_LAYER_FIRMS, where=f"effis_id = '{effis_id}'"
    )
    detections = [
        _coerce_detection_record(r)
        for r in firms_df.drop(columns=["geometry"]).to_dict(orient="records")
    ]
    detections.sort(
        key=lambda r: (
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

    firms_sources: list[dict[str, Any]] = []
    dataset_meta: dict[str, str] = {}
    with sqlite3.connect(gpkg_path) as db:
        db.row_factory = sqlite3.Row
        tables = {r[0] for r in db.execute("SELECT name FROM sqlite_master WHERE type='table'")}
        if GPKG_TABLE_FIRMS_SOURCES in tables:
            firms_sources = [
                {k: _clean_scalar(v) for k, v in dict(r).items() if k != "fid"}
                for r in db.execute(f"SELECT * FROM {GPKG_TABLE_FIRMS_SOURCES} ORDER BY year, platform")
            ]
        if GPKG_TABLE_METADATA in tables:
            for r in db.execute(f"SELECT key, value FROM {GPKG_TABLE_METADATA}"):
                dataset_meta[str(r["key"])] = str(r["value"])

    return row, geom, detections, firms_sources, dataset_meta


def _read_case_from_parquet(
    perim_pq: Path, firms_pq: Path, effis_id: str
) -> tuple[dict[str, Any], sh.Geometry, list[dict[str, Any]], list[dict[str, Any]], dict[str, str]]:
    eid_int = int(effis_id)
    ptable = pq.read_table(perim_pq, filters=[("effis_id_int", "=", eid_int)])
    if ptable.num_rows == 0:
        raise KeyError(f"EFFIS perimeter id {effis_id!r} not found in {perim_pq}")
    if ptable.num_rows != 1:
        raise ValueError(f"Duplicate EFFIS perimeter id {effis_id!r} in {perim_pq}")

    raw_row = ptable.to_pylist()[0]
    geom = sh.from_wkb(raw_row.pop("geometry"))
    raw_row.pop("bbox", None)
    row = _coerce_perimeter_record(raw_row)

    ftable = pq.read_table(firms_pq, filters=[("effis_id_int", "=", eid_int)])
    detections = []
    for rec in ftable.to_pylist():
        rec.pop("geometry", None)
        rec.pop("bbox", None)
        detections.append(_coerce_detection_record(rec))
    detections.sort(
        key=lambda r: (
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

    firms_sources: list[dict[str, Any]] = []
    dataset_meta: dict[str, str] = {}
    manifest_path = perim_pq.with_name(MANIFEST_NAME)
    if manifest_path.is_file():
        manifest = json.loads(manifest_path.read_bytes())
        firms_sources = manifest.get("firms_sources", [])
        dataset_meta = {
            "release_tag": str(manifest.get("release", RELEASE_TAG)),
            "snapshot_date": str(manifest.get("snapshot_date", SNAPSHOT_DATE)),
            "firms_cutoff_date": str(manifest.get("cutoff_date", CUTOFF_DATE.isoformat())),
        }

    return row, geom, detections, firms_sources, dataset_meta


def build_daily_rows(
    perimeter: dict[str, Any], detections: list[dict[str, Any]]
) -> list[dict[str, Any]]:
    """Build complete calendar series [start_date - 7d, end_date], including zero-detection days."""
    effis_id = perimeter["effis_id"]
    first = date.fromisoformat(perimeter["start_date"])
    last = date.fromisoformat(perimeter["end_date"])
    window_start = first - timedelta(days=PRIOR_WINDOW_DAYS)
    complete = bool(perimeter["firms_complete"])
    status = str(perimeter["firms_status"])

    if not complete and detections:
        raise ValueError(f"Incomplete record {effis_id} unexpectedly carries {len(detections)} detections")

    by_day: dict[str, list[dict[str, Any]]] = defaultdict(list)
    for det in detections:
        by_day[det["acq_date"]].append(det)

    rows: list[dict[str, Any]] = []
    total_days = (last - window_start).days + 1
    for step in range(total_days):
        cur = window_start + timedelta(days=step)
        day_str = cur.isoformat()
        offset = (cur - first).days
        phase = WINDOW_PHASE_PRIOR if offset < 0 else WINDOW_PHASE_INTERVAL

        if not complete:
            # Explicit NULL (None -> empty CSV cell) for every metric on incomplete records.
            rows.append(
                {
                    "effis_id": effis_id,
                    "utc_day": day_str,
                    "day_offset": offset,
                    "window_phase": phase,
                    "firms_available": False,
                    "firms_status": status,
                    "firms_detections": None,
                    "modis_detections": None,
                    "viirs_detections": None,
                    "low_confidence_detections": None,
                    "shared_detections": None,
                    "first_utc": None,
                    "last_utc": None,
                    "satellites": None,
                    "instruments": None,
                    "peak_frp_mw": None,
                }
            )
            continue

        day_dets = by_day.get(day_str, [])
        if not day_dets:
            # Explicit ZERO on observed days with no detections; timestamps & peak remain NULL.
            rows.append(
                {
                    "effis_id": effis_id,
                    "utc_day": day_str,
                    "day_offset": offset,
                    "window_phase": phase,
                    "firms_available": True,
                    "firms_status": status,
                    "firms_detections": 0,
                    "modis_detections": 0,
                    "viirs_detections": 0,
                    "low_confidence_detections": 0,
                    "shared_detections": 0,
                    "first_utc": None,
                    "last_utc": None,
                    "satellites": None,
                    "instruments": None,
                    "peak_frp_mw": None,
                }
            )
            continue

        valid_frps = [d["frp_mw"] for d in day_dets if d["valid_frp"] and d["frp_mw"] is not None]
        rows.append(
            {
                "effis_id": effis_id,
                "utc_day": day_str,
                "day_offset": offset,
                "window_phase": phase,
                "firms_available": True,
                "firms_status": status,
                "firms_detections": len(day_dets),
                "modis_detections": sum(1 for d in day_dets if d["instrument"] == "MODIS"),
                "viirs_detections": sum(1 for d in day_dets if d["instrument"] == "VIIRS"),
                "low_confidence_detections": sum(1 for d in day_dets if d["low_confidence"]),
                "shared_detections": sum(1 for d in day_dets if d["shared_perimeter_count"] > 1),
                "first_utc": format_hhmm_utc(min(d["acq_time_hhmm"] for d in day_dets)),
                "last_utc": format_hhmm_utc(max(d["acq_time_hhmm"] for d in day_dets)),
                "satellites": "|".join(sorted({d["satellite"] for d in day_dets})),
                "instruments": "|".join(sorted({d["instrument"] for d in day_dets})),
                "peak_frp_mw": round(max(valid_frps), 3) if valid_frps else None,
            }
        )

    return rows


def build_by_satellite_rows(
    perimeter: dict[str, Any], detections: list[dict[str, Any]]
) -> list[dict[str, Any]]:
    grouped: dict[tuple[str, str], list[dict[str, Any]]] = defaultdict(list)
    for det in detections:
        grouped[(det["acq_date"], det["satellite"])].append(det)

    rows: list[dict[str, Any]] = []
    for (day_str, sat), items in sorted(grouped.items()):
        valid_frps = [d["frp_mw"] for d in items if d["valid_frp"] and d["frp_mw"] is not None]
        rows.append(
            {
                "effis_id": perimeter["effis_id"],
                "utc_day": day_str,
                "day_offset": items[0]["day_offset"],
                "window_phase": items[0]["window_phase"],
                "satellite": sat,
                "satellite_name": items[0]["satellite_name"],
                "instrument": items[0]["instrument"],
                "detections": len(items),
                "low_confidence_detections": sum(1 for d in items if d["low_confidence"]),
                "valid_frp_count": len(valid_frps),
                "first_utc": min(d["acquired_utc"] for d in items),
                "last_utc": max(d["acquired_utc"] for d in items),
                "peak_frp_mw": round(max(valid_frps), 3) if valid_frps else None,
            }
        )
    return rows


def _worldfile_text(bbox: list[float], width: int, height: int) -> str:
    w, s, e, n = bbox
    dx = (e - w) / width
    dy = (s - n) / height
    coords = [dx, 0.0, 0.0, dy, w + dx / 2.0, n + dy / 2.0]
    return "".join(f"{v:.15g}\n" for v in coords)


def _load_local_scene(
    effis_id: str, scenes_dir: Path | None
) -> tuple[dict[str, bytes], dict[str, Any]] | None:
    if scenes_dir is None:
        return None
    folder = scenes_dir / effis_id
    index_file = folder / "index.json"
    if not index_file.is_file():
        return None

    raw_index = json.loads(index_file.read_bytes())
    if str(raw_index.get("id")) != effis_id:
        raise ValueError(f"Scene index ID mismatch in {index_file}: {raw_index.get('id')!r} != {effis_id!r}")

    bbox = [float(v) for v in raw_index["bbox"]]
    if len(bbox) != 4 or not (bbox[0] < bbox[2] and bbox[1] < bbox[3]):
        raise ValueError(f"Invalid scene bbox in {index_file}: {bbox}")

    scene_files: dict[str, bytes] = {}
    images_meta: dict[str, Any] = {}

    for side in ("before", "after"):
        side_info = raw_index.get(side)
        if not side_info:
            continue
        img_name = side_info["image"]
        img_path = folder / img_name
        if not img_path.is_file():
            raise FileNotFoundError(f"Missing scene image {img_path}")
        img_bytes = img_path.read_bytes()
        digest = sha256_bytes(img_bytes)
        if digest != side_info["sha256"]:
            raise ValueError(f"SHA-256 mismatch for {img_path}: {digest} != {side_info['sha256']}")
        with Image.open(BytesIO(img_bytes)) as im:
            width, height = im.size
            mode = im.mode
        stem = Path(img_name).stem
        world_ext = ".pgw" if img_path.suffix.lower() == ".png" else ".jgw"
        scene_files[f"scene/{img_name}"] = img_bytes
        scene_files[f"scene/{stem}{world_ext}"] = _worldfile_text(bbox, width, height).encode("utf-8")
        scene_files[f"scene/{stem}.prj"] = (WGS84_WKT + "\n").encode("utf-8")
        scene_files[f"scene/{img_name}.aux.xml"] = WGS84_PAM_XML
        images_meta[side] = {
            "file": f"scene/{img_name}",
            "worldfile": f"scene/{stem}{world_ext}",
            "projection": f"scene/{stem}.prj",
            "pam_aux_xml": f"scene/{img_name}.aux.xml",
            "time_utc": side_info["time"],
            "stac_item": side_info["item"],
            "assets": side_info["assets"],
            "usable_share_inside_perimeter": side_info["usableShare"],
            "width_px": width,
            "height_px": height,
            "mode": mode,
            "bytes": len(img_bytes),
            "sha256": digest,
        }

    weather = raw_index.get("weather")
    weather_meta: dict[str, Any] | None = None
    if weather:
        start_dt = datetime.fromisoformat(weather["start"]).astimezone(UTC)
        fields = list(weather["fields"])
        expected_fields = [
            "temperature_2m",
            "relative_humidity_2m",
            "wind_speed_10m",
            "wind_direction_10m",
            "precipitation",
        ]
        if fields != expected_fields:
            raise ValueError(f"Unexpected weather fields in {index_file}: {fields}")
        weather_rows: list[dict[str, Any]] = []
        for idx, vals in enumerate(weather["rows"]):
            if len(vals) != len(expected_fields):
                raise ValueError(f"Malformed weather row {idx} in {index_file}")
            ts = (start_dt + timedelta(hours=idx)).strftime("%Y-%m-%dT%H:%M:%SZ")
            weather_rows.append(
                {
                    "utc_time": ts,
                    "temperature_2m_c": vals[0],
                    "relative_humidity_2m_pct": vals[1],
                    "wind_speed_10m_kmh": vals[2],
                    "wind_direction_10m_deg": vals[3],
                    "precipitation_mm": vals[4],
                }
            )
        weather_payload = dict(
            weather,
            attribution="ERA5 reanalysis via Open-Meteo Archive API (CC BY 4.0). Coarse ~0.25 deg grid contextual meteorology, not local station measurements.",
            units={
                "temperature_2m": "degC",
                "relative_humidity_2m": "percent",
                "wind_speed_10m": "km/h",
                "wind_direction_10m": "degrees_from_north",
                "precipitation": "mm",
            },
        )
        scene_files["scene/weather.json"] = json_dumps_pretty(weather_payload)
        scene_files["scene/weather_hourly.csv"] = _to_csv_bytes(weather_rows, WEATHER_CSV_COLUMNS)
        weather_meta = {
            "json_file": "scene/weather.json",
            "csv_file": "scene/weather_hourly.csv",
            "start_utc": weather["start"],
            "hours": len(weather_rows),
            "grid_lat": weather["lat"],
            "grid_lon": weather["lon"],
            "query_url": weather["url"],
            "source": "ERA5 via Open-Meteo Archive API (CC BY 4.0)",
        }

    try:
        rel_source = str(folder.resolve().relative_to(ROOT.resolve()))
    except ValueError:
        rel_source = str(folder)

    scene_provenance = dict(raw_index)
    scene_provenance["local_source_dir"] = rel_source
    scene_files["scene/scene_index.json"] = json_dumps_pretty(scene_provenance)

    scene_meta = {
        "local_source_dir": rel_source,
        "bbox_epsg4326": bbox,
        "credit": raw_index.get("credit"),
        "images": images_meta,
        "weather": weather_meta,
        "scene_index_file": "scene/scene_index.json",
        "caveats": list(LOCAL_SCENE_CAVEATS),
    }
    return scene_files, scene_meta


def _unavailability_reason(status: str) -> str | None:
    if status == FIRMS_STATUS_COMPLETE:
        return None
    if status == FIRMS_STATUS_POST_CUTOFF:
        return (
            f"EFFIS FINALDATE extends beyond the local NASA FIRMS archive cutoff ({CUTOFF_DATE.isoformat()}). "
            "FIRMS linkage is incomplete and left explicitly NULL; do not interpret absence of rows as zero detections."
        )
    if status == FIRMS_STATUS_DEGENERATE:
        return (
            "EFFIS polygon has degenerate planar area below 1 m² in EPSG:3035. "
            "Raw WGS84 geometry is preserved intact, while derived area, perimeter, and FIRMS linkage are explicitly NULL."
        )
    if status == FIRMS_STATUS_BOTH:
        return (
            f"EFFIS polygon has degenerate planar area below 1 m² in EPSG:3035 and FINALDATE extends beyond "
            f"the FIRMS archive cutoff ({CUTOFF_DATE.isoformat()}). Derived geometry metrics and FIRMS linkage are explicitly NULL."
        )
    return f"Incomplete FIRMS status: {status}"


def _build_case_readme(
    perimeter: dict[str, Any],
    daily_rows: list[dict[str, Any]],
    detections: list[dict[str, Any]],
    scene_meta: dict[str, Any] | None,
    files_list: list[str],
) -> str:
    eid = perimeter["effis_id"]
    complete = bool(perimeter["firms_complete"])
    status = str(perimeter["firms_status"])
    commune = perimeter["commune"]
    province = perimeter["province"]
    country = perimeter["country_raw"] if perimeter["country_raw"] is not None else "NULL"

    lines = [
        f"EFFIS CASE EXPORT — ID {eid}",
        f"Location (verbatim EFFIS): {commune}, {province}, {country}",
        f"EFFIS mapping product dates: {perimeter['firedate_raw']} -> {perimeter['finaldate_raw']} (LASTUPDATE: {perimeter['lastupdate_raw']})",
        f"Release: {RELEASE_TAG} | EFFIS snapshot: {SNAPSHOT_DATE} | FIRMS cutoff: {CUTOFF_DATE.isoformat()}",
        "========================================================================",
        "",
        "SUMMARY",
        f"- EFFIS source AREA_HA (integer): {perimeter['source_area_ha']} ha",
        f"- EPSG:3035 planar area: {perimeter['geometry_area_ha']} ha"
        if perimeter["geometry_area_ha"] is not None
        else "- EPSG:3035 planar area: NULL (degenerate < 1 m² geometry)",
        f"- WGS84 geodesic perimeter: {perimeter['perimeter_m']} m"
        if perimeter["perimeter_m"] is not None
        else "- WGS84 geodesic perimeter: NULL (degenerate < 1 m² geometry)",
        f"- Calendar window in daily.csv: {daily_rows[0]['utc_day']} to {daily_rows[-1]['utc_day']} ({len(daily_rows)} days: 7 prior + {perimeter['mapping_days']} mapping)",
        f"- FIRMS completeness status: {status} (firms_complete={str(complete).lower()})",
    ]
    if complete:
        lines.extend(
            [
                (
                    f"- FIRMS matched associations (total): {perimeter['firms_detections_total']} "
                    f"(prior 7d: {perimeter['firms_detections_prior']}, mapping interval: {perimeter['firms_detections_interval']})"
                ),
                f"- FIRMS by instrument: MODIS={perimeter['firms_modis_count']}, VIIRS={perimeter['firms_viirs_count']}, low_confidence={perimeter['firms_low_confidence_count']}, shared_with_other_effis={perimeter['firms_shared_matches']}",
            ]
        )
        if perimeter["firms_detections_total"] == 0:
            lines.append(
                "  NOTE: Zero (0) FIRMS detections were matched. No detections or ignition time have been inferred or fabricated."
            )
    else:
        lines.append(f"- FIRMS detections: NULL / UNAVAILABLE — {_unavailability_reason(status)}")

    if scene_meta:
        before = scene_meta["images"].get("before")
        after = scene_meta["images"].get("after")
        weather = scene_meta.get("weather")
        lines.extend(
            [
                "",
                "LOCAL SCENE & METEOROLOGY",
                f"- Local source: {scene_meta['local_source_dir']}",
            ]
        )
        if before:
            lines.append(f"- Before image: {before['file']} ({before['time_utc']}, {before['stac_item']})")
        if after:
            lines.append(f"- After image:  {after['file']} ({after['time_utc']}, {after['stac_item']})")
        if weather:
            lines.append(
                f"- ERA5 hourly weather: {weather['csv_file']} & {weather['json_file']} "
                f"({weather['hours']} hours from {weather['start_utc']} at grid {weather['grid_lat']}, {weather['grid_lon']})"
            )

    lines.extend(
        [
            "",
            "INCLUDED FILES",
            *[f"- {name}" for name in files_list],
            "",
            "SCIENTIFIC CAVEATS",
            *[f"- {c}" for c in SCIENTIFIC_CAVEATS],
        ]
    )
    if scene_meta:
        lines.extend([f"- {c}" for c in LOCAL_SCENE_CAVEATS])
    lines.extend(
        [
            "",
            "HOW TO USE IN QGIS / PYTHON",
            "- Drag perimeter.geojson (and detections.geojson if present) into QGIS (EPSG:4326).",
            "- If scene/before.png and scene/after.png are present, drag them directly into QGIS; matching .pgw, .prj and .png.aux.xml sidecars georeference them automatically in EPSG:4326.",
            "- Open daily.csv in any spreadsheet, R, or Python. Empty cells denote NULL; 0 denotes an observed zero on a complete record.",
            "- Verify file integrity after unzipping with: shasum -a 256 -c SHA256SUMS",
            "",
        ]
    )
    return "\n".join(lines)


def _read_effis_readme_if_available() -> str | None:
    if EFFIS_ZIP.is_file():
        try:
            with ZipFile(EFFIS_ZIP) as zf:
                return zf.read(EFFIS_README_MEMBER).decode("utf-8", errors="replace")
        except (KeyError, OSError):
            return None
    return None


def extract_case(
    effis_id: str | int,
    *,
    source: Path = OUT_DIR,
    output: Path | None = None,
    output_format: str = "zip",
    scenes_dir: Path | None = EFFIS_SCENES_DIR,
    include_scenes: bool = True,
) -> dict[str, Any]:
    """Extract one EFFIS perimeter, full daily CSV (incl. zero days), FIRMS observations, scene, metadata & caveats."""
    eid = _normalize_id(effis_id)
    if output_format not in ("zip", "dir"):
        raise ValueError(f"Unsupported output_format {output_format!r}; expected 'zip' or 'dir'")

    kind, primary_path, secondary_path = _resolve_source(source)
    if kind == "gpkg":
        perimeter, geom, detections, firms_sources, dataset_meta = _read_case_from_gpkg(
            primary_path, eid
        )
    else:
        assert secondary_path is not None
        perimeter, geom, detections, firms_sources, dataset_meta = _read_case_from_parquet(
            primary_path, secondary_path, eid
        )

    complete = bool(perimeter["firms_complete"])
    if complete:
        if len(detections) != perimeter["firms_detections_total"]:
            raise ValueError(
                f"Detection count mismatch for EFFIS {eid}: {len(detections)} != {perimeter['firms_detections_total']}"
            )
        prior_n = sum(1 for d in detections if d["window_phase"] == WINDOW_PHASE_PRIOR)
        interval_n = sum(1 for d in detections if d["window_phase"] == WINDOW_PHASE_INTERVAL)
        if prior_n != perimeter["firms_detections_prior"] or interval_n != perimeter["firms_detections_interval"]:
            raise ValueError(
                f"Window phase count mismatch for EFFIS {eid}: ({prior_n}, {interval_n}) != "
                f"({perimeter['firms_detections_prior']}, {perimeter['firms_detections_interval']})"
            )
    else:
        if detections:
            raise ValueError(f"Incomplete record {eid} must not contain FIRMS detections")
        for col in (
            "firms_detections_total",
            "firms_detections_prior",
            "firms_detections_interval",
            "firms_days_total",
            "firms_days_prior",
            "firms_days_interval",
        ):
            if perimeter[col] is not None:
                raise ValueError(f"Incomplete record {eid} has non-null {col}: {perimeter[col]!r}")

    daily_rows = build_daily_rows(perimeter, detections)
    scene_bundle = _load_local_scene(eid, scenes_dir if include_scenes else None)
    scene_files: dict[str, bytes] = {}
    scene_meta: dict[str, Any] | None = None
    if scene_bundle is not None:
        scene_files, scene_meta = scene_bundle

    # Filter firms_sources to years overlapping [prior_window_start, end_date]
    start_year = int(perimeter["prior_window_start"][:4])
    end_year = min(int(perimeter["end_date"][:4]), CUTOFF_DATE.year)
    relevant_sources = [
        s for s in firms_sources if start_year <= int(s["year"]) <= end_year
    ] if complete else []

    perimeter_geojson = {
        "type": "FeatureCollection",
        "name": f"effis_{eid}_perimeter",
        "features": [
            {
                "type": "Feature",
                "id": eid,
                "geometry": sh.geometry.mapping(geom),
                "properties": perimeter,
            }
        ],
    }

    payload: dict[str, bytes] = {
        "perimeter.geojson": json_dumps_pretty(perimeter_geojson),
        "daily.csv": _to_csv_bytes(daily_rows, DAILY_CSV_COLUMNS),
    }

    if complete:
        payload["detections.csv"] = _to_csv_bytes(detections, FIRMS_COLUMNS)
        detections_geojson = {
            "type": "FeatureCollection",
            "name": f"effis_{eid}_firms_associations",
            "features": [
                {
                    "type": "Feature",
                    "id": d["association_id"],
                    "geometry": {
                        "type": "Point",
                        "coordinates": [d["longitude"], d["latitude"]],
                    },
                    "properties": d,
                }
                for d in detections
            ],
        }
        payload["detections.geojson"] = json_dumps_pretty(detections_geojson)
        by_sat = build_by_satellite_rows(perimeter, detections)
        payload["by_satellite.csv"] = _to_csv_bytes(by_sat, BY_SATELLITE_CSV_COLUMNS)

    payload.update(scene_files)

    effis_readme = dataset_meta.get("effis_readme_txt") or _read_effis_readme_if_available()
    payload[LICENSES_NAME] = build_licenses_text(
        effis_readme=effis_readme, include_scene_sources=scene_meta is not None
    ).encode("utf-8")

    # Determine final file list (excluding SHA256SUMS itself for metadata listing, then adding SHA256SUMS)
    planned_files = sorted([*payload.keys(), "metadata.json", README_NAME, CHECKSUMS_NAME])

    cover_summary = {
        label: perimeter[out_col] for _, out_col, label in COVER_FIELDS
    }

    caveats = list(SCIENTIFIC_CAVEATS)
    if scene_meta is not None:
        caveats.extend(LOCAL_SCENE_CAVEATS)

    case_meta: dict[str, Any] = {
        "effis_id": eid,
        "effis_id_int": perimeter["effis_id_int"],
        "source_row_index": perimeter["source_row_index"],
        "release": dataset_meta.get("release_tag", RELEASE_TAG),
        "snapshot_date": dataset_meta.get("snapshot_date", SNAPSHOT_DATE),
        "effis_archive_sha256": dataset_meta.get("effis_archive_sha256", EFFIS_SHA256),
        "crs": "EPSG:4326",
        "perimeter": perimeter,
        "corine_land_cover_pct": cover_summary,
        "firms_linkage": {
            "cutoff_date": CUTOFF_DATE.isoformat(),
            "prior_window_days": PRIOR_WINDOW_DAYS,
            "window_start_utc": perimeter["prior_window_start"],
            "mapping_start_utc": perimeter["start_date"],
            "mapping_end_utc": perimeter["end_date"],
            "daily_calendar_rows": len(daily_rows),
            "spatial_predicate": "WGS84 point covered_by intact 2D perimeter geometry",
            "firms_complete": complete,
            "firms_status": perimeter["firms_status"],
            "unavailability_reason": _unavailability_reason(str(perimeter["firms_status"])),
            "detections_included": complete,
            "detections_total": perimeter["firms_detections_total"],
            "detections_prior_7d": perimeter["firms_detections_prior"],
            "detections_mapping_interval": perimeter["firms_detections_interval"],
            "modis_count": perimeter["firms_modis_count"],
            "viirs_count": perimeter["firms_viirs_count"],
            "low_confidence_count": perimeter["firms_low_confidence_count"],
            "shared_matches_count": perimeter["firms_shared_matches"],
            "first_utc": perimeter["firms_first_utc"],
            "last_utc": perimeter["firms_last_utc"],
            "satellites": perimeter["firms_satellites"],
            "peak_frp_mw": perimeter["firms_peak_frp_mw"],
            "source_archives": relevant_sources,
        },
        "local_scene": scene_meta,
        "caveats": caveats,
        "licenses": {
            k: v
            for k, v in LICENSES_METADATA.items()
            if scene_meta is not None or k not in ("sentinel2_scenes", "era5_weather")
        },
        "files": planned_files,
    }

    payload["metadata.json"] = json_dumps_pretty(case_meta)
    payload[README_NAME] = _build_case_readme(
        perimeter, daily_rows, detections, scene_meta, planned_files
    ).encode("utf-8")

    checksum_lines = [
        f"{sha256_bytes(payload[name])}  {name}\n" for name in sorted(payload.keys())
    ]
    payload[CHECKSUMS_NAME] = "".join(checksum_lines).encode("utf-8")

    if output is None:
        base_dir = source if source.is_dir() else source.parent
        output = base_dir / (f"effis-{eid}.zip" if output_format == "zip" else f"effis-{eid}")

    if output_format == "dir":
        output.mkdir(parents=True, exist_ok=True)
        for rel, data in sorted(payload.items()):
            dest = output / rel
            dest.parent.mkdir(parents=True, exist_ok=True)
            dest.write_bytes(data)
        return case_meta

    output.parent.mkdir(parents=True, exist_ok=True)
    tmp = output.with_suffix(output.suffix + ".part")
    with ZipFile(tmp, "w", allowZip64=True) as zf:
        for rel in sorted(payload.keys()):
            info = ZipInfo(rel, ZIP_TIMESTAMP)
            info.external_attr = 0o100644 << 16
            comp = ZIP_STORED if rel.lower().endswith((".png", ".jpg", ".jpeg")) else ZIP_DEFLATED
            zf.writestr(info, payload[rel], compress_type=comp)
    with ZipFile(tmp) as zf:
        if zf.testzip() is not None:
            tmp.unlink(missing_ok=True)
            raise ValueError(f"Corrupt ZIP written for EFFIS {eid}")
    tmp.replace(output)
    return case_meta
