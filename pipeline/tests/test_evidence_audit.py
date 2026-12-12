"""Offline test suite for the independent reproducible evidence auditor."""

from __future__ import annotations

import gzip
import json
import shutil
from pathlib import Path

import numpy as np
import pytest
from PIL import Image

from pipeline.evidence_audit import SCHEMA_VERSION, run_audit
from pipeline.evidence_audit.euro import audit_euro_record
from pipeline.evidence_audit.gofer import audit_gofer_record
from pipeline.evidence_audit.io_utils import load_binary_u32, load_json, sha256_file
from pipeline.evidence_audit.taxonomy import CLASSIFICATIONS, NON_ADJUDICATION_STATEMENT

REPO_ROOT = Path(__file__).resolve().parents[2]
EURO_DIR = REPO_ROOT / "data/processed/euro-atlas"
CTX_DIR = REPO_ROOT / "data/processed/context"
STAGE_LAB_DIR = REPO_ROOT / "data/cache/lab/stage"
FE_LAB_DIR = REPO_ROOT / "frontend/public/atlas/lab"
AUDIT_OUT_DIR = REPO_ROOT / "data/cache/evidence-audit"


def _write_json(path: Path, payload: object, *, gz: bool = False) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    raw = json.dumps(payload).encode("utf-8")
    path.write_bytes(gzip.compress(raw) if gz else raw)


def test_transparent_gzip_loading(tmp_path: Path) -> None:
    payload = {"ok": True, "values": [1, 2, 3]}
    plain = tmp_path / "plain.json"
    _write_json(plain, payload, gz=False)
    assert load_json(plain) == payload

    # .gz suffix resolved transparently when asking for base .json path.
    gz_named = tmp_path / "compressed.json.gz"
    _write_json(gz_named, payload, gz=True)
    assert load_json(tmp_path / "compressed.json") == payload

    # Gzip magic bytes stored without .gz suffix.
    gz_raw = tmp_path / "magic.json"
    _write_json(gz_raw, payload, gz=True)
    assert load_json(gz_raw) == payload

    # Binary uint32 plain & gzipped.
    arr = np.array([0, 5, 17, 1024], dtype="<u4")
    bin_gz = tmp_path / "changes.bin.gz"
    bin_gz.write_bytes(gzip.compress(arr.tobytes()))
    loaded = load_binary_u32(tmp_path / "changes.bin")
    assert np.array_equal(loaded, arr)


def _clone_euro_case(tmp_path: Path, rid: str) -> tuple[dict, Path, Path, Path, dict]:
    euro_idx = load_json(EURO_DIR / "index.json")
    lab_idx = load_json(STAGE_LAB_DIR / "index.json")
    row = dict(next(r for r in euro_idx if r["id"] == rid))

    e_dir = tmp_path / "euro"
    l_dir = tmp_path / "lab"
    c_dir = tmp_path / "context"
    (e_dir / "cases").mkdir(parents=True)
    (l_dir / rid).mkdir(parents=True)
    c_dir.mkdir(parents=True)

    shutil.copy2(EURO_DIR / row["file"], e_dir / row["file"])
    for item in (STAGE_LAB_DIR / rid).iterdir():
        if item.is_file():
            shutil.copy2(item, l_dir / rid / item.name)
    for ext in (".json", ".png"):
        src = CTX_DIR / f"{rid}{ext}"
        if src.exists():
            shutil.copy2(src, c_dir / src.name)
    return row, e_dir, l_dir, c_dir, dict(lab_idx[rid])


