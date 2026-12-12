"""Independent offline step-by-step auditor for the 258 European reconstructions (1,348 dated maps)."""

from __future__ import annotations

import math
from collections import Counter
from datetime import date, datetime
from pathlib import Path
from typing import Any

import numpy as np
import shapely as sh
from pyproj import Geod, Transformer
from rasterio.features import rasterize
from rasterio.transform import from_bounds

from .io_utils import (
    load_image_array,
    load_json,
    parse_utc,
    resolve_asset,
    verify_image_metadata,
)
from .taxonomy import (
    NON_ADJUDICATION_STATEMENT,
    SCHEMA_VERSION,
    DomainTracker,
    classification_counts,
    record_status,
)

MEDEU_SOURCE = "FireSpread_MedEU v2"
PT_SOURCE = "PT-FireSprd v2"
VALID_WORLDCOVER_CODES = {0, 10, 20, 30, 40, 50, 60, 70, 80, 90, 95, 100}
KNOWN_PT_SOURCE_CODES = {"sat", "rep", "airb", "fserv", "fops", "ek", "na"}

GEOD = Geod(ellps="WGS84")
TO_NATIVE = {
    MEDEU_SOURCE: Transformer.from_crs(4326, 3035, always_xy=True),
    PT_SOURCE: Transformer.from_crs(4326, 32629, always_xy=True),
}
FROM_NATIVE = {
    MEDEU_SOURCE: Transformer.from_crs(3035, 4326, always_xy=True),
    PT_SOURCE: Transformer.from_crs(32629, 4326, always_xy=True),
}


def _signed_ring_area(ring: list[list[float]]) -> float:
    """Shoelace signed area in lon/lat; positive = CCW, negative = CW."""
    arr = np.asarray(ring, dtype=float)
    x, y = arr[:, 0], arr[:, 1]
    return 0.5 * float(np.dot(x[:-1], y[1:]) - np.dot(x[1:], y[:-1]))


def _iter_polygons(geom: sh.Geometry) -> list[sh.Polygon]:
    if geom.is_empty:
        return []
    if geom.geom_type == "Polygon":
        return [geom]
    if geom.geom_type in ("MultiPolygon", "GeometryCollection"):
        out: list[sh.Polygon] = []
        for child in geom.geoms:
            out.extend(_iter_polygons(child))
        return out
    return []


def _check_layer_geometry(
    rings: Any,
    *,
    layer_label: str,
    step_index: int | None,
    timestamp: str | None,
    bbox: list[float] | None,
    tracker: DomainTracker,
) -> tuple[sh.Geometry | None, dict[str, Any]]:
    """Independently validate rings, winding, validity, bounds, and return polygonal geometry."""
    meta: dict[str, Any] = {
        "ringCount": 0,
        "polygonCount": 0,
        "holeCount": 0,
        "bounds": None,
    }
    has_rings = isinstance(rings, list) and len(rings) > 0
    if not tracker.check(
        "geometry",
        has_rings,
        code="empty_rings",
        summary=f"{layer_label} contains no rings.",
        step_index=step_index,
        timestamp=timestamp,
    ):
        return None, meta

    meta["ringCount"] = len(rings)
    rings_well_formed = True
    non_simple_count = 0
    dup_vertex_count = 0
    ring_signs: list[float] = []

    for r in rings:
        if not isinstance(r, list) or len(r) < 4 or r[0] != r[-1]:
            rings_well_formed = False
            continue
        arr = np.asarray(r, dtype=float)
        if arr.ndim != 2 or arr.shape[1] != 2 or not np.isfinite(arr).all():
            rings_well_formed = False
            continue
        if np.any(np.all(arr[:-1] == arr[1:], axis=1)):
            dup_vertex_count += 1
        lr = sh.LinearRing(arr)
        if not lr.is_simple:
            non_simple_count += 1
        ring_signs.append(_signed_ring_area(r))

    tracker.check(
        "geometry",
        rings_well_formed,
        code="malformed_ring",
        summary=f"{layer_label} has an unclosed, short (<4 vertices), or non-finite ring.",
        step_index=step_index,
        timestamp=timestamp,
    )
    tracker.check(
        "geometry",
        dup_vertex_count == 0,
        code="consecutive_duplicate_vertices",
        summary=f"{layer_label} has {dup_vertex_count} ring(s) with consecutive duplicate vertices.",
        step_index=step_index,
        timestamp=timestamp,
        evidence={"ringsAffected": dup_vertex_count},
    )
    tracker.check(
        "geometry",
        non_simple_count == 0,
        code="non_simple_ring",
        summary=f"{layer_label} has {non_simple_count} self-intersecting or non-simple ring(s).",
        step_index=step_index,
        timestamp=timestamp,
        evidence={"ringsAffected": non_simple_count},
    )
    if not rings_well_formed:
        return None, meta

    geom = sh.build_area(sh.MultiLineString(rings))
    is_valid_poly = (
        geom is not None
        and not geom.is_empty
        and geom.is_valid
        and geom.geom_type in ("Polygon", "MultiPolygon")
    )
    if not tracker.check(
        "geometry",
        is_valid_poly,
        code="invalid_polygon_topology",
        summary=f"{layer_label} failed polygon construction or GEOS validity check.",
        step_index=step_index,
        timestamp=timestamp,
        evidence={"geomType": getattr(geom, "geom_type", None)},
    ):
        return None, meta

    polys = _iter_polygons(geom)
    meta["polygonCount"] = len(polys)
    meta["holeCount"] = sum(len(p.interiors) for p in polys)
    w, s, e, n = geom.bounds
    meta["bounds"] = [round(w, 6), round(s, 6), round(e, 6), round(n, 6)]

    # Verify documented winding contract: exterior rings CCW (>0), interior holes CW (<0).
    expected_ccw = len(polys)
    expected_cw = meta["holeCount"]
    actual_ccw = sum(1 for a in ring_signs if a > 0)
    actual_cw = sum(1 for a in ring_signs if a < 0)
    tracker.check(
        "geometry",
        actual_ccw == expected_ccw and actual_cw == expected_cw,
        code="ring_winding_mismatch",
        summary=(
            f"{layer_label} ring winding counts (CCW={actual_ccw}, CW={actual_cw}) do not match "
            f"shells ({expected_ccw}) and holes ({expected_cw})."
        ),
        step_index=step_index,
        timestamp=timestamp,
        evidence={
            "actualCCW": actual_ccw,
            "actualCW": actual_cw,
            "expectedShells": expected_ccw,
            "expectedHoles": expected_cw,
        },
    )

    in_region = (-10.0 < w < e < 25.0) and (33.0 < s < n < 53.0)
    tracker.check(
        "geometry",
        in_region,
        code="geometry_out_of_study_region",
        summary=f"{layer_label} bounds {meta['bounds']} fall outside European/Mediterranean study bounds.",
        step_index=step_index,
        timestamp=timestamp,
        evidence={"bounds": meta["bounds"]},
    )

    if bbox is not None:
        in_bbox = (
            w >= bbox[0] - 1e-5 and s >= bbox[1] - 1e-5 and e <= bbox[2] + 1e-5 and n <= bbox[3] + 1e-5
        )
        tracker.check(
            "geometry",
            in_bbox,
            code="geometry_outside_context_bbox",
            summary=f"{layer_label} extends outside the record viewport bbox.",
            step_index=step_index,
            timestamp=timestamp,
            evidence={"bounds": meta["bounds"], "bbox": bbox},
        )

    return geom, meta


def _project_native(geom: sh.Geometry, source: str) -> sh.Geometry:
    return sh.transform(geom, TO_NATIVE[source].transform, interleaved=False)


def _geodesic_area_and_perimeter(geom: sh.Geometry) -> tuple[float, float]:
    """Return (area_ha, perimeter_km) on the WGS84 ellipsoid."""
    area_m2, _ = GEOD.geometry_area_perimeter(geom)
    perim_m = GEOD.geometry_length(geom.boundary)
    return abs(float(area_m2)) / 10000.0, float(perim_m) / 1000.0


