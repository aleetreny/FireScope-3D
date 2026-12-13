"""Offline checks for the sampling frame, optical mask, units and published cohort."""

import csv
from collections import Counter
from pathlib import Path
from urllib.parse import parse_qs

import numpy as np
from shapely import box

from pipeline.atlas.contrast import encode_delta
from pipeline.atlas.optical import reflectance, zone
from pipeline.atlas.overlap import SOURCES, parts, sample


def test_c2_quality_and_offsets():
    qa = np.array([0, 64, 1, 2, 4, 8, 16, 32, 128, 0, 0, 0], dtype="uint16")
    sat = np.zeros_like(qa)
    sat[9] = 1
    nir = np.full_like(qa, 20000)
    swir = np.full_like(qa, 10000)
    nir[10], swir[11] = 7272, 43637
    nbr = reflectance([nir, swir, qa, sat])
    np.testing.assert_allclose(nbr[:2], (0.35 - 0.075) / (0.35 + 0.075))
    assert np.isnan(nbr[2:]).all()


def test_median_needs_coverage_and_count():
    delta = np.r_[np.zeros(10), np.ones(10), np.full(21, np.nan)]
    mask = np.ones(41, dtype=bool)
    assert zone(mask, delta)["median"] is None
    mask[-1] = False
    assert zone(mask, delta) == {"total": 40, "valid": 20, "median": 0.5}
    mask[19:] = False
    assert zone(mask, delta)["median"] is None


def test_display_palette_distinguishes_mask_from_zero():
    assert encode_delta(np.array([-1, -0.6, -0.01, 0, 0.01, 0.6, 1, np.nan])) == bytes(
        [0, 0, 59, 60, 61, 120, 120, 255]
    )


def test_equal_area_parts_exclude_holes_and_convert_m2_to_hectares():
    outer = box(0, 0, 300, 300)
    holed = outer.difference(box(100, 100, 200, 200))
    assert parts(holed, outer) == (8 / 9, 0, 1, 8)
    assert parts(holed, box(400, 0, 500, 100)) == (0, 8, 1, 0)


def test_sample_ignores_input_order_and_repeated_links():
    rows = [
        (
            src,
            f"{src}-{i}",
            2020,
            j * 60 + i,
            3,
            0,
            (900000, 500000, 499999)[i // 20],
            i < 20,
        )
        for j, src in enumerate(SOURCES)
        for i in range(60)
    ]
    design = sample(rows)
    assert sample(reversed(rows + rows)) == design
    assert (
        len({r["record"] for r in design}) == len({r["event"] for r in design}) == 300
    )
    assert set(Counter(r["group"] for r in design).values()) == {100}


def test_published_sample_keeps_abstentions_and_query_context():
    path = Path(__file__).resolve().parents[2] / "frontend/public/evidence/landsat.csv"
    with path.open(encoding="utf-8", newline="") as stream:
        rows = list(csv.DictReader(stream))
    assert (
        len({r["record"] for r in rows})
        == len({(r["year"], r["event"]) for r in rows})
        == 300
    )
    assert {r["source"] for r in rows} == set(SOURCES)
    assert Counter(r["group"] for r in rows) == {
        "strict": 100,
        "other_ge50": 100,
        "lt50": 100,
    }
    assert all(r["record"] != "effis-209585" for r in rows)
    measured = complete = greater = 0
    for r in rows:
        ok = r["status"] == "measured"
        q = parse_qs(r["viewer_query"].lstrip("?"))
        assert q["case"] == [r["event"]] and q["gy"] == [r["year"]]
        assert q["reference"] == [r["record"]]
        assert q["contrast"] == ["optical" if ok else "areas"]
        if not ok:
            assert not r["contrast"] and not any(
                r[k] for k in r if k.endswith("_median")
            )
            continue
        measured += 1
        assert r["before"] and r["after"]
        for z in ("common", "control", "only_world", "only_regional"):
            valid, total = int(r[z + "_valid"]), int(r[z + "_total"])
            assert valid <= total
            assert bool(r[z + "_median"]) == (valid >= 20 and 2 * valid >= total)
        common = float(r["common_median"])
        assert round(common - float(r["control_median"]), 6) == float(r["contrast"])
        if r["only_world_median"] and r["only_regional_median"]:
            complete += 1
            greater += common > max(
                float(r["only_world_median"]), float(r["only_regional_median"])
            )
    assert (measured, complete, greater) == (204, 190, 171)