@pytest.mark.skipif(not STAGE_LAB_DIR.exists(), reason="release not staged, see Tests workflow")
def test_synthetic_euro_genuine_errors_detected(tmp_path: Path) -> None:
    row, e_dir, l_dir, c_dir, flags = _clone_euro_case(tmp_path, "medeu-11063")

    # Baseline clone must have zero genuine errors.
    clean = audit_euro_record(row, e_dir, l_dir, lab_flags=flags, context_dir=c_dir)
    assert clean["status"] == "clean"
    assert clean["totals"]["genuine_error"] == 0

    # Inject multiple mechanical faults across domains.
    case_path = e_dir / row["file"]
    case = load_json(case_path)
    # 1. Unclose ring on step 0 (geometry error).
    case["steps"][0]["rings"][0] = case["steps"][0]["rings"][0][:-1]
    # 2. Break timestamp monotonicity if >=2 steps (dates_intervals error).
    if len(case["steps"]) >= 2:
        case["steps"][1]["time"] = case["steps"][0]["time"]
    # 3. Corrupt area well outside 1.2% tolerance (areas error).
    case["steps"][-1]["ha"] = round(case["steps"][-1]["ha"] * 1.5, 4)
    row["ha"] = case["steps"][-1]["ha"]
    _write_json(case_path, case)

    # 4. Break imagery bracketing & lab index flag (dates_intervals & source_coherence errors).
    ana_path = l_dir / row["id"] / "analysis.json"
    ana = load_json(ana_path)
    ana["image"]["date"] = row["end"][:10]
    _write_json(ana_path, ana)
    bef_path = l_dir / row["id"] / "before.json"
    bef = load_json(bef_path)
    bef["date"] = row["end"][:10]
    _write_json(bef_path, bef)
    flags["thermal"] = not flags["thermal"]

    broken = audit_euro_record(row, e_dir, l_dir, lab_flags=flags, context_dir=c_dir)
    assert broken["status"] == "error"
    err_codes = {s["code"] for s in broken["signals"] if s["classification"] == "genuine_error"}
    assert "malformed_ring" in err_codes
    assert "native_area_simplification_exceeded" in err_codes
    assert "imagery_does_not_bracket_dates" in err_codes
    assert "lab_index_flag_mismatch" in err_codes
    if len(case["steps"]) >= 2:
        assert "non_increasing_step_time" in err_codes


