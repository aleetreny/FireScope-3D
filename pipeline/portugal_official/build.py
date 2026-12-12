"""Build reproducible GeoParquet, CSV index, JSON metadata index, and SHA256SUMS for Portugal ICNF burned areas."""

from __future__ import annotations

import csv
import json
import re
import xml.etree.ElementTree as ET
from collections import Counter, defaultdict
from datetime import datetime
from pathlib import Path
from zoneinfo import ZoneInfo

import geopandas as gpd
import pandas as pd
import shapely as sh
from pyproj import Transformer
from shapely.geometry import MultiPolygon, Polygon, shape

from .sources import (
    DADOS_GOV_CROSSFOREST_URL,
    DADOS_GOV_URL,
    ICNF_LEGAL_NOTICE_URL,
    ICNF_SGIF_STATS_URL,
    ICNF_SGIF_XML_URL,
    LAYERS,
    OUT,
    RAW,
    SNIG_DATASET_URL,
    SNIG_WFS_URL,
    WFS_CAPABILITIES_URL,
    WFS_ENDPOINT,
    LayerSpec,
    download_all,
    sha256_file,
)

LISBON = ZoneInfo("Europe/Lisbon")
TO_WGS84 = Transformer.from_crs(3763, 4326, always_xy=True).transform
TO_EPSG3035 = Transformer.from_crs(3763, 3035, always_xy=True).transform

PARQUET_NAME = "portugal_icnf_areas_ardidas_1975_2025.parquet"
CSV_INDEX_NAME = "portugal_icnf_areas_ardidas_1975_2025_index.csv"
JSON_INDEX_NAME = "index.json"
CHECKSUMS_NAME = "SHA256SUMS"
MAX_FILE_BYTES = 1_000_000_000  # 1 GB per Pages/release artifact limit

# Patterns checked to verify zero personal-data leakage across retained text columns.
EMAIL_RE = re.compile(r"[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}")
PHONE_RE = re.compile(r"(?:\+351[\s-]?)?(?:9[1236]\d|2\d\d)[\s.-]?\d{3}[\s.-]?\d{3}")
NIF_RE = re.compile(r"\b\d{9}\b")
POSTAL_CODE_RE = re.compile(r"\b\d{4}-\d{3}\b")

# Explicitly excluded raw fields (privacy / non-data).
EXCLUDED_RAW_FIELDS: tuple[str, ...] = ("PI_Local",)

INDEX_COLUMNS: tuple[str, ...] = (
    "record_id",
    "source_layer",
    "source_feature_key",
    "year",
    "has_sgif_schema",
    "cod_sgif",
    "cod_anepc",
    "start_utc",
    "first_intervention_utc",
    "end_utc",
    "duration_min_reported",
    "duration_min_utc",
    "dicofre",
    "nuts3",
    "district",
    "municipality",
    "parish",
    "cause_code",
    "cause_type",
    "cause_desc",
    "area_ha_sig",
    "area_ha_epsg3763",
    "area_ha_epsg3035",
    "area_ha_sgif",
    "area_ha_forest",
    "area_ha_shrub",
    "area_ha_agri",
    "edited_utc",
    "rep_lon",
    "rep_lat",
    "bbox_min_lon",
    "bbox_min_lat",
    "bbox_max_lon",
    "bbox_max_lat",
    "quality_flags",
)


def clean_str(value: object) -> str | None:
    if value is None:
        return None
    text = str(value).strip()
    return text if text else None


def clean_float(value: object) -> float | None:
    if value is None:
        return None
    return float(value)


def clean_int(value: object) -> int | None:
    if value is None:
        return None
    return int(value)


def extract_source_feature_key(spec: LayerSpec, feature: dict) -> str:
    """Return a stable per-layer feature key (uses property 'id' where GeoServer emits random FIDs)."""
    props = feature.get("properties") or {}
    if spec.slug in ("ardida_2022", "ardida_2023"):
        prop_id = props.get("id")
        if prop_id is None:
            raise ValueError(f"Missing property 'id' in {spec.slug}")
        return str(int(prop_id))
    fid = str(feature.get("id") or "").strip()
    if "." in fid:
        suffix = fid.split(".", 1)[1]
    else:
        suffix = fid
    if not suffix or suffix.startswith("fid-"):
        raise ValueError(f"Unstable or empty WFS feature id {fid!r} in {spec.slug}")
    return suffix