def audit_euro_record(
    row: dict[str, Any],
    euro_dir: Path,
    lab_dir: Path,
    *,
    lab_flags: dict[str, Any] | None = None,
    context_dir: Path | None = None,
) -> dict[str, Any]:
    """Perform a complete independent offline audit of one European reconstruction record."""
    rid = row["id"]
    source = row["source"]
    tracker = DomainTracker()

    # Load primary case file and lab assets (read-only, transparent gzip).
    case_path = resolve_asset(euro_dir / row["file"])
    if not tracker.check(
        "source_coherence",
        case_path is not None,
        code="missing_case_file",
        summary=f"Case file {row['file']} is missing.",
    ):
        return _finalize_euro(row, tracker, [], {})

    case = load_json(euro_dir / row["file"])
    lab_rec_dir = lab_dir / rid
    ana_path = resolve_asset(lab_rec_dir / "analysis.json")
    has_analysis = tracker.check(
        "source_coherence",
        ana_path is not None,
        code="missing_analysis_json",
        summary=f"Lab analysis asset {rid}/analysis.json is missing.",
    )
    analysis = load_json(lab_rec_dir / "analysis.json") if has_analysis else None

    ctx_info = None
    ctx_bbox: list[float] | None = None
    if context_dir is not None and resolve_asset(context_dir / f"{rid}.json") is not None:
        ctx_info = load_json(context_dir / f"{rid}.json")
        ctx_bbox = ctx_info.get("bbox")

    # Lab index flag coherence.
    if lab_flags is not None:
        expected_flags = {
            "analysis": resolve_asset(lab_rec_dir / "analysis.json") is not None,
            "land": resolve_asset(lab_rec_dir / "landcover.png") is not None,
            "imagery": resolve_asset(lab_rec_dir / "surface.jpg") is not None,
            "after": resolve_asset(lab_rec_dir / "after.jpg") is not None,
            "thermal": bool(analysis and analysis.get("thermal")),
        }
        if "spectral" in lab_flags:
            expected_flags["spectral"] = resolve_asset(lab_rec_dir / "spectral.json") is not None
        flag_ok = all(bool(lab_flags.get(k)) == v for k, v in expected_flags.items())
        tracker.check(
            "source_coherence",
            flag_ok,
            code="lab_index_flag_mismatch",
            summary="lab/index.json availability flags disagree with files present on disk.",
            evidence={"indexFlags": lab_flags, "observed": expected_flags},
        )

    steps = case.get("steps", [])
    asteps = analysis.get("steps", []) if analysis else []
    tracker.check(
        "dates_intervals",
        len(steps) == row["steps"] and len(steps) > 0,
        code="step_count_mismatch",
        summary=f"Index declares {row['steps']} steps but case file has {len(steps)}.",
        evidence={"indexSteps": row["steps"], "caseSteps": len(steps)},
    )
    if analysis is not None:
        tracker.check(
            "source_coherence",
            len(asteps) == len(steps),
            code="analysis_step_count_mismatch",
            summary=f"analysis.json has {len(asteps)} steps versus {len(steps)} in case file.",
            evidence={"analysisSteps": len(asteps), "caseSteps": len(steps)},
        )

    # Index boundary alignment.
    if steps:
        tracker.check(
            "dates_intervals",
            row["start"] == steps[0]["time"] and row["end"] == steps[-1]["time"],
            code="index_time_bounds_mismatch",
            summary="Index start/end timestamps do not match first/last case steps.",
            evidence={
                "indexStart": row["start"],
                "stepFirst": steps[0]["time"],
                "indexEnd": row["end"],
                "stepLast": steps[-1]["time"],
            },
        )
        tracker.check(
            "areas",
            row["ha"] == steps[-1]["ha"],
            code="index_final_ha_mismatch",
            summary="Index final ha does not match last dated step ha.",
            evidence={"indexHa": row["ha"], "stepLastHa": steps[-1]["ha"]},
        )

    # Step-by-step audit across all dated burned-area maps.
    step_audits: list[dict[str, Any]] = []
    parsed_times: list[datetime] = []
    prev_proj_geom: sh.Geometry | None = None
    prev_time: datetime | None = None
    prev_ha: float | None = None
    max_proj_rel_diff = 0.0
    max_geod_rel_diff = 0.0
    pt_wobble_steps: list[dict[str, Any]] = []
    medeu_cloud_steps: list[int] = []
    medeu_high_smoke_steps: list[dict[str, Any]] = []
    pt_missing_part_starts = 0
    pt_total_parts = 0
    pt_unknown_codes: list[dict[str, Any]] = []
    step_geoms: list[sh.Geometry] = []
    step_proj_geoms: list[sh.Geometry] = []

    for idx_i, step in enumerate(steps):
        step_num = idx_i + 1
        t_str = step.get("time", "")
        astep = asteps[idx_i] if idx_i < len(asteps) else None

        # Timestamp parsing and monotonicity.
        try:
            dt = parse_utc(t_str)
            time_valid = True
        except ValueError:
            dt = None
            time_valid = False
        tracker.check(
            "dates_intervals",
            time_valid,
            code="invalid_step_timestamp",
            summary=f"Step {step_num} timestamp {t_str!r} is not valid explicit UTC.",
            step_index=idx_i,
            timestamp=t_str,
        )

        interval_h: float | None = None
        if dt is not None:
            if prev_time is not None:
                interval_h = (dt - prev_time).total_seconds() / 3600.0
                tracker.check(
                    "dates_intervals",
                    interval_h > 0,
                    code="non_increasing_step_time",
                    summary=f"Step {step_num} timestamp is not strictly after step {step_num - 1}.",
                    step_index=idx_i,
                    timestamp=t_str,
                    evidence={"intervalH": round(interval_h, 6)},
                )
                if 0 < interval_h < 0.25:
                    tracker.emit(
                        "coverage_difference",
                        "dates_intervals",
                        "short_step_interval",
                        f"Step {step_num} follows step {step_num - 1} by {interval_h * 60:.1f} minutes.",
                        step_index=idx_i,
                        timestamp=t_str,
                        evidence={"intervalMinutes": round(interval_h * 60, 2)},
                    )
                elif interval_h > 168.0:
                    tracker.emit(
                        "coverage_difference",
                        "dates_intervals",
                        "multi_day_step_gap",
                        f"Step {step_num} follows step {step_num - 1} after a {interval_h / 24:.2f}-day gap.",
                        step_index=idx_i,
                        timestamp=t_str,
                        evidence={"intervalDays": round(interval_h / 24, 3)},
                    )
            parsed_times.append(dt)

        # Positive finite mapped area.
        ha_val = step.get("ha")
        ha_valid = isinstance(ha_val, (int, float)) and math.isfinite(ha_val) and ha_val > 0
        tracker.check(
            "areas",
            ha_valid,
            code="non_positive_step_ha",
            summary=f"Step {step_num} has non-positive or non-finite mapped area ({ha_val!r}).",
            step_index=idx_i,
            timestamp=t_str,
        )

        # Geometry checks.
        geom, gmeta = _check_layer_geometry(
            step.get("rings"),
            layer_label=f"Step {step_num}",
            step_index=idx_i,
            timestamp=t_str,
            bbox=ctx_bbox,
            tracker=tracker,
        )

        proj_ha: float | None = None
        geod_ha: float | None = None
        perim_km: float | None = None
        proj_rel_diff: float | None = None
        geod_rel_diff: float | None = None
        retraction_ha: float | None = None
        delta_ha: float | None = None

        if geom is not None and ha_valid:
            step_geoms.append(geom)
            proj_geom = _project_native(geom, source)
            step_proj_geoms.append(proj_geom)
            proj_ha = proj_geom.area / 10000.0
            geod_ha, perim_km = _geodesic_area_and_perimeter(geom)
            proj_rel_diff = abs(proj_ha - ha_val) / ha_val
            geod_rel_diff = abs(geod_ha - ha_val) / ha_val
            max_proj_rel_diff = max(max_proj_rel_diff, proj_rel_diff)
            max_geod_rel_diff = max(max_geod_rel_diff, geod_rel_diff)

            tracker.check(
                "areas",
                proj_rel_diff <= 0.012,
                code="native_area_simplification_exceeded",
                summary=(
                    f"Step {step_num} recomputed native-CRS area ({proj_ha:.4f} ha) differs from "
                    f"recorded ha ({ha_val:.4f} ha) by {proj_rel_diff * 100:.3f}% (>1.2% tolerance)."
                ),
                step_index=idx_i,
                timestamp=t_str,
                evidence={
                    "recordedHa": ha_val,
                    "recomputedNativeHa": round(proj_ha, 4),
                    "relativeDiffPct": round(proj_rel_diff * 100, 4),
                },
            )
            tracker.check(
                "areas",
                geod_rel_diff <= 0.025,
                code="geodesic_area_discrepancy",
                summary=(
                    f"Step {step_num} WGS84 ellipsoidal area ({geod_ha:.4f} ha) differs from "
                    f"recorded ha ({ha_val:.4f} ha) by {geod_rel_diff * 100:.3f}% (>2.5%)."
                ),
                step_index=idx_i,
                timestamp=t_str,
                evidence={
                    "recordedHa": ha_val,
                    "geodesicHa": round(geod_ha, 4),
                    "relativeDiffPct": round(geod_rel_diff * 100, 4),
                },
            )

            # Isoperimetric check: 4*pi*A / P^2 <= 1.01
            iso_q = (4.0 * math.pi * (geod_ha / 100.0) / (perim_km**2)) if perim_km > 0 else 0.0
            tracker.check(
                "surface_changes_contour",
                perim_km > 0 and iso_q <= 1.01,
                code="isoperimetric_violation",
                summary=f"Step {step_num} fails isoperimetric bound (quotient={iso_q:.4f}, perimeter={perim_km:.3f} km).",
                step_index=idx_i,
                timestamp=t_str,
                evidence={"isoperimetricQuotient": round(iso_q, 4), "perimeterKm": round(perim_km, 3)},
            )

            # Surface change & contour retraction vs previous step.
            if prev_ha is not None:
                delta_ha = round(ha_val - prev_ha, 4)
                if source == PT_SOURCE:
                    tracker.check(
                        "surface_changes_contour",
                        delta_ha >= -1e-6,
                        code="pt_cumulative_area_decrease",
                        summary=f"Cumulative PT step {step_num} decreased by {delta_ha:.4f} ha.",
                        step_index=idx_i,
                        timestamp=t_str,
                        evidence={"prevHa": prev_ha, "ha": ha_val, "deltaHa": delta_ha},
                    )
                elif delta_ha < 0:
                    tracker.emit(
                        "source_review",
                        "surface_changes_contour",
                        "medeu_mapped_area_decrease",
                        (
                            f"Step {step_num} mapped area ({ha_val:.2f} ha) is smaller than step "
                            f"{step_num - 1} ({prev_ha:.2f} ha; net change {delta_ha:.2f} ha). "
                            "MedEU supplies independent successive outlines rather than cumulative unions."
                        ),
                        step_index=idx_i,
                        timestamp=t_str,
                        evidence={"prevHa": prev_ha, "ha": ha_val, "deltaHa": delta_ha},
                    )

            if prev_proj_geom is not None:
                lost_m2 = float(prev_proj_geom.difference(proj_geom).area)
                retraction_ha = lost_m2 / 10000.0
                prev_proj_ha = prev_proj_geom.area / 10000.0
                rel_lost = (retraction_ha / prev_proj_ha) if prev_proj_ha > 0 else 0.0
                if source == MEDEU_SOURCE:
                    if retraction_ha > 0.5 and rel_lost > 0.02:
                        tracker.emit(
                            "source_review",
                            "surface_changes_contour",
                            "medeu_contour_retraction",
                            (
                                f"Step {step_num} outline excludes {retraction_ha:.2f} ha "
                                f"({rel_lost * 100:.1f}% of step {step_num - 1} outline), indicating "
                                "an outline revision between successive Planet delineations."
                            ),
                            step_index=idx_i,
                            timestamp=t_str,
                            evidence={
                                "retractedHa": round(retraction_ha, 3),
                                "prevNativeHa": round(prev_proj_ha, 3),
                                "retractedPct": round(rel_lost * 100, 2),
                                "netDeltaHa": delta_ha,
                            },
                        )
                else:
                    # PT steps are cumulative unions simplified independently at tol = min(38, sqrt(A)/85).
                    tol_prev = min(38.0, (prev_proj_geom.area**0.5) / 85.0)
                    tol_curr = min(38.0, (proj_geom.area**0.5) / 85.0)
                    wobble_bound_m2 = max(tol_prev, tol_curr) * float(prev_proj_geom.boundary.length)
                    tracker.check(
                        "surface_changes_contour",
                        lost_m2 <= wobble_bound_m2 + 1.0,
                        code="pt_unexpected_contour_retraction",
                        summary=(
                            f"PT step {step_num} lost {retraction_ha:.3f} ha relative to step "
                            f"{step_num - 1}, exceeding the display-simplification wobble envelope."
                        ),
                        step_index=idx_i,
                        timestamp=t_str,
                        evidence={
                            "retractedHa": round(retraction_ha, 3),
                            "wobbleBoundHa": round(wobble_bound_m2 / 10000.0, 3),
                        },
                    )
                    if retraction_ha > 0.5:
                        pt_wobble_steps.append(
                            {
                                "stepIndex": idx_i,
                                "retractedHa": round(retraction_ha, 3),
                                "retractedPct": round(rel_lost * 100, 2),
                                "wobbleBoundHa": round(wobble_bound_m2 / 10000.0, 2),
                            }
                        )

            prev_proj_geom = proj_geom

        # Analysis step cross-verification.
        if astep is not None:
            tracker.check(
                "source_coherence",
                astep.get("time") == t_str and astep.get("ha") == ha_val,
                code="analysis_step_identity_mismatch",
                summary=f"Step {step_num} time or ha in analysis.json disagrees with case file.",
                step_index=idx_i,
                timestamp=t_str,
            )
            if idx_i == 0:
                tracker.check(
                    "dates_intervals",
                    astep.get("intervalH") is None and astep.get("deltaHa") is None,
                    code="first_step_delta_not_null",
                    summary="Step 1 intervalH or deltaHa in analysis.json is not null.",
                    step_index=idx_i,
                    timestamp=t_str,
                )
            else:
                if interval_h is not None:
                    tracker.check(
                        "dates_intervals",
                        astep.get("intervalH") is not None
                        and abs(astep["intervalH"] - interval_h) <= 1e-4,
                        code="analysis_interval_mismatch",
                        summary=f"Step {step_num} analysis.json intervalH disagrees with timestamp difference.",
                        step_index=idx_i,
                        timestamp=t_str,
                        evidence={
                            "analysisIntervalH": astep.get("intervalH"),
                            "recomputedIntervalH": round(interval_h, 5),
                        },
                    )
                if delta_ha is not None:
                    tracker.check(
                        "surface_changes_contour",
                        astep.get("deltaHa") is not None and abs(astep["deltaHa"] - delta_ha) <= 1e-3,
                        code="analysis_delta_ha_mismatch",
                        summary=f"Step {step_num} analysis.json deltaHa disagrees with step ha difference.",
                        step_index=idx_i,
                        timestamp=t_str,
                        evidence={
                            "analysisDeltaHa": astep.get("deltaHa"),
                            "recomputedDeltaHa": delta_ha,
                        },
                    )

            if perim_km is not None:
                tracker.check(
                    "surface_changes_contour",
                    astep.get("perimeterKm") is not None
                    and abs(astep["perimeterKm"] - perim_km) <= 0.005,
                    code="analysis_perimeter_mismatch",
                    summary=f"Step {step_num} analysis.json perimeterKm disagrees with geodesic boundary length.",
                    step_index=idx_i,
                    timestamp=t_str,
                    evidence={
                        "analysisPerimeterKm": astep.get("perimeterKm"),
                        "recomputedPerimeterKm": round(perim_km, 3),
                    },
                )

            # Weather completeness & physical bounds.
            w_keys = ("windKmh", "windFromDeg", "tempC", "rhPct", "rainMm")
            w_present = all(astep.get(k) is not None for k in w_keys)
            tracker.check(
                "dates_intervals",
                w_present,
                code="missing_step_weather",
                summary=f"Step {step_num} has null ERA5 weather field(s) in analysis.json.",
                step_index=idx_i,
                timestamp=t_str,
            )
            if w_present:
                w_bounds_ok = (
                    0.0 <= astep["rhPct"] <= 100.0
                    and 0.0 <= astep["windFromDeg"] <= 360.0
                    and astep["windKmh"] >= 0.0
                    and astep["rainMm"] >= 0.0
                )
                tracker.check(
                    "source_coherence",
                    w_bounds_ok,
                    code="invalid_weather_range",
                    summary=f"Step {step_num} weather values fall outside physical bounds.",
                    step_index=idx_i,
                    timestamp=t_str,
                )

            # Terrain slope & land-cover sample checks.
            total_samples = astep.get("totalSamples", 0)
            cover_samples = astep.get("coverSamples", 0)
            slope_deg = astep.get("meanSlopeDeg")
            tracker.check(
                "geometry",
                isinstance(total_samples, int) and total_samples > 0,
                code="zero_raster_samples",
                summary=f"Step {step_num} rasterized to zero pixels on the 768x768 context grid.",
                step_index=idx_i,
                timestamp=t_str,
            )
            if isinstance(total_samples, int) and 0 < total_samples < 10:
                tracker.emit(
                    "coverage_difference",
                    "geometry",
                    "small_raster_support",
                    f"Step {step_num} covers only {total_samples} cells on the 768x768 context grid.",
                    step_index=idx_i,
                    timestamp=t_str,
                    evidence={"totalSamples": total_samples, "ha": ha_val},
                )
            tracker.check(
                "source_coherence",
                slope_deg is not None and 0.0 <= slope_deg < 90.0,
                code="invalid_slope_range",
                summary=f"Step {step_num} meanSlopeDeg ({slope_deg!r}) is outside [0, 90).",
                step_index=idx_i,
                timestamp=t_str,
            )
            cover_pct = astep.get("coverPct") or {}
            cover_sum = sum(cover_pct.values())
            tracker.check(
                "source_coherence",
                abs(cover_sum - 100.0) <= 0.1,
                code="worldcover_pct_sum_invalid",
                summary=f"Step {step_num} ESA WorldCover coverPct sums to {cover_sum:.2f}% (expected 100%).",
                step_index=idx_i,
                timestamp=t_str,
                evidence={"coverPctSum": round(cover_sum, 3)},
            )
            tracker.check(
                "coverage_gaps",
                isinstance(cover_samples, int) and 0 < cover_samples <= total_samples,
                code="invalid_worldcover_sample_counts",
                summary=f"Step {step_num} coverSamples ({cover_samples}) is invalid relative to totalSamples ({total_samples}).",
                step_index=idx_i,
                timestamp=t_str,
            )
            if total_samples > 0 and cover_samples < total_samples:
                miss_frac = 1.0 - cover_samples / total_samples
                if miss_frac > 0.05:
                    tracker.emit(
                        "coverage_difference",
                        "coverage_gaps",
                        "worldcover_unclassified_cells",
                        (
                            f"Step {step_num} has {miss_frac * 100:.1f}% unclassified (code 0) "
                            "ESA WorldCover cells inside the mapped extent."
                        ),
                        step_index=idx_i,
                        timestamp=t_str,
                        evidence={
                            "coverSamples": cover_samples,
                            "totalSamples": total_samples,
                            "missingPct": round(miss_frac * 100, 2),
                        },
                    )

        # Source-specific per-step checks.
        if source == MEDEU_SOURCE:
            tracker.check(
                "dates_intervals",
                step.get("step") == step_num,
                code="medeu_step_number_sequence",
                summary=f"MedEU step index {step.get('step')!r} does not equal expected {step_num}.",
                step_index=idx_i,
                timestamp=t_str,
            )
            if "originalTime" in step:
                tracker.emit(
                    "source_review",
                    "dates_intervals",
                    "medeu_inferred_timestamp_year",
                    (
                        f"Step {step_num} displays inferred timestamp {t_str} while preserving "
                        f"upstream timestamp {step['originalTime']}."
                    ),
                    step_index=idx_i,
                    timestamp=t_str,
                    evidence={"displayedTime": t_str, "originalTime": step["originalTime"]},
                )
            rep_ha = step.get("reportedHa")
            tracker.check(
                "areas",
                isinstance(rep_ha, (int, float)) and rep_ha > 0,
                code="medeu_invalid_reported_ha",
                summary=f"MedEU step {step_num} reportedHa ({rep_ha!r}) is missing or non-positive.",
                step_index=idx_i,
                timestamp=t_str,
            )
            if isinstance(rep_ha, (int, float)) and ha_valid and abs(rep_ha - ha_val) > 0.2:
                tracker.emit(
                    "source_review",
                    "areas",
                    "medeu_reported_vs_measured_area",
                    (
                        f"Step {step_num} measured geometry ({ha_val:.2f} ha) differs from the "
                        f"source table value ({rep_ha:.2f} ha; diff {rep_ha - ha_val:+.2f} ha)."
                    ),
                    step_index=idx_i,
                    timestamp=t_str,
                    evidence={
                        "measuredHa": ha_val,
                        "reportedHa": rep_ha,
                        "diffHa": round(rep_ha - ha_val, 4),
                        "relativeDiffPct": round(abs(rep_ha - ha_val) / ha_val * 100, 2),
                        "authorQuality": step.get("quality"),
                        "sourceInfo": step.get("info"),
                    },
                )
            lc = step.get("landCoverPct") or {}
            lc_sum = sum(lc.values())
            if abs(lc_sum - 100) > 2:
                tracker.emit(
                    "source_review",
                    "source_coherence",
                    "medeu_landcover_sum_off_100",
                    f"Step {step_num} published MedEU land-cover percentages sum to {lc_sum}% (outside 98-102%).",
                    step_index=idx_i,
                    timestamp=t_str,
                    evidence={"landCoverSum": lc_sum},
                )
            if step.get("clouds"):
                medeu_cloud_steps.append(step_num)
            if step.get("smoke", 0) >= 2:
                medeu_high_smoke_steps.append({"step": step_num, "smoke": step["smoke"]})
        else:
            # PT per-step part checks.
            for part in step.get("parts", []):
                pt_total_parts += 1
                p_start = part.get("start")
                if p_start is None:
                    pt_missing_part_starts += 1
                elif dt is not None:
                    try:
                        p_dt = parse_utc(p_start)
                        tracker.check(
                            "dates_intervals",
                            p_dt < dt,
                            code="pt_part_start_not_before_end",
                            summary=f"PT part {part['id']} start {p_start} is not before step time {t_str}.",
                            step_index=idx_i,
                            timestamp=t_str,
                            evidence={"partId": part["id"], "partStart": p_start, "stepTime": t_str},
                        )
                    except ValueError:
                        tracker.check(
                            "dates_intervals",
                            False,
                            code="pt_invalid_part_start",
                            summary=f"PT part {part['id']} has invalid UTC start {p_start!r}.",
                            step_index=idx_i,
                            timestamp=t_str,
                        )
                if part.get("reportedHa") is None:
                    tracker.emit(
                        "source_review",
                        "areas",
                        "pt_part_missing_reported_ha",
                        f"PT part {part['id']} at step {step_num} has no valid tabulated area (source sentinel omitted).",
                        step_index=idx_i,
                        timestamp=t_str,
                        evidence={"partId": part["id"]},
                    )
                for code in [c.strip() for c in str(part.get("source", "")).split(",") if c.strip()]:
                    if code not in KNOWN_PT_SOURCE_CODES:
                        pt_unknown_codes.append(
                            {
                                "layer": "step",
                                "step": step_num,
                                "id": part["id"],
                                "code": code,
                                "raw": part.get("source"),
                            }
                        )

        step_audits.append(
            {
                "stepIndex": idx_i,
                "stepNumber": step_num,
                "time": t_str,
                "ha": ha_val,
                "deltaHa": delta_ha,
                "intervalH": round(interval_h, 5) if interval_h is not None else None,
                "recomputedNativeHa": round(proj_ha, 4) if proj_ha is not None else None,
                "geodesicHa": round(geod_ha, 4) if geod_ha is not None else None,
                "nativeRelDiffPct": round(proj_rel_diff * 100, 4)
                if proj_rel_diff is not None
                else None,
                "geodesicRelDiffPct": round(geod_rel_diff * 100, 4)
                if geod_rel_diff is not None
                else None,
                "perimeterKm": round(perim_km, 3) if perim_km is not None else None,
                "retractionHa": round(retraction_ha, 4) if retraction_ha is not None else None,
                "polygonCount": gmeta["polygonCount"],
                "holeCount": gmeta["holeCount"],
                "ringCount": gmeta["ringCount"],
            }
        )

        prev_time = dt
        prev_ha = ha_val if ha_valid else prev_ha

    # Record-level expected phenomena for display simplification / projection / PT wobble.
    if max_proj_rel_diff > 0.005 or max_geod_rel_diff > 0.005:
        tracker.emit(
            "expected_phenomenon",
            "areas",
            "display_simplification_and_projection_offset",
            (
                f"Display polygon area stays within the 1.2% native-CRS tolerance "
                f"(max native diff {max_proj_rel_diff * 100:.2f}%, max WGS84 ellipsoidal diff "
                f"{max_geod_rel_diff * 100:.2f}%)."
            ),
            evidence={
                "maxNativeRelDiffPct": round(max_proj_rel_diff * 100, 3),
                "maxGeodesicRelDiffPct": round(max_geod_rel_diff * 100, 3),
            },
        )
    if pt_wobble_steps:
        max_w = max(pt_wobble_steps, key=lambda x: x["retractedHa"])
        tracker.emit(
            "expected_phenomenon",
            "surface_changes_contour",
            "pt_simplification_boundary_wobble",
            (
                f"{len(pt_wobble_steps)} cumulative PT transition(s) show minor boundary differences "
                f"(max {max_w['retractedHa']:.2f} ha, within the {max_w['wobbleBoundHa']:.2f} ha "
                "display-simplification envelope) because each snapshot is simplified independently."
            ),
            evidence={"stepsWithWobbleOver0_5Ha": len(pt_wobble_steps), "largest": max_w},
        )

    # Collection-specific record-level checks.
    undated_geom: sh.Geometry | None = None
    undated_proj_geom: sh.Geometry | None = None
    zone_proj_geoms: list[tuple[int, str | None, sh.Geometry]] = []

    if source == MEDEU_SOURCE:
        pre = case.get("preFire")
        pre_ok = isinstance(pre, dict) and "time" in pre
        if tracker.check(
            "dates_intervals",
            pre_ok,
            code="medeu_missing_prefire",
            summary="MedEU record is missing preFire reference timestamp.",
        ):
            pre_dt = parse_utc(pre["time"])
            if parsed_times:
                tracker.check(
                    "dates_intervals",
                    pre_dt < parsed_times[0],
                    code="medeu_prefire_not_before_step1",
                    summary=f"MedEU preFire timestamp ({pre['time']}) is not earlier than step 1 ({steps[0]['time']}).",
                )
                lag_days = (parsed_times[0] - pre_dt).total_seconds() / 86400.0
                if lag_days > 30.0:
                    tracker.emit(
                        "coverage_difference",
                        "dates_intervals",
                        "medeu_prefire_gap_over_30d",
                        f"MedEU pre-fire reference precedes step 1 by {lag_days:.1f} days.",
                        evidence={"preFireTime": pre["time"], "lagDays": round(lag_days, 2)},
                    )

        gaps = case.get("gaps", [])
        tracker.check(
            "coverage_gaps",
            isinstance(gaps, list),
            code="medeu_gaps_not_list",
            summary="MedEU gaps field is not a list.",
        )
        if gaps:
            reasons = Counter(g.get("reason") or "unspecified" for g in gaps)
            tracker.emit(
                "coverage_difference",
                "coverage_gaps",
                "medeu_observation_gaps",
                f"{len(gaps)} MedEU gap row(s) recorded without a mapped outline ({dict(reasons)}).",
                evidence={"gapCount": len(gaps), "reasons": dict(reasons)},
            )
            pre_date = pre["time"][:10] if pre_ok else row["start"][:10]
            end_date = row["end"][:10]
            outside_gaps = []
            for g in gaps:
                gd = g.get("date", "")
                try:
                    date.fromisoformat(gd)
                    valid_gd = True
                except ValueError:
                    valid_gd = False
                tracker.check(
                    "dates_intervals",
                    valid_gd,
                    code="medeu_invalid_gap_date",
                    summary=f"MedEU gap entry has invalid date {gd!r}.",
                )
                if valid_gd and not (pre_date <= gd <= end_date):
                    outside_gaps.append(gd)
            if outside_gaps:
                tracker.emit(
                    "source_review",
                    "dates_intervals",
                    "medeu_gap_date_outside_span",
                    f"{len(outside_gaps)} MedEU gap date(s) fall outside [{pre_date}, {end_date}].",
                    evidence={"outsideDates": outside_gaps},
                )
        if medeu_cloud_steps:
            tracker.emit(
                "coverage_difference",
                "coverage_gaps",
                "medeu_cloudy_steps",
                f"Source cloud flag is set on step(s) {medeu_cloud_steps}.",
                evidence={"steps": medeu_cloud_steps},
            )
        if medeu_high_smoke_steps:
            tracker.emit(
                "coverage_difference",
                "coverage_gaps",
                "medeu_high_smoke_steps",
                f"Source smoke severity >= 2 is recorded on {len(medeu_high_smoke_steps)} step(s).",
                evidence={"steps": medeu_high_smoke_steps},
            )
        if row.get("quality") == "low":
            tracker.emit(
                "coverage_difference",
                "coverage_gaps",
                "medeu_low_author_quality",
                "Lowest author interpretation quality across steps is 'low'.",
                evidence={"quality": row.get("quality")},
            )
    else:
        # PT record-level checks.
        cat_start = row.get("catalogueStart", "")
        cat_end = row.get("catalogueEnd", "")
        if cat_start > cat_end:
            tracker.emit(
                "source_review",
                "dates_intervals",
                "pt_catalogue_dates_reversed",
                f"Portuguese catalogue start ({cat_start}) is later than catalogue end ({cat_end}).",
                evidence={"catalogueStart": cat_start, "catalogueEnd": cat_end},
            )
        lo_cat, hi_cat = min(cat_start, cat_end), max(cat_start, cat_end)
        out_cat_steps = [
            {"step": i + 1, "time": s["time"]}
            for i, s in enumerate(steps)
            if not (lo_cat <= s["time"][:10] <= hi_cat)
        ]
        if out_cat_steps:
            tracker.emit(
                "source_review",
                "dates_intervals",
                "pt_steps_outside_catalogue_dates",
                (
                    f"{len(out_cat_steps)} dated progression step(s) fall outside catalogue date "
                    f"range {cat_start}..{cat_end}; displayed chronology retains polygon timestamps."
                ),
                evidence={
                    "catalogueStart": cat_start,
                    "catalogueEnd": cat_end,
                    "stepsOutside": out_cat_steps,
                },
            )

        z_start = row.get("zoneStart")
        if z_start and parsed_times:
            z_dt = parse_utc(z_start)
            tracker.check(
                "dates_intervals",
                z_dt < parsed_times[0],
                code="pt_zone_start_after_first_step",
                summary=f"PT zoneStart ({z_start}) is not earlier than first dated map ({steps[0]['time']}).",
            )
            z_gap_days = (parsed_times[0] - z_dt).total_seconds() / 86400.0
            if z_gap_days > 90.0:
                tracker.emit(
                    "source_review",
                    "dates_intervals",
                    "pt_zone_start_large_offset",
                    (
                        f"Zone timestamp ({z_start}) precedes first dated map ({steps[0]['time']}) "
                        f"by {z_gap_days:.1f} days; imagery anchoring excludes this zone timestamp."
                    ),
                    evidence={
                        "zoneStart": z_start,
                        "firstStep": steps[0]["time"],
                        "gapDays": round(z_gap_days, 1),
                        "analysisDateWarning": bool(analysis and analysis.get("dateWarning")),
                    },
                )

        # Zones geometry, null times, and unknown source codes.
        zones = case.get("zones", [])
        for z in zones:
            z_geom, _ = _check_layer_geometry(
                z.get("rings"),
                layer_label=f"Zone {z.get('id')}",
                step_index=None,
                timestamp=z.get("time"),
                bbox=ctx_bbox,
                tracker=tracker,
            )
            if z_geom is not None:
                zone_proj_geoms.append((z["id"], z.get("time"), _project_native(z_geom, source)))
            if z.get("time") is None:
                tracker.emit(
                    "source_review",
                    "dates_intervals",
                    "pt_zone_null_timestamp",
                    f"Ignition/active zone {z.get('id')} has an uncertain (null) timestamp in the source.",
                    evidence={"zoneId": z.get("id")},
                )
            for code in [c.strip() for c in str(z.get("source", "")).split(",") if c.strip()]:
                if code not in KNOWN_PT_SOURCE_CODES:
                    pt_unknown_codes.append(
                        {"layer": "zone", "id": z.get("id"), "code": code, "raw": z.get("source")}
                    )

        # Undated layer geometry & overlap.
        if "undated" in case:
            und = case["undated"]
            tracker.check(
                "dates_intervals",
                "time" not in und,
                code="pt_undated_has_time",
                summary="PT undated layer unexpectedly carries a timestamp.",
            )
            undated_geom, _ = _check_layer_geometry(
                und.get("rings"),
                layer_label="Undated layer",
                step_index=None,
                timestamp=None,
                bbox=ctx_bbox,
                tracker=tracker,
            )
            if undated_geom is not None:
                undated_proj_geom = _project_native(undated_geom, source)
                und_proj_ha = undated_proj_geom.area / 10000.0
                und_rel = abs(und_proj_ha - und["ha"]) / und["ha"] if und["ha"] > 0 else 1.0
                tracker.check(
                    "areas",
                    und_rel <= 0.012,
                    code="pt_undated_area_simplification_exceeded",
                    summary=f"PT undated layer native area differs by {und_rel * 100:.2f}% (>1.2%).",
                    evidence={"recordedHa": und["ha"], "recomputedNativeHa": round(und_proj_ha, 4)},
                )
            fp_ha = row["footprintHa"]
            und_pct = (100.0 * und["ha"] / fp_ha) if fp_ha > 0 else 0.0
            tracker.emit(
                "coverage_difference",
                "coverage_gaps",
                "pt_undated_progression_excluded",
                (
                    f"Timeline excludes {und['ha']:.2f} ha ({und_pct:.1f}% of {fp_ha:.2f} ha footprint) "
                    f"across {len(und.get('parts', []))} undated polygon(s)."
                ),
                evidence={
                    "undatedHa": und["ha"],
                    "footprintHa": fp_ha,
                    "undatedPct": round(und_pct, 2),
                    "undatedParts": len(und.get("parts", [])),
                },
            )
            # Check overlap between undated union and final dated union.
            overlap_ha = max(0.0, row["ha"] + und["ha"] - fp_ha)
            if overlap_ha > 5.0 or (und["ha"] > 0 and overlap_ha / und["ha"] > 0.05):
                tracker.emit(
                    "source_review",
                    "surface_changes_contour",
                    "pt_undated_overlaps_dated",
                    (
                        f"Undated polygon union overlaps dated progression by {overlap_ha:.2f} ha "
                        f"({100.0 * overlap_ha / und['ha']:.1f}% of undated area)."
                    ),
                    evidence={
                        "datedHa": row["ha"],
                        "undatedHa": und["ha"],
                        "footprintHa": fp_ha,
                        "overlapHa": round(overlap_ha, 2),
                    },
                )
            for part in und.get("parts", []):
                for code in [c.strip() for c in str(part.get("source", "")).split(",") if c.strip()]:
                    if code not in KNOWN_PT_SOURCE_CODES:
                        pt_unknown_codes.append(
                            {
                                "layer": "undated",
                                "id": part.get("id"),
                                "code": code,
                                "raw": part.get("source"),
                            }
                        )

        # Footprint vs dated ha & reportedHa & parts sum & knownPct.
        tracker.check(
            "areas",
            row["footprintHa"] >= row["ha"] - 1e-4,
            code="pt_footprint_smaller_than_dated",
            summary=f"PT footprintHa ({row['footprintHa']}) is smaller than dated ha ({row['ha']}).",
        )
        rep_total = row.get("reportedHa", 0)
        if rep_total > 0:
            fp_rel = abs(row["footprintHa"] - rep_total) / rep_total
            if fp_rel > 0.05:
                tracker.emit(
                    "source_review",
                    "areas",
                    "pt_footprint_vs_catalogue_extent",
                    (
                        f"Mapped footprint ({row['footprintHa']:.1f} ha) differs from catalogue "
                        f"extent ({rep_total} ha) by {fp_rel * 100:.1f}%."
                    ),
                    evidence={
                        "footprintHa": row["footprintHa"],
                        "reportedHa": rep_total,
                        "relativeDiffPct": round(fp_rel * 100, 2),
                    },
                )
        all_parts = [p for s in steps for p in s.get("parts", [])]
        sum_part_ha = sum(p["reportedHa"] for p in all_parts if p.get("reportedHa") is not None)
        if row["ha"] > 0 and abs(sum_part_ha - row["ha"]) / row["ha"] > 0.05:
            tracker.emit(
                "source_review",
                "areas",
                "pt_parts_reported_sum_vs_dated_ha",
                (
                    f"Sum of valid part reported areas ({sum_part_ha:.1f} ha) differs from "
                    f"cumulative dated area ({row['ha']:.1f} ha) by "
                    f"{abs(sum_part_ha - row['ha']) / row['ha'] * 100:.1f}%."
                ),
                evidence={"sumPartsReportedHa": round(sum_part_ha, 2), "datedHa": row["ha"]},
            )
        calc_known_pct = 100.0 * row["ha"] / row["footprintHa"] if row["footprintHa"] > 0 else 0.0
        if abs(calc_known_pct - row["knownPct"]) > 5.0:
            tracker.emit(
                "source_review",
                "areas",
                "pt_known_pct_discrepancy",
                (
                    f"Published knownPct ({row['knownPct']}%) differs from dated/footprint ratio "
                    f"({calc_known_pct:.1f}%)."
                ),
                evidence={
                    "publishedKnownPct": row["knownPct"],
                    "recomputedPct": round(calc_known_pct, 2),
                },
            )

        if len(steps) == 1:
            tracker.emit(
                "coverage_difference",
                "coverage_gaps",
                "pt_single_dated_map",
                "Only one dated burned-area map exists; multi-step progression animation is unavailable.",
                evidence={"steps": 1, "zones": len(zones)},
            )
        if pt_missing_part_starts > 0:
            tracker.emit(
                "coverage_difference",
                "coverage_gaps",
                "pt_parts_missing_start_time",
                f"{pt_missing_part_starts} of {pt_total_parts} dated progression part(s) have null start times.",
                evidence={"missingStartCount": pt_missing_part_starts, "totalParts": pt_total_parts},
            )
        if not row.get("incidentIds"):
            tracker.emit(
                "coverage_difference",
                "coverage_gaps",
                "pt_missing_incident_id",
                "Catalogue record has no official incident ID listed.",
            )
        if pt_unknown_codes:
            tracker.emit(
                "source_review",
                "source_coherence",
                "pt_unexpanded_source_codes",
                (
                    f"{len(pt_unknown_codes)} feature(s) carry unexpanded upstream source code(s) "
                    f"{sorted({x['code'] for x in pt_unknown_codes})}."
                ),
                evidence={"count": len(pt_unknown_codes), "examples": pt_unknown_codes[:8]},
            )

    # Full footprint centroid & PT zone proximity checks.
    footprint_proj: sh.Geometry | None = None
    if step_proj_geoms:
        fp_parts = list(step_proj_geoms) if source == MEDEU_SOURCE else [step_proj_geoms[-1]]
        if undated_proj_geom is not None:
            fp_parts.append(undated_proj_geom)
        footprint_proj = sh.union_all(fp_parts)
        ref_geom_proj = step_proj_geoms[-1] if source == MEDEU_SOURCE else footprint_proj
        c_native = ref_geom_proj.centroid
        c_wgs = sh.transform(c_native, FROM_NATIVE[source].transform, interleaved=False)
        centroid_dist_deg = math.hypot(c_wgs.x - row["lon"], c_wgs.y - row["lat"])
        tracker.check(
            "geometry",
            centroid_dist_deg <= 0.01,
            code="centroid_mismatch",
            summary=(
                f"Index centroid ({row['lon']}, {row['lat']}) differs from recomputed footprint "
                f"centroid ({c_wgs.x:.6f}, {c_wgs.y:.6f}) by {centroid_dist_deg:.5f} deg."
            ),
            evidence={
                "indexLonLat": [row["lon"], row["lat"]],
                "recomputedLonLat": [round(c_wgs.x, 6), round(c_wgs.y, 6)],
            },
        )
        if not ref_geom_proj.contains(c_native):
            tracker.emit(
                "expected_phenomenon",
                "geometry",
                "centroid_outside_footprint",
                "Geometric footprint centroid falls outside the concave or multi-part polygon; it is a display reference, not an ignition point.",
            )

        if zone_proj_geoms:
            max_z_dist = 0.0
            far_zones = []
            for zid, ztime, zg in zone_proj_geoms:
                d_m = float(footprint_proj.distance(zg))
                max_z_dist = max(max_z_dist, d_m)
                if d_m > 500.0:
                    far_zones.append({"zoneId": zid, "distanceM": round(d_m, 1), "time": ztime})
            if far_zones:
                tracker.emit(
                    "source_review",
                    "geometry",
                    "pt_zone_far_from_footprint",
                    f"{len(far_zones)} PT zone(s) lie more than 500 m from the mapped footprint.",
                    evidence={"farZones": far_zones},
                )

    # Related / overlapping record notices (expected archival overlap, intentionally unmerged).
    if row.get("related"):
        tracker.emit(
            "expected_phenomenon",
            "source_coherence",
            "cross_collection_overlap_linked",
            f"Linked to overlapping counterpart record(s) {row['related']} kept separate by design.",
            evidence={"related": row["related"]},
        )
    elif "Overlap with" in (row.get("notes") or ""):
        tracker.emit(
            "expected_phenomenon",
            "source_coherence",
            "partial_spatial_overlap_noted",
            "Documented partial spatial overlap (5-50%) with another record having a distinct incident ID.",
        )

    # Lab imagery, landcover, spectral, terrain, and thermal cross-layer verification.
    context_metrics: dict[str, Any] = {}
    if analysis is not None:
        bef_path = resolve_asset(lab_rec_dir / "before.json")
        aft_path = resolve_asset(lab_rec_dir / "after.json")
        bef = load_json(lab_rec_dir / "before.json") if bef_path else None
        aft = load_json(lab_rec_dir / "after.json") if aft_path else None
        tracker.check(
            "source_coherence",
            bef is not None and analysis.get("image") == bef,
            code="before_metadata_mismatch",
            summary="before.json is missing or differs from analysis.json['image'].",
        )
        tracker.check(
            "source_coherence",
            aft is not None and analysis.get("after") == aft,
            code="after_metadata_mismatch",
            summary="after.json is missing or differs from analysis.json['after'].",
        )

        # Imagery date bracketing & JPEG integrity.
        if bef and aft:
            b_date = bef["date"]
            a_date = aft["date"]
            tracker.check(
                "dates_intervals",
                b_date < row["start"][:10] <= row["end"][:10] < a_date,
                code="imagery_does_not_bracket_dates",
                summary=f"Imagery dates ({b_date} .. {a_date}) do not strictly bracket mapped dates ({row['start'][:10]} .. {row['end'][:10]}).",
                evidence={
                    "beforeDate": b_date,
                    "afterDate": a_date,
                    "start": row["start"][:10],
                    "end": row["end"][:10],
                },
            )
            b_sep = (date.fromisoformat(row["start"][:10]) - date.fromisoformat(b_date)).days
            a_sep = (date.fromisoformat(a_date) - date.fromisoformat(row["end"][:10])).days
            context_metrics["imageryBeforeDate"] = b_date
            context_metrics["imageryAfterDate"] = a_date
            context_metrics["imageryBeforeSepDays"] = b_sep
            context_metrics["imageryAfterSepDays"] = a_sep
            context_metrics["imageryBeforeSource"] = bef.get("source")
            context_metrics["imageryAfterSource"] = aft.get("source")
            if b_sep > 55 or a_sep > 55:
                tracker.emit(
                    "coverage_difference",
                    "dates_intervals",
                    "extended_imagery_separation",
                    (
                        f"Reference imagery separation exceeds 55 days "
                        f"(before={b_sep}d, after={a_sep}d; anchor includes catalogue bounds)."
                    ),
                    evidence={"beforeSepDays": b_sep, "afterSepDays": a_sep},
                )
            for side_name, side_meta, img_name in (
                ("before", bef, "surface.jpg"),
                ("after", aft, "after.jpg"),
            ):
                tracker.check(
                    "coverage_gaps",
                    side_meta.get("coverage", 0) >= 0.98,
                    code=f"{side_name}_imagery_low_coverage",
                    summary=f"{side_name} imagery coverage ({side_meta.get('coverage')}) is below 0.98.",
                )
                img_path = resolve_asset(lab_rec_dir / img_name)
                img_ok = False
                if img_path is not None:
                    try:
                        mode, (iw, ih) = verify_image_metadata(img_path)
                        img_ok = mode == "RGB" and iw == ih and iw > 0
                    except Exception:
                        img_ok = False
                tracker.check(
                    "source_coherence",
                    img_ok,
                    code=f"{side_name}_image_corrupt_or_invalid",
                    summary=f"{img_name} failed RGB square image verification.",
                )

        # Landcover PNG integrity.
        lc_path = resolve_asset(lab_rec_dir / "landcover.png")
        lc_ok = False
        if lc_path is not None:
            try:
                lc_arr, _, _ = load_image_array(lc_path)
                lc_ok = (
                    lc_arr.shape == (768, 768)
                    and set(np.unique(lc_arr).tolist()) <= VALID_WORLDCOVER_CODES
                )
            except Exception:
                lc_ok = False
        tracker.check(
            "source_coherence",
            lc_ok,
            code="landcover_png_invalid",
            summary="landcover.png failed shape (768x768) or ESA WorldCover code verification.",
        )

        # Spectral dNBR cross-verification.
        sp_path = resolve_asset(lab_rec_dir / "spectral.json")
        if sp_path is None:
            cross_sensor = bool(bef and aft and bef.get("source") != aft.get("source"))
            if cross_sensor:
                tracker.emit(
                    "coverage_difference",
                    "coverage_gaps",
                    "spectral_withheld_cross_sensor",
                    (
                        f"dNBR product intentionally withheld for cross-sensor pair "
                        f"({bef['source']} vs {aft['source']})."
                    ),
                    evidence={"beforeSource": bef["source"], "afterSource": aft["source"]},
                )
            else:
                tracker.check(
                    "source_coherence",
                    False,
                    code="missing_spectral_same_sensor",
                    summary="Same-sensor imagery pair is missing spectral.json.",
                )
        else:
            sp = load_json(lab_rec_dir / "spectral.json")
            context_metrics["spectralMedianDNBR"] = sp.get("medianDNBR")
            context_metrics["spectralValidFraction"] = sp.get("validFraction")
            if bef and aft:
                tracker.check(
                    "source_coherence",
                    bef.get("source") == aft.get("source") == sp.get("source")
                    and sp.get("dates") == [bef["date"], aft["date"]],
                    code="spectral_metadata_mismatch",
                    summary="spectral.json sensor or dates disagree with before.json/after.json.",
                    evidence={"spectral": sp, "before": bef.get("date"), "after": aft.get("date")},
                )
            sp_math_ok = (
                sp.get("mappedPixels", 0) > 0
                and 0 < sp.get("validPixels", 0) <= sp.get("mappedPixels", 0)
                and 0 < sp.get("validFraction", 0) <= 1.0
                and abs(sp["validPixels"] / sp["mappedPixels"] - sp["validFraction"]) <= 1e-4
                and sp["q10"] <= sp["medianDNBR"] <= sp["q90"]
            )
            tracker.check(
                "coverage_gaps",
                sp_math_ok,
                code="spectral_summary_inconsistent",
                summary="spectral.json pixel counts, validFraction, or quantiles are internally inconsistent.",
                evidence={"spectral": sp},
            )

            dnbr_path = resolve_asset(lab_rec_dir / "dnbr.png")
            dnbr_ok = False
            if dnbr_path is not None:
                try:
                    dnbr_arr, _, _ = load_image_array(dnbr_path)
                    dnbr_ok = dnbr_arr.shape == (512, 512) and dnbr_arr.dtype == np.uint8
                except Exception:
                    dnbr_arr = None
                    dnbr_ok = False
            else:
                dnbr_arr = None
            tracker.check(
                "source_coherence",
                dnbr_ok,
                code="dnbr_png_invalid",
                summary="dnbr.png is missing or not a 512x512 uint8 image.",
            )
            if dnbr_ok and dnbr_arr is not None and ctx_bbox is not None and step_geoms:
                mask = rasterize(
                    [(step_geoms[-1], 1)],
                    out_shape=(512, 512),
                    transform=from_bounds(*ctx_bbox, 512, 512),
                    dtype="uint8",
                ).astype(bool)
                vals = dnbr_arr[mask]
                good = vals > 0
                mapped_px = int(mask.sum())
                valid_px = int(good.sum())
                med_decoded = (
                    float(np.median((vals[good].astype(float) - 128.0) / 63.5))
                    if valid_px
                    else math.nan
                )
                tracker.check(
                    "source_coherence",
                    mapped_px == sp["mappedPixels"]
                    and valid_px == sp["validPixels"]
                    and math.isfinite(med_decoded)
                    and abs(med_decoded - sp["medianDNBR"]) <= 0.016,
                    code="dnbr_png_vs_json_mismatch",
                    summary="Decoded dnbr.png values inside final polygon disagree with spectral.json.",
                    evidence={
                        "pngMapped": mapped_px,
                        "jsonMapped": sp["mappedPixels"],
                        "pngValid": valid_px,
                        "jsonValid": sp["validPixels"],
                        "pngMedian": round(med_decoded, 4) if math.isfinite(med_decoded) else None,
                        "jsonMedian": sp["medianDNBR"],
                    },
                )

            if sp["validFraction"] < 0.50:
                tracker.emit(
                    "coverage_difference",
                    "coverage_gaps",
                    "spectral_low_valid_fraction",
                    (
                        f"Cloud-screened dNBR covers only {sp['validFraction'] * 100:.1f}% "
                        f"({sp['validPixels']}/{sp['mappedPixels']} px) of the final mapped extent."
                    ),
                    evidence={
                        "validFraction": sp["validFraction"],
                        "validPixels": sp["validPixels"],
                        "mappedPixels": sp["mappedPixels"],
                    },
                )
            if sp["medianDNBR"] <= 0.05:
                tracker.emit(
                    "source_review",
                    "coverage_gaps",
                    "spectral_low_or_negative_dnbr",
                    (
                        f"Median cloud-screened dNBR inside the final mapped extent is {sp['medianDNBR']:.4f} "
                        f"(q10={sp['q10']:.4f}, q90={sp['q90']:.4f}). Seasonal green-up, rapid grassland "
                        "recovery, partial burn, or pre-existing scar can produce low/negative dNBR without "
                        "implying a mapping error."
                    ),
                    evidence={
                        "medianDNBR": sp["medianDNBR"],
                        "q10": sp["q10"],
                        "q90": sp["q90"],
                        "validFraction": sp["validFraction"],
                        "dates": sp["dates"],
                    },
                )

        # Context terrain cross-verification.
        if ctx_info is not None and analysis.get("terrain"):
            ct = ctx_info.get("terrain", {})
            at = analysis["terrain"]
            tracker.check(
                "source_coherence",
                ct.get("minM") == at.get("minM") and ct.get("maxM") == at.get("maxM"),
                code="terrain_context_vs_analysis_mismatch",
                summary="Terrain minM/maxM in context JSON disagrees with analysis.json.",
            )
            ctx_png = resolve_asset(context_dir / f"{rid}.png") if context_dir else None
            if ctx_png is not None:
                raw_h, _, _ = load_image_array(ctx_png)
                elev = raw_h[:, :, 0].astype(float) * 256.0 + raw_h[:, :, 1].astype(float) - 32768.0
                tracker.check(
                    "source_coherence",
                    abs(float(elev.min()) - ct["minM"]) <= 2.0
                    and abs(float(elev.max()) - ct["maxM"]) <= 2.0,
                    code="terrain_png_vs_json_mismatch",
                    summary="Decoded Terrarium PNG min/max elevation disagrees with context terrain.json.",
                )

        # Thermal detections coherence & contextual proximity.
        thermal = analysis.get("thermal", [])
        th_sources = analysis.get("thermalSources", [])
        tracker.check(
            "source_coherence",
            bool(th_sources) and thermal == sorted(thermal),
            code="thermal_unsorted_or_missing_sources",
            summary="FIRMS thermal list is unsorted or thermalSources is empty.",
        )
        context_metrics["thermalCount"] = len(thermal)
        if not thermal:
            tracker.emit(
                "coverage_difference",
                "coverage_gaps",
                "no_thermal_detections",
                "Zero FIRMS thermal detections fall inside the viewport and UTC calendar date window; absence of detections does not establish absence of fire.",
            )
        else:
            d0, d1 = row["start"][:10], row["end"][:10]
            s0, s1 = row["start"], row["end"]
            oob_box = 0
            oob_date = 0
            neg_frp = 0
            before_exact = 0
            after_exact = 0
            lons = np.empty(len(thermal), dtype=float)
            lats = np.empty(len(thermal), dtype=float)
            for ti, rec in enumerate(thermal):
                t_tm, t_lon, t_lat, t_frp = rec[0], float(rec[1]), float(rec[2]), float(rec[3])
                lons[ti] = t_lon
                lats[ti] = t_lat
                if ctx_bbox is not None and not (
                    ctx_bbox[0] <= t_lon <= ctx_bbox[2] and ctx_bbox[1] <= t_lat <= ctx_bbox[3]
                ):
                    oob_box += 1
                if not (d0 <= t_tm[:10] <= d1):
                    oob_date += 1
                if not math.isfinite(t_frp) or t_frp < 0:
                    neg_frp += 1
                if t_tm < s0:
                    before_exact += 1
                elif t_tm > s1:
                    after_exact += 1

            tracker.check(
                "source_coherence",
                oob_box == 0 and neg_frp == 0,
                code="thermal_oob_or_invalid_frp",
                summary=f"FIRMS thermal rows have {oob_box} out-of-viewport and {neg_frp} negative-FRP entries.",
                evidence={"outOfViewport": oob_box, "negativeFrp": neg_frp},
            )
            tracker.check(
                "dates_intervals",
                oob_date == 0,
                code="thermal_outside_calendar_window",
                summary=f"{oob_date} FIRMS thermal row(s) fall outside UTC calendar dates {d0}..{d1}.",
                evidence={"outOfDateWindow": oob_date},
            )
            if before_exact > 0 or after_exact > 0:
                tracker.emit(
                    "expected_phenomenon",
                    "dates_intervals",
                    "thermal_boundary_day_windowing",
                    (
                        f"{before_exact} thermal row(s) precede exact start time and {after_exact} "
                        f"follow exact end time on the boundary UTC calendar date(s) ({d0}..{d1}). "
                        "FIRMS extracts cover full UTC calendar days and viewport bounds without "
                        "attributing detections to a specific fire."
                    ),
                    evidence={
                        "beforeExactStart": before_exact,
                        "afterExactEnd": after_exact,
                        "totalThermal": len(thermal),
                    },
                )
            if footprint_proj is not None:
                tx, ty = TO_NATIVE[source].transform(lons, lats)
                buf_1km = footprint_proj.buffer(1000.0)
                in_fp = int(sh.contains_xy(footprint_proj, tx, ty).sum())
                in_1km = int(sh.contains_xy(buf_1km, tx, ty).sum())
                context_metrics["thermalInFootprint"] = in_fp
                context_metrics["thermalWithin1km"] = in_1km
                context_metrics["thermalWithin1kmPct"] = round(100.0 * in_1km / len(thermal), 2)

    return _finalize_euro(row, tracker, step_audits, context_metrics)