def _make_synthetic_gofer(tmp_path: Path, *, gzip_thermal: bool = True) -> tuple[dict, Path]:
    rid = "gofer-2021-synthetic"
    g_dir = tmp_path / "gofer"
    rec_dir = g_dir / rid
    rec_dir.mkdir(parents=True)

    # 512x512 bbox in California: ~0.5 deg box -> ~85m pixel (~0.75 ha/cell).
    bbox = [-121.0, 39.0, -120.5, 39.5]
    width = 512
    # Compute exact area of a centered 20x20 block of cells (rows 246..266, cols 246..266).
    from pipeline.evidence_audit.gofer import _cell_area_ha_grid

    cell_grid, _, _ = _cell_area_ha_grid(bbox, width)
    idx0 = np.array([r * width + c for r in range(250, 260) for c in range(250, 260)], dtype="<u4")
    idx1 = np.array([r * width + c for r in range(250, 260) for c in range(260, 265)], dtype="<u4")
    idx2 = np.array([r * width + c for r in range(260, 265) for c in range(250, 265)], dtype="<u4")
    idx0.sort()
    idx1.sort()
    idx2.sort()

    m0 = np.zeros(width * width, dtype=bool)
    m0[idx0] = True
    m1 = m0.copy()
    m1[idx1] = True
    m2 = m1.copy()
    m2[idx2] = True

    ha0 = round(float(cell_grid[m0].sum()), 2)
    ha1 = round(float(cell_grid[m1].sum()), 2)
    ha2 = round(float(cell_grid[m2].sum()), 2)

    steps = [
        {
            "time": "2021-08-01T00:00:00Z",
            "ha": ha0,
            "perimeterKm": 4.2,
            "count": len(idx0),
            "departed": 0,
            "cells": int(m0.sum()),
        },
        {
            "time": "2021-08-01T01:00:00Z",
            "ha": ha1,
            "perimeterKm": 5.0,
            "count": len(idx1),
            "departed": 0,
            "cells": int(m1.sum()),
        },
        {
            "time": "2021-08-01T02:00:00Z",
            "ha": ha2,
            "perimeterKm": 5.8,
            "count": len(idx2),
            "departed": 0,
            "cells": int(m2.sum()),
        },
    ]
    _write_json(rec_dir / "steps.json", steps)
    np.concatenate([idx0, idx1, idx2]).astype("<u4").tofile(rec_dir / "changes.bin")

    # Terrarium height.png: constant 500 m -> 500 + 32768 = 33268 = 129*256 + 244.
    h_arr = np.zeros((257, 257, 3), dtype=np.uint8)
    h_arr[:, :, 0] = 129
    h_arr[:, :, 1] = 244
    Image.fromarray(h_arr, mode="RGB").save(rec_dir / "height.png")
    _write_json(rec_dir / "terrain.json", {"minM": 500, "maxM": 500})

    # RGB square surface.jpg and before.json.
    Image.fromarray(np.full((64, 64, 3), 120, dtype=np.uint8), mode="RGB").save(rec_dir / "surface.jpg")
    _write_json(
        rec_dir / "before.json",
        {
            "source": "Copernicus Sentinel-2 L2A",
            "date": "2021-07-25",
            "coverage": 1.0,
            "relation": "before",
        },
    )
    _write_json(
        rec_dir / "weather.json",
        {"start": "2021-08-01T00:00Z", "rows": [[25.0, 30, 12.0, 180, 0.0]] * 24},
    )
    th_payload = {
        "sources": [{"url": "s1"}, {"url": "s2"}, {"url": "s3"}],
        "thermal": [["2021-08-01T01:30Z", -120.75, 39.25, 18.5, "VIIRS", "N", "n"]],
    }
    th_file = rec_dir / ("thermal.json.gz" if gzip_thermal else "thermal.json")
    _write_json(th_file, th_payload, gz=gzip_thermal)

    row = {
        "id": rid,
        "name": "Synthetic",
        "country": "US",
        "lat": 39.25,
        "lon": -120.75,
        "bbox": bbox,
        "width": width,
        "start": steps[0]["time"],
        "end": steps[-1]["time"],
        "ha": steps[-1]["ha"],
        "steps": len(steps),
        "source": "GOFER-Combined",
        "weather": True,
        "imagery": True,
    }
    return row, g_dir


def test_synthetic_gofer_clean_gzip_and_fault_detection(tmp_path: Path) -> None:
    row, g_dir = _make_synthetic_gofer(tmp_path, gzip_thermal=True)
    clean = audit_gofer_record(row, g_dir)
    assert clean["status"] == "clean"
    assert clean["totals"]["genuine_error"] == 0
    assert clean["stepSummary"]["reversibilityVerified"] is True
    assert clean["contextMetrics"]["thermalAssetGzipped"] is True

    # Inject faults: 2-hour gap, wrong cells count, isoperimetric impossibility, before date after start.
    rec_dir = g_dir / row["id"]
    steps = load_json(rec_dir / "steps.json")
    steps[2]["time"] = "2021-08-01T03:00:00Z"  # 2h gap
    steps[2]["cells"] = steps[2]["cells"] + 5  # replay mismatch
    steps[2]["perimeterKm"] = 0.05  # impossible isoperimetric ratio
    row["end"] = steps[2]["time"]
    _write_json(rec_dir / "steps.json", steps)
    _write_json(
        rec_dir / "before.json",
        {
            "source": "Copernicus Sentinel-2 L2A",
            "date": "2021-08-02",
            "coverage": 1.0,
            "relation": "before",
        },
    )

    broken = audit_gofer_record(row, g_dir)
    assert broken["status"] == "error"
    err_codes = {s["code"] for s in broken["signals"] if s["classification"] == "genuine_error"}
    assert "gofer_non_hourly_interval" in err_codes
    assert "gofer_replay_count_mismatch" in err_codes
    assert "gofer_isoperimetric_violation" in err_codes
    assert "gofer_before_imagery_not_preceding" in err_codes