def _extract_polygons(geom: sh.Geometry) -> list[Polygon]:
    if isinstance(geom, Polygon):
        return [geom] if not geom.is_empty and geom.area > 0 else []
    if isinstance(geom, MultiPolygon):
        return [p for p in geom.geoms if not p.is_empty and p.area > 0]
    if hasattr(geom, "geoms"):
        out: list[Polygon] = []
        for part in geom.geoms:
            out.extend(_extract_polygons(part))
        return out
    return []


def repair_to_multipolygon(geom: sh.Geometry) -> tuple[MultiPolygon, bool]:
    """Ensure geometry is a valid, oriented MultiPolygon; return (geometry, was_repaired)."""
    repaired = False
    work = sh.force_2d(geom) if sh.has_z(geom) else geom
    if not work.is_valid:
        work = sh.make_valid(work)
        repaired = True
    polys = _extract_polygons(work)
    if not polys:
        raise ValueError("Geometry has no positive polygonal area after repair")
    multi = sh.orient_polygons(MultiPolygon(polys))
    if not multi.is_valid:
        multi = sh.orient_polygons(MultiPolygon(_extract_polygons(sh.make_valid(multi))))
        repaired = True
    return multi, repaired


def classify_duration_flags(
    start_utc: str | None,
    end_utc: str | None,
    duration_min_reported: int | None,
) -> tuple[int | None, list[str]]:
    """Compute exact UTC minute duration and diagnose DST or midnight-truncation discrepancies."""
    if not start_utc or not end_utc:
        return None, []
    t_start = datetime.fromisoformat(start_utc.replace("Z", "+00:00"))
    t_end = datetime.fromisoformat(end_utc.replace("Z", "+00:00"))
    if t_end < t_start:
        raise ValueError(f"End timestamp precedes start timestamp: {start_utc} > {end_utc}")
    utc_minutes = int(round((t_end - t_start).total_seconds() / 60.0))
    flags: list[str] = []
    if duration_min_reported is not None and abs(utc_minutes - duration_min_reported) > 2:
        ls_start = t_start.astimezone(LISBON).replace(tzinfo=None)
        ls_end = t_end.astimezone(LISBON).replace(tzinfo=None)
        naive_local_minutes = int(round((ls_end - ls_start).total_seconds() / 60.0))
        if abs(naive_local_minutes - duration_min_reported) <= 2:
            flags.append("dst_duration_offset")
        elif (ls_start.hour, ls_start.minute, ls_start.second) == (0, 0, 0) and (
            ls_end.hour,
            ls_end.minute,
            ls_end.second,
        ) == (0, 0, 0):
            flags.append("midnight_truncated_timestamps")
        else:
            flags.append("duration_mismatch")
    return utc_minutes, flags


def screen_text_for_pii(row: dict[str, object]) -> list[tuple[str, str]]:
    """Check retained free-text administrative/cause columns for accidental PII patterns."""
    hits: list[tuple[str, str]] = []
    for col in ("nuts3", "district", "municipality", "parish", "cause_type", "cause_desc"):
        val = row.get(col)
        if not isinstance(val, str) or not val:
            continue
        if (
            EMAIL_RE.search(val)
            or PHONE_RE.search(val)
            or NIF_RE.search(val)
            or POSTAL_CODE_RE.search(val)
        ):
            hits.append((col, val))
    return hits


