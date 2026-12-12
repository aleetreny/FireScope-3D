"""Independent offline step-by-step auditor for the 28 California GOFER reconstructions (20,302 hourly extents)."""

from __future__ import annotations

import math
from datetime import date, datetime
from pathlib import Path
from typing import Any

import numpy as np
from pyproj import Geod

from .io_utils import (
    load_binary_u32,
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

GEOD = Geod(ellps="WGS84")


def _cell_area_ha_grid(bbox: list[float], width: int) -> tuple[np.ndarray, float, float]:
    """Compute exact WGS84 ellipsoidal area (ha) for each cell of the width x width lon/lat grid."""
    w, s, e, n = bbox
    dlat = (n - s) / width
    dlon = (e - w) / width
    row_ha = np.empty(width, dtype=float)
    for r in range(width):
        lat_top = n - r * dlat
        lat_bot = n - (r + 1) * dlat
        area_m2, _ = GEOD.polygon_area_perimeter(
            [w, w + dlon, w + dlon, w],
            [lat_bot, lat_bot, lat_top, lat_top],
        )
        row_ha[r] = abs(float(area_m2)) / 10000.0
    mid_lat = 0.5 * (s + n)
    dx_km = 111.320 * math.cos(math.radians(mid_lat)) * dlon
    dy_km = 111.195 * dlat
    grid = np.broadcast_to(row_ha[:, None], (width, width)).ravel().copy()
    return grid, dx_km, dy_km


def audit_gofer_record(
    row: dict[str, Any],
    gofer_dir: Path,
    *,
    include_all_steps: bool = False,
) -> dict[str, Any]:
    """Perform a complete independent offline audit of one California GOFER sequence."""
    rid = row["id"]
    folder = gofer_dir / rid
    tracker = DomainTracker()

    # Verify required asset presence (supports plain and .gz transparently).
    steps_path = resolve_asset(folder / "steps.json")
    changes_path = resolve_asset(folder / "changes.bin")
    terrain_path = resolve_asset(folder / "terrain.json")
    height_path = resolve_asset(folder / "height.png")
    weather_path = resolve_asset(folder / "weather.json")
    before_path = resolve_asset(folder / "before.json")
    surface_path = resolve_asset(folder / "surface.jpg")
    thermal_path = resolve_asset(folder / "thermal.json")

    required_ok = all(
        p is not None
        for p in (
            steps_path,
            changes_path,
            terrain_path,
            height_path,
            weather_path,
            before_path,
            surface_path,
            thermal_path,
        )
    )
    if not tracker.check(
        "source_coherence",
        required_ok,
        code="gofer_missing_required_assets",
        summary="One or more required GOFER assets are missing.",
        evidence={
            "present": {
                "steps.json": steps_path is not None,
                "changes.bin": changes_path is not None,
                "terrain.json": terrain_path is not None,
                "height.png": height_path is not None,
                "weather.json": weather_path is not None,
                "before.json": before_path is not None,
                "surface.jpg": surface_path is not None,
                "thermal.json(.gz)": thermal_path is not None,
            }
        },
    ):
        return _finalize_gofer(row, tracker, {}, [], [], {})

    steps = load_json(folder / "steps.json")
    changes = load_binary_u32(folder / "changes.bin")
    terrain = load_json(folder / "terrain.json")
    weather = load_json(folder / "weather.json")
    before = load_json(folder / "before.json")
    thermal_doc = load_json(folder / "thermal.json")

    # Geometry / bbox / metadata coherence.
    width = int(row.get("width", 0))
    bbox = row.get("bbox", [])
    tracker.check(
        "geometry",
        width == 512 and len(bbox) == 4 and bbox[0] < bbox[2] and bbox[1] < bbox[3],
        code="gofer_invalid_grid_or_bbox",
        summary=f"Invalid grid width ({width}) or bbox ({bbox}).",
    )
    w, s, e, n = bbox
    tracker.check(
        "geometry",
        -125.5 < w < e < -113.5 and 32.0 < s < n < 43.0,
        code="gofer_bbox_out_of_california",
        summary=f"GOFER bbox {bbox} falls outside expected California bounds.",
    )
    mid_lon = round((w + e) / 2.0, 6)
    mid_lat = round((s + n) / 2.0, 6)
    tracker.check(
        "geometry",
        abs(mid_lon - row["lon"]) <= 1e-4 and abs(mid_lat - row["lat"]) <= 1e-4,
        code="gofer_center_mismatch",
        summary="Index lat/lon does not match bbox midpoint.",
        evidence={"index": [row["lon"], row["lat"]], "midpoint": [mid_lon, mid_lat]},
    )

    # Index step count, start, end, final ha alignment.
    tracker.check(
        "dates_intervals",
        len(steps) == row["steps"] and len(steps) > 0,
        code="gofer_step_count_mismatch",
        summary=f"Index declares {row['steps']} steps but steps.json has {len(steps)}.",
    )
    if steps:
        tracker.check(
            "dates_intervals",
            row["start"] == steps[0]["time"] and row["end"] == steps[-1]["time"],
            code="gofer_index_time_bounds_mismatch",
            summary="Index start/end timestamps do not match first/last steps.json entries.",
        )
        tracker.check(
            "areas",
            row["ha"] == steps[-1]["ha"],
            code="gofer_index_final_ha_mismatch",
            summary="Index final ha does not match final step ha.",
        )

    # Weather grid checks.
    w_rows = weather.get("rows", [])
    w_start_dt = parse_utc(weather["start"]) if weather.get("start") else None
    w_null_hours = sum(1 for wr in w_rows if any(v is None for v in wr))
    tracker.check(
        "coverage_gaps",
        bool(row.get("weather")) and bool(w_rows) and w_start_dt is not None and w_null_hours == 0,
        code="gofer_weather_incomplete",
        summary=f"GOFER weather.json is missing, empty, or contains {w_null_hours} null-value hour(s).",
        evidence={"weatherRows": len(w_rows), "nullHours": w_null_hours},
    )

    # Precompute exact ellipsoidal cell area grid.
    cell_area_grid, dx_km, dy_km = _cell_area_ha_grid(bbox, width)
    total_cells = width * width
    mask = np.zeros(total_cells, dtype=bool)
    cursor = 0
    raster_ha = 0.0

    # Counters & accumulators across all hourly steps.
    non_monotonic_times = 0
    non_1h_gaps: list[dict[str, Any]] = []
    outside_weather_steps = 0
    bad_flip_sort = 0
    oob_flips = 0
    truncated_changes = 0
    departed_mismatches = 0
    cells_mismatches = 0
    non_pos_ha = 0
    zero_cells = 0
    iso_violations = 0
    ha_decreases: list[dict[str, Any]] = []
    departed_events: list[dict[str, Any]] = []
    subpixel_delta_frames = 0
    flips_without_ha_change = 0
    perim_decrease_frames = 0
    early_quant_frames: list[dict[str, Any]] = []
    large_area_mismatch_frames: list[dict[str, Any]] = []
    static_hours = 0
    cur_plateau = 0
    longest_plateau = 0
    max_hourly_delta_ha = 0.0
    max_hourly_step: dict[str, Any] | None = None

    prev_dt: datetime | None = None
    prev_ha: float | None = None
    prev_perim: float | None = None
    all_step_records: list[dict[str, Any]] = []
    notable_steps: list[dict[str, Any]] = []
    step_slices: list[tuple[int, int]] = []

    for i, st in enumerate(steps):
        t_str = st["time"]
        dt = parse_utc(t_str)
        dt_h: float | None = None
        if prev_dt is not None:
            dt_h = (dt - prev_dt).total_seconds() / 3600.0
            if dt_h <= 0:
                non_monotonic_times += 1
            elif abs(dt_h - 1.0) > 1e-6:
                non_1h_gaps.append(
                    {
                        "stepIndex": i,
                        "prevTime": steps[i - 1]["time"],
                        "time": t_str,
                        "intervalH": round(dt_h, 4),
                    }
                )

        if w_start_dt is not None:
            wh = int((dt - w_start_dt).total_seconds() // 3600)
            if wh < 0 or wh >= len(w_rows):
                outside_weather_steps += 1

        cnt = int(st["count"])
        flips = changes[cursor : cursor + cnt]
        step_slices.append((cursor, cursor + cnt))
        cursor += cnt

        if len(flips) != cnt:
            truncated_changes += 1
            continue
        if cnt > 1 and not bool(np.all(flips[1:] > flips[:-1])):
            bad_flip_sort += 1
        if cnt > 0 and int(flips[-1]) >= total_cells:
            oob_flips += 1
            continue

        # Incremental XOR & exact ellipsoidal area update.
        was_on = mask[flips]
        lost = int(was_on.sum())
        if lost != int(st["departed"]):
            departed_mismatches += 1
        if cnt > 0:
            added_idx = flips[~was_on]
            removed_idx = flips[was_on]
            if len(added_idx):
                raster_ha += float(cell_area_grid[added_idx].sum())
            if len(removed_idx):
                raster_ha -= float(cell_area_grid[removed_idx].sum())
            mask[flips] ^= True

        cur_cells = int(mask.sum())
        if cur_cells != int(st["cells"]):
            cells_mismatches += 1
        if cur_cells == 0:
            zero_cells += 1

        ha = float(st["ha"])
        perim = float(st["perimeterKm"])
        if not math.isfinite(ha) or ha <= 0:
            non_pos_ha += 1
        if ha > 0:
            min_perim = math.sqrt(4.0 * math.pi * (ha / 100.0))
            if perim < min_perim * 0.98 or perim <= 0:
                iso_violations += 1
            rel_area = abs(raster_ha - ha) / ha
            if rel_area > 0.10:
                if cur_cells < 200 or ha < 150.0:
                    early_quant_frames.append(
                        {
                            "stepIndex": i,
                            "time": t_str,
                            "ha": ha,
                            "rasterHa": round(raster_ha, 2),
                            "cells": cur_cells,
                            "relDiffPct": round(rel_area * 100, 2),
                        }
                    )
                else:
                    large_area_mismatch_frames.append(
                        {
                            "stepIndex": i,
                            "time": t_str,
                            "ha": ha,
                            "rasterHa": round(raster_ha, 2),
                            "cells": cur_cells,
                            "relDiffPct": round(rel_area * 100, 2),
                        }
                    )

        delta_ha: float | None = None
        if prev_ha is not None:
            delta_ha = round(ha - prev_ha, 4)
            if delta_ha < -1e-6:
                ha_decreases.append(
                    {"stepIndex": i, "time": t_str, "prevHa": prev_ha, "ha": ha, "deltaHa": delta_ha}
                )
            if delta_ha > max_hourly_delta_ha:
                max_hourly_delta_ha = delta_ha
                max_hourly_step = {"stepIndex": i, "time": t_str, "deltaHa": delta_ha, "ha": ha}
            if cnt == 0 and abs(delta_ha) > 1e-6:
                subpixel_delta_frames += 1
            elif cnt > 0 and abs(delta_ha) <= 1e-6:
                flips_without_ha_change += 1
            if cnt == 0 and abs(delta_ha) <= 1e-6:
                static_hours += 1
                cur_plateau += 1
                if cur_plateau > longest_plateau:
                    longest_plateau = cur_plateau
            else:
                cur_plateau = 0

        if prev_perim is not None and perim < prev_perim - 1e-6:
            perim_decrease_frames += 1

        if lost > 0:
            ev = {
                "stepIndex": i,
                "time": t_str,
                "departedCells": lost,
                "totalFlips": cnt,
                "cells": cur_cells,
                "prevHa": prev_ha,
                "ha": ha,
            }
            departed_events.append(ev)
            notable_steps.append({"reason": "departed_cells", **ev})

        if include_all_steps:
            all_step_records.append(
                {
                    "stepIndex": i,
                    "time": t_str,
                    "ha": ha,
                    "deltaHa": delta_ha,
                    "rasterHa": round(raster_ha, 3),
                    "perimeterKm": perim,
                    "cells": cur_cells,
                    "count": cnt,
                    "departed": lost,
                }
            )

        prev_dt, prev_ha, prev_perim = dt, ha, perim

    # Verify exact changes.bin consumption and full reverse XOR reversibility.
    tracker.check(
        "surface_changes_contour",
        cursor == len(changes) and truncated_changes == 0,
        code="gofer_changes_length_mismatch",
        summary=f"changes.bin consumed {cursor} of {len(changes)} uint32 entries (truncated={truncated_changes}).",
        evidence={"consumed": cursor, "total": len(changes), "truncatedSteps": truncated_changes},
    )
    tracker.check(
        "surface_changes_contour",
        bad_flip_sort == 0 and oob_flips == 0,
        code="gofer_invalid_flip_indices",
        summary=f"Found {bad_flip_sort} unsorted flip lists and {oob_flips} out-of-bounds flip lists.",
    )
    tracker.check(
        "surface_changes_contour",
        departed_mismatches == 0 and cells_mismatches == 0,
        code="gofer_replay_count_mismatch",
        summary=f"Replay mismatches: departed={departed_mismatches}, cells={cells_mismatches}.",
        evidence={"departedMismatches": departed_mismatches, "cellsMismatches": cells_mismatches},
    )

    # Full backward XOR reversibility verification.
    rev_mask = mask.copy()
    for a, b in reversed(step_slices):
        rev_mask[changes[a:b]] ^= True
    reversibility_ok = not bool(rev_mask.any())
    tracker.check(
        "surface_changes_contour",
        reversibility_ok,
        code="gofer_not_reversible",
        summary="Applying changes.bin in reverse did not restore an empty zero bitmap.",
    )

    # Dates & weather checks across the full series.
    tracker.check(
        "dates_intervals",
        non_monotonic_times == 0,
        code="gofer_non_monotonic_time",
        summary=f"Found {non_monotonic_times} non-increasing timestamp transition(s).",
    )
    tracker.check(
        "dates_intervals",
        len(non_1h_gaps) == 0,
        code="gofer_non_hourly_interval",
        summary=f"Found {len(non_1h_gaps)} non-1-hour interval(s) in the hourly sequence.",
        evidence={"gaps": non_1h_gaps[:10]},
    )
    tracker.check(
        "coverage_gaps",
        outside_weather_steps == 0,
        code="gofer_steps_outside_weather",
        summary=f"{outside_weather_steps} hourly frame(s) fall outside weather.json coverage.",
    )

    # Area & isoperimetric checks across all steps + final mask accuracy.
    final_raster_ha = float(cell_area_grid[mask].sum())
    final_ha = float(steps[-1]["ha"])
    final_rel_diff = abs(final_raster_ha - final_ha) / final_ha if final_ha > 0 else 1.0
    tracker.check(
        "areas",
        non_pos_ha == 0 and zero_cells == 0,
        code="gofer_zero_area_or_cells",
        summary=f"Found {non_pos_ha} non-positive ha frame(s) and {zero_cells} empty-mask frame(s).",
    )
    tracker.check(
        "areas",
        len(large_area_mismatch_frames) == 0 and final_rel_diff <= 0.02,
        code="gofer_raster_vs_reported_area_mismatch",
        summary=(
            f"Rasterized area diverges from reported ha on large extents "
            f"(large_frames={len(large_area_mismatch_frames)}, final_diff={final_rel_diff * 100:.2f}%)."
        ),
        evidence={
            "finalHa": final_ha,
            "finalRasterHa": round(final_raster_ha, 2),
            "finalRelDiffPct": round(final_rel_diff * 100, 3),
            "largeMismatchFrames": large_area_mismatch_frames[:5],
        },
    )
    tracker.check(
        "surface_changes_contour",
        iso_violations == 0,
        code="gofer_isoperimetric_violation",
        summary=f"{iso_violations} frame(s) violate the isoperimetric bound P >= sqrt(4*pi*A).",
    )

    # Final mask border-clipping and raster boundary perimeter check.
    mask_2d = mask.reshape((width, width))
    touches_edge = bool(
        mask_2d[0, :].any() or mask_2d[-1, :].any() or mask_2d[:, 0].any() or mask_2d[:, -1].any()
    )
    tracker.check(
        "geometry",
        not touches_edge,
        code="gofer_mask_touches_bbox_edge",
        summary="Final 512x512 mask touches the viewport boundary, indicating potential extent clipping.",
    )
    pad = np.pad(mask_2d, 1, constant_values=False)
    h_edges = int((pad[1:, 1:-1] ^ pad[:-1, 1:-1]).sum())
    v_edges = int((pad[1:-1, 1:] ^ pad[1:-1, :-1]).sum())
    grid_perim_km = h_edges * dx_km + v_edges * dy_km
    final_perim_km = float(steps[-1]["perimeterKm"])
    perim_ratio = grid_perim_km / final_perim_km if final_perim_km > 0 else 0.0
    tracker.check(
        "surface_changes_contour",
        0.7 <= perim_ratio <= 2.5,
        code="gofer_perimeter_vs_mask_inconsistent",
        summary=(
            f"Final raster boundary length ({grid_perim_km:.1f} km) vs reported perimeterKm "
            f"({final_perim_km:.1f} km) ratio {perim_ratio:.2f} is outside [0.7, 2.5]."
        ),
        evidence={
            "gridPerimeterKm": round(grid_perim_km, 2),
            "reportedPerimeterKm": final_perim_km,
            "ratio": round(perim_ratio, 3),
        },
    )

    # Emit classified non-error signals (source_review, coverage_difference, expected_phenomenon).
    if ha_decreases:
        tracker.emit(
            "source_review",
            "surface_changes_contour",
            "gofer_reported_area_decrease",
            f"Reported ha decreased on {len(ha_decreases)} hourly frame(s).",
            evidence={"count": len(ha_decreases), "examples": ha_decreases[:5]},
        )
    for ev in departed_events:
        tracker.emit(
            "source_review",
            "surface_changes_contour",
            "gofer_departed_cells",
            (
                f"Step {ev['stepIndex']} ({ev['time']}) has {ev['departedCells']} disappearing "
                f"sampled cell(s) while net mapped area moved from {ev['prevHa']} ha to {ev['ha']} ha."
            ),
            step_index=ev["stepIndex"],
            timestamp=ev["time"],
            evidence=ev,
        )
    if early_quant_frames:
        tracker.emit(
            "expected_phenomenon",
            "areas",
            "gofer_early_raster_quantization",
            (
                f"{len(early_quant_frames)} early small-extent frame(s) differ by >10% between "
                f"source ha and the 512x512 playback grid (pixel ~{dx_km * 1000:.0f}x{dy_km * 1000:.0f} m); "
                f"final-frame difference is {final_rel_diff * 100:.2f}%."
            ),
            evidence={"frameCount": len(early_quant_frames), "examples": early_quant_frames[:5]},
        )
    if subpixel_delta_frames > 0:
        tracker.emit(
            "expected_phenomenon",
            "surface_changes_contour",
            "gofer_subpixel_area_increments",
            (
                f"{subpixel_delta_frames} hourly frame(s) record a positive source ha increment "
                "with zero 512x512 cell flips (sub-pixel growth below playback grid granularity)."
            ),
            evidence={"frameCount": subpixel_delta_frames},
        )
    if flips_without_ha_change > 0:
        tracker.emit(
            "source_review",
            "surface_changes_contour",
            "gofer_flips_without_ha_change",
            f"{flips_without_ha_change} frame(s) flip raster cells while reported ha is unchanged.",
            evidence={"frameCount": flips_without_ha_change},
        )
    if perim_decrease_frames > 0:
        tracker.emit(
            "expected_phenomenon",
            "surface_changes_contour",
            "gofer_perimeter_reduction_on_merge",
            (
                f"Reported perimeterKm decreases on {perim_decrease_frames} hourly frame(s) while "
                "cumulative area is non-decreasing (expected when lobes merge or unburned pockets close)."
            ),
            evidence={"frameCount": perim_decrease_frames},
        )
    if longest_plateau >= 24:
        tracker.emit(
            "coverage_difference",
            "coverage_gaps",
            "gofer_extended_static_plateau",
            (
                f"Sequence contains {static_hours} static hour(s) with no mapped change "
                f"(longest uninterrupted plateau: {longest_plateau} h)."
            ),
            evidence={"staticHours": static_hours, "longestPlateauHours": longest_plateau},
        )

    # Terrain PNG vs terrain.json.
    h_arr, h_mode, _ = load_image_array(height_path)
    h_ok = h_arr.shape == (257, 257, 3) and h_mode == "RGB"
    tracker.check(
        "geometry",
        h_ok,
        code="gofer_height_png_invalid",
        summary=f"height.png has shape {h_arr.shape} mode {h_mode} (expected 257x257 RGB).",
    )
    if h_ok:
        elev = (
            h_arr[:, :, 0].astype(float) * 256.0
            + h_arr[:, :, 1].astype(float)
            + h_arr[:, :, 2].astype(float) / 256.0
            - 32768.0
        )
        tracker.check(
            "source_coherence",
            abs(float(elev.min()) - float(terrain["minM"])) <= 2.0
            and abs(float(elev.max()) - float(terrain["maxM"])) <= 2.0,
            code="gofer_terrain_mismatch",
            summary="Decoded height.png min/max elevation disagrees with terrain.json.",
            evidence={
                "pngMinMax": [round(float(elev.min()), 1), round(float(elev.max()), 1)],
                "jsonMinMax": [terrain["minM"], terrain["maxM"]],
            },
        )

    # Pre-fire imagery checks.
    bdates = before.get("dates") or ([before["date"]] if "date" in before else [])
    tracker.check(
        "dates_intervals",
        bool(bdates) and max(bdates) < row["start"][:10],
        code="gofer_before_imagery_not_preceding",
        summary=f"Pre-fire imagery date(s) {bdates} do not strictly precede start {row['start'][:10]}.",
    )
    b_sep = (
        (date.fromisoformat(row["start"][:10]) - date.fromisoformat(max(bdates))).days
        if bdates
        else None
    )
    if before.get("dates") and len(before["dates"]) > 1:
        tracker.emit(
            "coverage_difference",
            "coverage_gaps",
            "gofer_multidate_before_composite",
            f"Pre-fire reference image composites {len(before['dates'])} dates ({min(bdates)}..{max(bdates)}).",
            evidence={"dates": sorted(set(bdates)), "source": before.get("source")},
        )
    tracker.check(
        "coverage_gaps",
        before.get("coverage", 0) >= 0.98,
        code="gofer_before_imagery_low_coverage",
        summary=f"GOFER before imagery coverage ({before.get('coverage')}) is below 0.98.",
    )
    surf_ok = False
    try:
        smode, (sw, sh_px) = verify_image_metadata(surface_path)
        surf_ok = smode == "RGB" and sw == sh_px and sw > 0
    except Exception:
        surf_ok = False
    tracker.check(
        "source_coherence",
        surf_ok,
        code="gofer_surface_jpg_invalid",
        summary="surface.jpg failed RGB square image verification.",
    )

    # Thermal checks (supports plain .json and .json.gz transparently).
    th_rows = thermal_doc.get("thermal", [])
    th_sources = thermal_doc.get("sources", [])
    tracker.check(
        "source_coherence",
        len(th_sources) >= 3 and th_rows == sorted(th_rows),
        code="gofer_thermal_sources_or_order_invalid",
        summary=f"GOFER thermal has {len(th_sources)} source(s) (expected >=3) or unsorted rows.",
    )
    d0, d1 = row["start"][:10], row["end"][:10]
    s0, s1 = row["start"], row["end"]
    th_oob = 0
    th_oot = 0
    th_neg_frp = 0
    th_before_exact = 0
    th_after_exact = 0
    in_mask_count = 0
    if th_rows:
        lons = np.empty(len(th_rows), dtype=float)
        lats = np.empty(len(th_rows), dtype=float)
        for ti, rec in enumerate(th_rows):
            t_tm, t_lon, t_lat, t_frp = rec[0], float(rec[1]), float(rec[2]), float(rec[3])
            lons[ti] = t_lon
            lats[ti] = t_lat
            if not (w <= t_lon <= e and s <= t_lat <= n):
                th_oob += 1
            if not (d0 <= t_tm[:10] <= d1):
                th_oot += 1
            if not math.isfinite(t_frp) or t_frp < 0:
                th_neg_frp += 1
            if t_tm < s0:
                th_before_exact += 1
            elif t_tm > s1:
                th_after_exact += 1
        cols = np.clip(((lons - w) / (e - w) * width).astype(int), 0, width - 1)
        rows_idx = np.clip(((n - lats) / (n - s) * width).astype(int), 0, width - 1)
        in_mask_count = int(mask_2d[rows_idx, cols].sum())

    tracker.check(
        "source_coherence",
        th_oob == 0 and th_neg_frp == 0,
        code="gofer_thermal_oob_or_invalid_frp",
        summary=f"GOFER thermal has {th_oob} out-of-bbox and {th_neg_frp} negative-FRP row(s).",
    )
    tracker.check(
        "dates_intervals",
        th_oot == 0,
        code="gofer_thermal_outside_calendar_window",
        summary=f"{th_oot} GOFER thermal row(s) fall outside UTC calendar dates {d0}..{d1}.",
    )
    if th_before_exact > 0 or th_after_exact > 0:
        tracker.emit(
            "expected_phenomenon",
            "dates_intervals",
            "thermal_boundary_day_windowing",
            (
                f"{th_before_exact} thermal row(s) precede exact start time and {th_after_exact} "
                f"follow exact end time on boundary UTC calendar date(s) ({d0}..{d1}). "
                "FIRMS extracts cover full UTC calendar days and viewport bounds without "
                "attributing detections to a specific fire."
            ),
            evidence={
                "beforeExactStart": th_before_exact,
                "afterExactEnd": th_after_exact,
                "totalThermal": len(th_rows),
            },
        )

    # Assemble summary metrics & notable steps.
    first_notable = {
        "reason": "first_step",
        "stepIndex": 0,
        "time": steps[0]["time"],
        "ha": steps[0]["ha"],
        "cells": steps[0]["cells"],
        "perimeterKm": steps[0]["perimeterKm"],
    }
    last_notable = {
        "reason": "final_step",
        "stepIndex": len(steps) - 1,
        "time": steps[-1]["time"],
        "ha": final_ha,
        "rasterHa": round(final_raster_ha, 2),
        "cells": steps[-1]["cells"],
        "perimeterKm": final_perim_km,
    }
    notable_full = [first_notable]
    if max_hourly_step is not None:
        notable_full.append({"reason": "max_hourly_growth", **max_hourly_step})
    notable_full.extend(notable_steps)
    notable_full.append(last_notable)

    step_summary = {
        "hourlySteps": len(steps),
        "expectedDurationHours": len(steps) - 1,
        "cellSizeM": [round(dx_km * 1000.0, 1), round(dy_km * 1000.0, 1)],
        "finalHa": final_ha,
        "finalRasterHa": round(final_raster_ha, 2),
        "finalAreaRelDiffPct": round(final_rel_diff * 100.0, 4),
        "finalCells": int(steps[-1]["cells"]),
        "finalPerimeterKm": final_perim_km,
        "finalGridPerimeterKm": round(grid_perim_km, 2),
        "gridToReportedPerimeterRatio": round(perim_ratio, 3),
        "totalFlips": int(len(changes)),
        "reversibilityVerified": reversibility_ok,
        "maxHourlyDeltaHa": max_hourly_delta_ha,
        "staticHours": static_hours,
        "longestPlateauHours": longest_plateau,
        "subpixelDeltaFrames": subpixel_delta_frames,
        "departedFrames": len(departed_events),
        "perimeterDecreaseFrames": perim_decrease_frames,
    }
    context_metrics = {
        "beforeImagerySource": before.get("source"),
        "beforeImageryLatestDate": max(bdates) if bdates else None,
        "beforeImagerySepDays": b_sep,
        "weatherHours": len(w_rows),
        "thermalCount": len(th_rows),
        "thermalInFinalMask": in_mask_count,
        "thermalInFinalMaskPct": round(100.0 * in_mask_count / len(th_rows), 2) if th_rows else None,
        "thermalAssetGzipped": thermal_path is not None and thermal_path.suffix == ".gz",
    }
    return _finalize_gofer(row, tracker, step_summary, notable_full, all_step_records, context_metrics)


def _finalize_gofer(
    row: dict[str, Any],
    tracker: DomainTracker,
    step_summary: dict[str, Any],
    notable_steps: list[dict[str, Any]],
    all_step_records: list[dict[str, Any]],
    context_metrics: dict[str, Any],
) -> dict[str, Any]:
    counts = classification_counts(tracker.signals)
    payload: dict[str, Any] = {
        "schemaVersion": SCHEMA_VERSION,
        "collection": "gofer",
        "source": row["source"],
        "recordId": row["id"],
        "name": row["name"],
        "country": row["country"],
        "start": row["start"],
        "end": row["end"],
        "stepsAudited": step_summary.get("hourlySteps", 0),
        "finalHa": row["ha"],
        "status": record_status(tracker.signals),
        "totals": {**tracker.totals(), **counts},
        "disclaimer": NON_ADJUDICATION_STATEMENT,
        "domains": [d.to_dict() for d in tracker.domain_summaries()],
        "stepSummary": step_summary,
        "contextMetrics": context_metrics,
        "signals": [s.to_dict() for s in tracker.signals],
        "notableSteps": notable_steps,
    }
    if all_step_records:
        payload["steps"] = all_step_records
    return payload


def audit_gofer_corpus(
    lab_dir: Path,
    *,
    record_ids: set[str] | None = None,
    include_all_steps: bool = False,
) -> tuple[list[dict[str, Any]], list[dict[str, Any]]]:
    """Audit all (or selected) California GOFER reconstructions plus corpus-level checks."""
    gofer_dir = lab_dir / "gofer"
    index_doc = load_json(gofer_dir / "index.json")
    records = index_doc.get("records", [])
    corpus_tracker = DomainTracker()

    ids = [r["id"] for r in records]
    corpus_tracker.check(
        "source_coherence",
        len(ids) == len(set(ids)),
        code="duplicate_gofer_ids",
        summary="gofer/index.json contains duplicate record IDs.",
    )

    reports: list[dict[str, Any]] = []
    for row in sorted(records, key=lambda r: r["id"]):
        if record_ids is not None and row["id"] not in record_ids:
            continue
        reports.append(audit_gofer_record(row, gofer_dir, include_all_steps=include_all_steps))
    return reports, [s.to_dict() for s in corpus_tracker.signals]