@pytest.mark.skipif(not STAGE_LAB_DIR.exists(), reason="release not staged, see Tests workflow")
def test_classification_separation_on_known_edge_cases() -> None:
    sample_ids = {
        "medeu-41562",
        "medeu-10213",
        "medeu-12321",
        "medeu-18685",
        "medeu-199436",
        "medeu-217170",
        "medeu-11085",
        "pt-047",
        "pt-082",
        "pt-118",
        "pt-127",
        "pt-145",
        "pt-152",
        "gofer-2020-czu-lightning-complex",
    }
    res = run_audit(
        euro_dir=EURO_DIR,
        lab_dir=STAGE_LAB_DIR,
        context_dir=CTX_DIR,
        out_dir=None,
        record_ids=sample_ids,
    )
    by_id = {r["recordId"]: r for r in res["records"]}
    assert set(by_id) == sample_ids

    for rid, rep in by_id.items():
        assert rep["totals"]["genuine_error"] == 0, f"Unexpected genuine error in {rid}"
        assert rep["disclaimer"] == NON_ADJUDICATION_STATEMENT
        for sig in rep["signals"]:
            assert sig["classification"] in CLASSIFICATIONS

    def codes_for(rid: str, cls: str) -> set[str]:
        return {s["code"] for s in by_id[rid]["signals"] if s["classification"] == cls}

    assert "medeu_inferred_timestamp_year" in codes_for("medeu-41562", "source_review")
    assert "medeu_reported_vs_measured_area" in codes_for("medeu-10213", "source_review")
    assert "medeu_mapped_area_decrease" in codes_for("medeu-12321", "source_review")
    assert "medeu_contour_retraction" in codes_for("medeu-18685", "source_review")
    assert "spectral_low_or_negative_dnbr" in codes_for("medeu-199436", "source_review")
    assert "medeu_landcover_sum_off_100" in codes_for("medeu-217170", "source_review")
    assert "spectral_withheld_cross_sensor" in codes_for("medeu-11085", "coverage_difference")
    assert "pt_zone_null_timestamp" in codes_for("pt-047", "source_review")
    assert "pt_unexpanded_source_codes" in codes_for("pt-047", "source_review")
    assert "pt_steps_outside_catalogue_dates" in codes_for("pt-082", "source_review")
    assert "pt_zone_start_large_offset" in codes_for("pt-118", "source_review")
    assert "pt_steps_outside_catalogue_dates" in codes_for("pt-127", "source_review")
    assert "extended_imagery_separation" in codes_for("pt-127", "coverage_difference")
    assert "pt_missing_incident_id" in codes_for("pt-145", "coverage_difference")
    assert "pt_catalogue_dates_reversed" in codes_for("pt-152", "source_review")
    assert "pt_part_missing_reported_ha" in codes_for("pt-152", "source_review")
    assert "pt_footprint_vs_catalogue_extent" in codes_for("pt-152", "source_review")
    assert "pt_simplification_boundary_wobble" in codes_for("pt-152", "expected_phenomenon")
    assert "gofer_departed_cells" in codes_for("gofer-2020-czu-lightning-complex", "source_review")
    assert "gofer_perimeter_reduction_on_merge" in codes_for(
        "gofer-2020-czu-lightning-complex", "expected_phenomenon"
    )