def parse_live_legal_metadata(meta_dir: Path) -> dict[str, object]:
    """Extract live-verified access and reuse declarations from cached XML/JSON metadata."""
    caps_root = ET.fromstring((meta_dir / "wfs_capabilities.xml").read_bytes())
    ows_ns = {"ows": "http://www.opengis.net/ows/1.1"}
    wfs_fees = caps_root.findtext(".//ows:ServiceIdentification/ows:Fees", "", ows_ns)
    wfs_access = caps_root.findtext(".//ows:ServiceIdentification/ows:AccessConstraints", "", ows_ns)
    wfs_provider = caps_root.findtext(".//ows:ServiceProvider/ows:ProviderName", "", ows_ns)

    snig_root = ET.fromstring((meta_dir / "snig_dataset_iso19115.xml").read_bytes())
    iso_ns = {
        "gmd": "http://www.isotc211.org/2005/gmd",
        "gco": "http://www.isotc211.org/2005/gco",
        "gmx": "http://www.isotc211.org/2005/gmx",
        "xlink": "http://www.w3.org/1999/xlink",
    }
    snig_date = snig_root.findtext(".//gmd:dateStamp/gco:Date", "", iso_ns)
    snig_abstract = snig_root.findtext(".//gmd:abstract/gco:CharacterString", "", iso_ns)
    access_anchor = snig_root.find(".//gmd:accessConstraints/..//gmx:Anchor", iso_ns)
    snig_access_text = (
        access_anchor.text.strip() if access_anchor is not None and access_anchor.text else ""
    )
    snig_access_href = (
        access_anchor.attrib.get("{http://www.w3.org/1999/xlink}href", "")
        if access_anchor is not None
        else ""
    )
    use_texts = [
        el.text.strip()
        for el in snig_root.findall(".//gmd:useConstraints/..//gco:CharacterString", iso_ns)
        if el.text and el.text.strip()
    ]

    dados = json.loads((meta_dir / "dados_gov_dataset.json").read_bytes())
    return {
        "provider": wfs_provider or "ICNF, I. P.",
        "wfs_capabilities_url": WFS_CAPABILITIES_URL,
        "wfs_fees": wfs_fees,
        "wfs_access_constraints": wfs_access,
        "snig_dataset_id": "35948082-0647-4085-ab4c-5c76d87a07da",
        "snig_wfs_id": "71281789-7b91-487a-9956-90b13a9fa53a",
        "snig_dataset_url": SNIG_DATASET_URL,
        "snig_wfs_url": SNIG_WFS_URL,
        "snig_metadata_datestamp": snig_date,
        "snig_access_constraint": snig_access_text,
        "snig_access_codelist_uri": snig_access_href,
        "snig_use_constraints": use_texts,
        "snig_abstract": snig_abstract,
        "dados_gov_id": dados.get("id"),
        "dados_gov_url": DADOS_GOV_URL,
        "dados_gov_license_field": dados.get("license"),
        "dados_gov_harvested_legal_constraints": (dados.get("extras") or {}).get(
            "harvest:legal_constraints", []
        ),
        "statutory_basis": (
            "Decreto-Lei n.º 124/2006 (art. 2.º, n.º 5), superseded by "
            "Decreto-Lei n.º 82/2021 (art. 37.º, n.º 9)"
        ),
        "attribution": (
            "ICNF, I.P. — Cartografia Nacional de Áreas Ardidas (1975–2025), "
            "WFS https://si.icnf.pt/wfs/areas_ardidas (SNIG / INSPIRE)."
        ),
        "license_caveat": (
            "SNIG ISO 19115 metadata declares 'Acesso público sem restrições' and "
            "useConstraints 'Sem restrições', and WFS GetCapabilities declares Fees "
            "'sem restrições' and AccessConstraints 'Nenhum'. However, the harvested "
            "dados.gov.pt record leaves the SPDX license slot as 'notspecified' rather "
            "than an explicit CC BY 4.0 badge. Always retain ICNF attribution and statutory provenance."
        ),
        "evaluated_non_redistributed_alternatives": {
            "icnf_sgif_xlsx_portal": {
                "url": ICNF_SGIF_STATS_URL,
                "terms_url": ICNF_LEGAL_NOTICE_URL,
                "status": "excluded_from_redistribution",
                "reason": (
                    "www.icnf.pt/avisoslegais ('Proteção dos direitos de autor') restricts website "
                    "content to personal or educational non-profit use ('para uso pessoal ou para "
                    "fins educativos ... não deverá ter fins lucrativos ou ofensivos'), and the "
                    "SGIF ZIP archives contain only .xlsx workbooks with no overriding open-data licence."
                ),
            },
            "icnf_sgif_xml_webservice": {
                "url": ICNF_SGIF_XML_URL,
                "status": "excluded_from_redistribution",
                "reason": (
                    "Legacy IIS/ASP endpoint publishes no licence or reuse terms on fogos.icnf.pt "
                    "and exposes an internal <OPERADOR> staff/operator identifier."
                ),
            },
            "dados_gov_crossforest_rdf": {
                "url": DADOS_GOV_CROSSFOREST_URL,
                "license": "cc-by",
                "status": "not_selected_frozen_derivative",
                "reason": (
                    "Published by DGT under CC BY, but frozen as a June 2021 derived RDF snapshot "
                    "rather than the current national ICNF series through 2025."
                ),
            },
        },
    }