def _finalize_euro(
    row: dict[str, Any],
    tracker: DomainTracker,
    step_audits: list[dict[str, Any]],
    context_metrics: dict[str, Any],
) -> dict[str, Any]:
    counts = classification_counts(tracker.signals)
    return {
        "schemaVersion": SCHEMA_VERSION,
        "collection": "euro-atlas",
        "source": row["source"],
        "recordId": row["id"],
        "name": row["name"],
        "country": row["country"],
        "start": row["start"],
        "end": row["end"],
        "stepsAudited": len(step_audits),
        "finalHa": row["ha"],
        "reportedHa": row.get("reportedHa"),
        "footprintHa": row.get("footprintHa"),
        "status": record_status(tracker.signals),
        "totals": {**tracker.totals(), **counts},
        "disclaimer": NON_ADJUDICATION_STATEMENT,
        "domains": [d.to_dict() for d in tracker.domain_summaries()],
        "contextMetrics": context_metrics,
        "signals": [s.to_dict() for s in tracker.signals],
        "steps": step_audits,
    }


def audit_euro_corpus(
    euro_dir: Path,
    lab_dir: Path,
    *,
    context_dir: Path | None = None,
    record_ids: set[str] | None = None,
) -> tuple[list[dict[str, Any]], list[dict[str, Any]]]:
    """Audit all (or selected) European reconstructions plus corpus-level cross-record invariants.

    Returns (record_reports, corpus_signals).
    """
    euro_index = load_json(euro_dir / "index.json")
    lab_index = load_json(lab_dir / "index.json")
    corpus_tracker = DomainTracker()

    euro_ids = [r["id"] for r in euro_index]
    corpus_tracker.check(
        "source_coherence",
        len(euro_ids) == len(set(euro_ids)),
        code="duplicate_euro_ids",
        summary="euro-atlas/index.json contains duplicate record IDs.",
    )
    corpus_tracker.check(
        "source_coherence",
        set(euro_ids) == set(lab_index.keys()),
        code="euro_vs_lab_index_id_mismatch",
        summary="Record ID sets in euro-atlas/index.json and lab/index.json differ.",
        evidence={
            "euroOnly": sorted(set(euro_ids) - set(lab_index.keys())),
            "labOnly": sorted(set(lab_index.keys()) - set(euro_ids)),
        },
    )

    # Verify reciprocity of 'related' cross-collection overlap links across the full index.
    by_id = {r["id"]: r for r in euro_index}
    asymmetric = []
    for r in euro_index:
        for other in r.get("related", []):
            if other not in by_id or r["id"] not in by_id[other].get("related", []):
                asymmetric.append([r["id"], other])
    corpus_tracker.check(
        "source_coherence",
        len(asymmetric) == 0,
        code="asymmetric_related_links",
        summary=f"Found {len(asymmetric)} non-reciprocal 'related' link(s) in euro-atlas/index.json.",
        evidence={"asymmetric": asymmetric},
    )

    reports: list[dict[str, Any]] = []
    for row in sorted(euro_index, key=lambda r: r["id"]):
        if record_ids is not None and row["id"] not in record_ids:
            continue
        reports.append(
            audit_euro_record(
                row,
                euro_dir,
                lab_dir,
                lab_flags=lab_index.get(row["id"]),
                context_dir=context_dir,
            )
        )
    return reports, [s.to_dict() for s in corpus_tracker.signals]