@pytest.mark.skipif(not STAGE_LAB_DIR.exists(), reason="release not staged, see Tests workflow")
def test_frontend_gzipped_lab_tree_parity() -> None:
    if not FE_LAB_DIR.exists():
        pytest.skip("frontend/public/atlas/lab not present")
    subset = {
        "medeu-11085",
        "medeu-41562",
        "pt-152",
        "gofer-2020-czu-lightning-complex",
        "gofer-2020-zogg",
    }
    stage_res = run_audit(euro_dir=EURO_DIR, lab_dir=STAGE_LAB_DIR, out_dir=None, record_ids=subset)
    fe_res = run_audit(euro_dir=EURO_DIR, lab_dir=FE_LAB_DIR, out_dir=None, record_ids=subset)

    assert stage_res["summary"]["signalCounts"]["genuine_error"] == 0
    assert fe_res["summary"]["signalCounts"]["genuine_error"] == 0

    s_by_id = {r["recordId"]: r for r in stage_res["records"]}
    f_by_id = {r["recordId"]: r for r in fe_res["records"]}
    for rid in subset:
        s_sigs = [(x["classification"], x["domain"], x["code"]) for x in s_by_id[rid]["signals"]]
        f_sigs = [(x["classification"], x["domain"], x["code"]) for x in f_by_id[rid]["signals"]]
        assert s_sigs == f_sigs
    assert f_by_id["gofer-2020-zogg"]["contextMetrics"]["thermalAssetGzipped"] is True


@pytest.mark.skipif(not STAGE_LAB_DIR.exists(), reason="release not staged, see Tests workflow")
def test_deterministic_reproducible_outputs(tmp_path: Path) -> None:
    subset = {"medeu-41562", "pt-152", "gofer-2020-zogg"}
    out_a = tmp_path / "run_a"
    out_b = tmp_path / "run_b"
    run_audit(euro_dir=EURO_DIR, lab_dir=STAGE_LAB_DIR, out_dir=out_a, record_ids=subset)
    run_audit(euro_dir=EURO_DIR, lab_dir=STAGE_LAB_DIR, out_dir=out_b, record_ids=subset)

    assert (out_a / "SHA256SUMS").read_text(encoding="utf-8") == (out_b / "SHA256SUMS").read_text(
        encoding="utf-8"
    )
    for rel in (
        "index.json",
        "summary.json",
        "summary.csv",
        "signals.csv",
        "REPORT.md",
        "records/medeu-41562.json",
        "records/medeu-41562.md",
        "records/pt-152.json",
        "records/gofer-2020-zogg.md",
    ):
        assert (out_a / rel).read_bytes() == (out_b / rel).read_bytes()


def test_generated_cache_artifacts_complete_and_verified() -> None:
    if not (AUDIT_OUT_DIR / "summary.json").exists():
        pytest.skip("Run python -m pipeline.evidence_audit to populate data/cache/evidence-audit")

    summary = load_json(AUDIT_OUT_DIR / "summary.json")
    assert summary["schemaVersion"] == SCHEMA_VERSION
    cov = summary["coverage"]
    assert cov["totalRecords"] == 286
    assert cov["euroRecords"] == 258
    assert cov["medeuRecords"] == 103
    assert cov["ptRecords"] == 155
    assert cov["euroDatedMaps"] == 1348
    assert cov["goferRecords"] == 28
    assert cov["goferHourlyExtents"] == 20302
    assert cov["totalStepsAudited"] == 21650

    assert summary["checks"]["totalFailed"] == 0
    assert summary["signalCounts"]["genuine_error"] == 0
    assert summary["recordStatuses"]["error"] == 0

    index_doc = load_json(AUDIT_OUT_DIR / "index.json")
    assert len(index_doc["records"]) == 286
    for row in index_doc["records"]:
        assert (AUDIT_OUT_DIR / row["reportJson"]).is_file()
        assert (AUDIT_OUT_DIR / row["reportMarkdown"]).is_file()

    # Verify every single SHA-256 entry in SHA256SUMS matches disk.
    lines = [
        line.strip()
        for line in (AUDIT_OUT_DIR / "SHA256SUMS").read_text(encoding="utf-8").splitlines()
        if line.strip()
    ]
    assert len(lines) == 286 * 2 + 5
    for line in lines:
        expected_hex, rel_path = line.split("  ", 1)
        assert sha256_file(AUDIT_OUT_DIR / rel_path) == expected_hex