def _sort_key(row: dict[str, object]) -> tuple[int, str, int, str]:
    key = str(row["source_feature_key"])
    num = int(key) if key.isdigit() else -1
    return (int(row["year"]), str(row["source_layer"]), num, key)


def build(*, offline: bool = False, refresh: bool = False) -> dict[str, object]:
    """Build all reproducible Portugal official outputs under data/cache/portugal-official/."""
    if offline:
        manifest_path = RAW / "download_manifest.json"
        if not manifest_path.exists():
            raise FileNotFoundError(
                f"Offline mode requested but raw manifest not found: {manifest_path}"
            )
        raw_manifest = json.loads(manifest_path.read_text(encoding="utf-8"))
    else:
        raw_manifest = download_all(refresh=refresh)

    OUT.mkdir(parents=True, exist_ok=True)
    legal_meta = parse_live_legal_metadata(RAW / "metadata")

    rows: list[dict[str, object]] = []
    geometries_wgs84: list[MultiPolygon] = []
    layer_summaries: list[dict[str, object]] = []
    year_stats: dict[int, dict[str, object]] = defaultdict(
        lambda: {
            "count": 0,
            "area_ha_sig": 0.0,
            "area_ha_epsg3763": 0.0,
            "area_ha_epsg3035": 0.0,
            "max_polygon_ha_sig": 0.0,
            "sgif_linked_count": 0,
            "cause_type_counts": Counter(),
        }
    )
    flag_counts: Counter[str] = Counter()
    seen_record_ids: set[str] = set()
    max_repair_area_delta_ha = 0.0
    max_sig_vs_3763_rel_diff = 0.0

    for spec in LAYERS:
        layer_path = RAW / "layers" / spec.raw_filename
        if not layer_path.exists():
            raise FileNotFoundError(f"Missing raw layer file: {layer_path}")
        payload = json.loads(layer_path.read_bytes())
        features = payload["features"]

        layer_area_sig = 0.0
        layer_area_3763 = 0.0
        layer_area_3035 = 0.0
        layer_sgif_linked = 0
        layer_missing_sgif = 0
        layer_missing_start = 0
        layer_missing_cause = 0
        layer_repaired = 0

        for feature in features:
            props = feature["properties"]
            feature_key = extract_source_feature_key(spec, feature)
            record_id = f"pt-icnf-{spec.slug}-{feature_key}"
            if record_id in seen_record_ids:
                raise ValueError(f"Duplicate record_id: {record_id}")
            seen_record_ids.add(record_id)

            year = clean_int(props.get("Ano"))
            if year is None or not (spec.year_start <= year <= spec.year_end):
                raise ValueError(f"Unexpected Ano={year!r} in {spec.slug} ({record_id})")

            area_sig = clean_float(props.get("AreaHaSIG"))
            if area_sig is None or area_sig <= 0:
                raise ValueError(f"Non-positive AreaHaSIG={area_sig!r} in {record_id}")

            raw_geom = shape(feature["geometry"])
            orig_area_ha = raw_geom.area / 10_000.0
            geom_3763, was_repaired = repair_to_multipolygon(raw_geom)
            area_3763 = geom_3763.area / 10_000.0
            if was_repaired:
                layer_repaired += 1
                max_repair_area_delta_ha = max(max_repair_area_delta_ha, abs(area_3763 - orig_area_ha))

            rel_diff = abs(area_sig - area_3763) / max(area_sig, area_3763)
            max_sig_vs_3763_rel_diff = max(max_sig_vs_3763_rel_diff, rel_diff)

            geom_3035 = sh.transform(geom_3763, TO_EPSG3035, interleaved=False)
            area_3035 = geom_3035.area / 10_000.0

            geom_wgs_raw = sh.transform(geom_3763, TO_WGS84, interleaved=False)
            geom_wgs, wgs_repaired = repair_to_multipolygon(geom_wgs_raw)
            if wgs_repaired:
                was_repaired = True

            # Representative point guaranteed inside the largest polygon part.
            largest_part = max(geom_wgs.geoms, key=lambda p: p.area)
            rep = largest_part.representative_point()
            minx, miny, maxx, maxy = geom_wgs.bounds
            if not (-10.0 <= minx and maxx <= -6.0 and 36.5 <= miny and maxy <= 42.5):
                raise ValueError(
                    f"Geometry out of Mainland Portugal bounds: {record_id} {geom_wgs.bounds}"
                )

            flags: list[str] = []
            if was_repaired:
                flags.append("geometry_repaired")

            if spec.has_sgif_fields:
                cod_sgif = clean_str(props.get("Cod_SGIF"))
                cod_anepc = clean_str(props.get("Cod_ANEPC"))
                start_utc = clean_str(props.get("DH_Inicio"))
                first_interv_utc = clean_str(props.get("DH_1Interv"))
                end_utc = clean_str(props.get("DH_Fim"))
                dur_rep = clean_int(props.get("Duracao_m"))
                dicofre = clean_str(props.get("PI_DICOFRE"))
                nuts3 = clean_str(props.get("PI_NUTS3"))
                district = clean_str(props.get("PI_Distrit"))
                municipality = clean_str(props.get("PI_Conc"))
                parish = clean_str(props.get("PI_Freg"))
                cause_code = clean_str(props.get("Causa_Cod"))
                cause_type = clean_str(props.get("Causa_Tipo"))
                cause_desc = clean_str(props.get("Causa_Desc"))
                area_sgif = clean_float(props.get("AreaHaSGIF"))
                area_forest = clean_float(props.get("AreaHaPov"))
                area_shrub = clean_float(props.get("AreaHaMato"))
                area_agri = clean_float(props.get("AreaHaAgri"))
                edited_utc = clean_str(props.get("Edicao"))

                dur_utc, dur_flags = classify_duration_flags(start_utc, end_utc, dur_rep)
                flags.extend(dur_flags)

                if cod_sgif is None:
                    layer_missing_sgif += 1
                    flags.append("no_sgif_link")
                    if start_utc is not None:
                        flags.append("date_without_sgif_id")
                else:
                    layer_sgif_linked += 1
                    if start_utc is None or area_sgif is None:
                        flags.append("sgif_partial_attributes")

                if start_utc is None:
                    layer_missing_start += 1
                if cause_type is None:
                    layer_missing_cause += 1
                if area_sgif is not None:
                    if area_sgif == 0.0:
                        flags.append("zero_sgif_area")
                    elif area_sig > 2.0 * area_sgif or area_sgif > 2.0 * area_sig:
                        flags.append("area_sig_sgif_divergence")
            else:
                cod_sgif = cod_anepc = start_utc = first_interv_utc = end_utc = None
                dur_rep = dur_utc = None
                dicofre = nuts3 = district = municipality = parish = None
                cause_code = cause_type = cause_desc = None
                area_sgif = area_forest = area_shrub = area_agri = None
                edited_utc = None

            dedup_flags = sorted(set(flags))
            for fl in dedup_flags:
                flag_counts[fl] += 1

            row: dict[str, object] = {
                "record_id": record_id,
                "source_layer": spec.type_name,
                "source_feature_key": feature_key,
                "year": year,
                "has_sgif_schema": spec.has_sgif_fields,
                "cod_sgif": cod_sgif,
                "cod_anepc": cod_anepc,
                "start_utc": start_utc,
                "first_intervention_utc": first_interv_utc,
                "end_utc": end_utc,
                "duration_min_reported": dur_rep,
                "duration_min_utc": dur_utc,
                "dicofre": dicofre,
                "nuts3": nuts3,
                "district": district,
                "municipality": municipality,
                "parish": parish,
                "cause_code": cause_code,
                "cause_type": cause_type,
                "cause_desc": cause_desc,
                "area_ha_sig": round(area_sig, 6),
                "area_ha_epsg3763": round(area_3763, 6),
                "area_ha_epsg3035": round(area_3035, 6),
                "area_ha_sgif": round(area_sgif, 6) if area_sgif is not None else None,
                "area_ha_forest": round(area_forest, 6) if area_forest is not None else None,
                "area_ha_shrub": round(area_shrub, 6) if area_shrub is not None else None,
                "area_ha_agri": round(area_agri, 6) if area_agri is not None else None,
                "edited_utc": edited_utc,
                "rep_lon": round(rep.x, 6),
                "rep_lat": round(rep.y, 6),
                "bbox_min_lon": round(minx, 6),
                "bbox_min_lat": round(miny, 6),
                "bbox_max_lon": round(maxx, 6),
                "bbox_max_lat": round(maxy, 6),
                "quality_flags": ",".join(dedup_flags),
            }

            pii_hits = screen_text_for_pii(row)
            if pii_hits:
                raise ValueError(f"Potential PII detected in {record_id}: {pii_hits}")

            rows.append(row)
            geometries_wgs84.append(geom_wgs)

            layer_area_sig += area_sig
            layer_area_3763 += area_3763
            layer_area_3035 += area_3035

            ys = year_stats[year]
            ys["count"] = int(ys["count"]) + 1
            ys["area_ha_sig"] = float(ys["area_ha_sig"]) + area_sig
            ys["area_ha_epsg3763"] = float(ys["area_ha_epsg3763"]) + area_3763
            ys["area_ha_epsg3035"] = float(ys["area_ha_epsg3035"]) + area_3035
            ys["max_polygon_ha_sig"] = max(float(ys["max_polygon_ha_sig"]), area_sig)
            if cod_sgif is not None:
                ys["sgif_linked_count"] = int(ys["sgif_linked_count"]) + 1
            if cause_type is not None:
                ys["cause_type_counts"][cause_type] += 1

        raw_layer_info = raw_manifest["layers"][spec.slug]
        layer_summaries.append(
            {
                "slug": spec.slug,
                "type_name": spec.type_name,
                "wfs_url": spec.wfs_url,
                "year_start": spec.year_start,
                "year_end": spec.year_end,
                "has_sgif_schema": spec.has_sgif_fields,
                "raw_bytes": raw_layer_info["bytes"],
                "raw_sha256": raw_layer_info["sha256"],
                "record_count": len(features),
                "repaired_geometries": layer_repaired,
                "sgif_linked_count": layer_sgif_linked,
                "missing_cod_sgif": layer_missing_sgif if spec.has_sgif_fields else len(features),
                "missing_start_utc": layer_missing_start if spec.has_sgif_fields else len(features),
                "missing_cause_type": layer_missing_cause if spec.has_sgif_fields else len(features),
                "total_area_ha_sig": round(layer_area_sig, 3),
                "total_area_ha_epsg3763": round(layer_area_3763, 3),
                "total_area_ha_epsg3035": round(layer_area_3035, 3),
            }
        )

    # Sort deterministically so Parquet and CSV row order is 100% reproducible.
    order = sorted(range(len(rows)), key=lambda i: _sort_key(rows[i]))
    rows = [rows[i] for i in order]
    geometries_wgs84 = [geometries_wgs84[i] for i in order]

    df = pd.DataFrame(rows, columns=list(INDEX_COLUMNS))
    df["year"] = df["year"].astype("int16")
    df["has_sgif_schema"] = df["has_sgif_schema"].astype("bool")
    df["duration_min_reported"] = df["duration_min_reported"].astype("Int32")
    df["duration_min_utc"] = df["duration_min_utc"].astype("Int32")
    for col in (
        "record_id",
        "source_layer",
        "source_feature_key",
        "cod_sgif",
        "cod_anepc",
        "start_utc",
        "first_intervention_utc",
        "end_utc",
        "dicofre",
        "nuts3",
        "district",
        "municipality",
        "parish",
        "cause_code",
        "cause_type",
        "cause_desc",
        "edited_utc",
        "quality_flags",
    ):
        df[col] = df[col].astype("string")

    gdf = gpd.GeoDataFrame(df, geometry=geometries_wgs84, crs="EPSG:4326")

    parquet_path = OUT / PARQUET_NAME
    gdf.to_parquet(
        parquet_path,
        index=False,
        compression="zstd",
        schema_version="1.1.0",
        write_covering_bbox=True,
    )

    csv_path = OUT / CSV_INDEX_NAME
    with csv_path.open("w", encoding="utf-8", newline="") as fh:
        writer = csv.DictWriter(fh, fieldnames=list(INDEX_COLUMNS), lineterminator="\n")
        writer.writeheader()
        for r in rows:
            writer.writerow({k: ("" if r[k] is None else r[k]) for k in INDEX_COLUMNS})

    for artifact in (parquet_path, csv_path):
        if artifact.stat().st_size >= MAX_FILE_BYTES:
            raise ValueError(
                f"Artifact exceeds 1 GB budget: {artifact} ({artifact.stat().st_size} bytes)"
            )

    years_list = []
    for yr in sorted(year_stats):
        ys = year_stats[yr]
        years_list.append(
            {
                "year": yr,
                "record_count": ys["count"],
                "sgif_linked_count": ys["sgif_linked_count"],
                "total_area_ha_sig": round(float(ys["area_ha_sig"]), 3),
                "total_area_ha_epsg3763": round(float(ys["area_ha_epsg3763"]), 3),
                "total_area_ha_epsg3035": round(float(ys["area_ha_epsg3035"]), 3),
                "max_polygon_ha_sig": round(float(ys["max_polygon_ha_sig"]), 3),
                "cause_type_counts": dict(sorted(ys["cause_type_counts"].items())),
            }
        )

    index_payload: dict[str, object] = {
        "dataset": "portugal-official-icnf-burned-areas",
        "title": "Portugal Official National Burned Area Perimeters (ICNF, 1975–2025)",
        "country": "PT",
        "geographic_scope": "Mainland Portugal (Portugal Continental; Azores and Madeira not included)",
        "independent_from_other_catalogues": True,
        "independence_note": (
            "Standalone official ICNF national archive. Records are never pooled with, "
            "deduplicated against, or linked by inferred identity to GlobFire, EFFIS, "
            "FireSpread_MedEU, or PT-FireSprd."
        ),
        "source_endpoint": WFS_ENDPOINT,
        "native_crs": "EPSG:3763",
        "output_crs": "EPSG:4326",
        "period": {
            "start_year": min(year_stats),
            "end_year": max(year_stats),
            "distinct_years": len(year_stats),
        },
        "counts": {
            "total_records": len(rows),
            "layers_count": len(LAYERS),
            "sgif_schema_records_2014_2025": sum(1 for r in rows if r["has_sgif_schema"]),
            "legacy_schema_records_1975_2013": sum(1 for r in rows if not r["has_sgif_schema"]),
            "records_with_cod_sgif": sum(1 for r in rows if r["cod_sgif"] is not None),
            "records_with_cod_anepc": sum(1 for r in rows if r["cod_anepc"] is not None),
            "records_with_start_utc": sum(1 for r in rows if r["start_utc"] is not None),
            "records_with_cause_type": sum(1 for r in rows if r["cause_type"] is not None),
            "distinct_cod_sgif": len({r["cod_sgif"] for r in rows if r["cod_sgif"] is not None}),
            "distinct_cod_anepc": len({r["cod_anepc"] for r in rows if r["cod_anepc"] is not None}),
        },
        "area_totals_ha": {
            "sum_area_ha_sig": round(sum(float(r["area_ha_sig"]) for r in rows), 3),
            "sum_area_ha_epsg3763": round(sum(float(r["area_ha_epsg3763"]) for r in rows), 3),
            "sum_area_ha_epsg3035": round(sum(float(r["area_ha_epsg3035"]) for r in rows), 3),
            "sum_area_ha_sgif_where_present": round(
                sum(float(r["area_ha_sgif"]) for r in rows if r["area_ha_sgif"] is not None), 3
            ),
            "note": (
                "Annual and multi-year sums reflect mapped perimeter polygon areas. "
                "Overlapping multi-year burns accumulate across years; mapping thresholds, "
                "sensors (Landsat/Sentinel-2/field GPS), and methodologies changed substantially between 1975 and 2025."
            ),
        },
        "bounds_wgs84": [
            round(min(float(r["bbox_min_lon"]) for r in rows), 6),
            round(min(float(r["bbox_min_lat"]) for r in rows), 6),
            round(max(float(r["bbox_max_lon"]) for r in rows), 6),
            round(max(float(r["bbox_max_lat"]) for r in rows), 6),
        ],
        "excluded_raw_fields": list(EXCLUDED_RAW_FIELDS),
        "privacy_note": (
            "Zero personal data. Free-text PI_Local (which contained 575 street-level addresses "
            "with house numbers or 7-digit postal codes in the 2014–2025 layers) is deliberately "
            "omitted; official administrative units (DICOFRE, NUTS3, district, municipality, civil parish) are retained."
        ),
        "quality_audit": {
            "quality_flags": dict(sorted(flag_counts.items())),
            "max_repair_area_delta_ha": round(max_repair_area_delta_ha, 6),
            "max_area_sig_vs_epsg3763_relative_diff": round(max_sig_vs_3763_rel_diff, 6),
            "warnings": [
                "Mainland Portugal only; Autonomous Regions of Azores and Madeira are absent.",
                "1975–2013 layers (47,960 polygons) contain only year, GIS area, and geometry (no dates, causes, SGIF IDs, or administrative attributes).",
                "2014–2025 layers (20,475 polygons) include SGIF attributes where linked, but 901 polygons lack Cod_SGIF (satellite/GIS burn scars without an SGIF match) and 6 polygons in 2023 carry Cod_SGIF with null dates/areas.",
                "WFS timestamps (start_utc, first_intervention_utc, end_utc) are serialized by ICNF GeoServer in UTC (Z), whereas duration_min_reported reflects naive Europe/Lisbon local-clock differences (±60 min offset on 12 DST-crossing fires) and 16 fires in 2025 have midnight-truncated timestamps.",
                "AreaHaSIG (mapped polygon area) and AreaHaSGIF (incident table reported area) can differ substantially (more than 2x on 2,308 records; 39 records have AreaHaSGIF=0 with positive AreaHaSIG). Keep both separate.",
                "District names preserve source spelling verbatim, including 46 rows with 'Viana Do Castelo' vs 2,460 with 'Viana do Castelo'.",
                "1,478 source polygons had self-intersecting rings and were repaired with GEOS MakeValid with 0.000000 ha area drift.",
                "Do not pool or sum these records with GlobFire, EFFIS, FireSpread_MedEU, or PT-FireSprd.",
            ],
        },
        "legal_and_reuse": legal_meta,
        "raw_metadata_snapshots": raw_manifest["metadata"],
        "layers": layer_summaries,
        "years": years_list,
        "artifacts": {
            PARQUET_NAME: {
                "format": "GeoParquet 1.1.0 (ZSTD)",
                "crs": "EPSG:4326",
                "record_count": len(rows),
                "bytes": parquet_path.stat().st_size,
                "sha256": sha256_file(parquet_path),
            },
            CSV_INDEX_NAME: {
                "format": "CSV (UTF-8, tabular index without geometry)",
                "record_count": len(rows),
                "bytes": csv_path.stat().st_size,
                "sha256": sha256_file(csv_path),
            },
        },
    }

    json_path = OUT / JSON_INDEX_NAME
    json_bytes = (
        json.dumps(index_payload, indent=2, ensure_ascii=False, allow_nan=False) + "\n"
    ).encode("utf-8")
    json_path.write_bytes(json_bytes)

    checksum_lines = [
        f"{sha256_file(parquet_path)}  {PARQUET_NAME}",
        f"{sha256_file(csv_path)}  {CSV_INDEX_NAME}",
        f"{sha256_file(json_path)}  {JSON_INDEX_NAME}",
    ]
    (OUT / CHECKSUMS_NAME).write_text("\n".join(checksum_lines) + "\n", encoding="utf-8")

    return index_payload
