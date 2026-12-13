"""Checks for the full strict frame. No network or private inputs needed."""

import csv
from collections import Counter
from datetime import date, timedelta
from pathlib import Path
from urllib.parse import parse_qs

import numpy as np
import shapely as sh
from scipy.spatial import cKDTree

from pipeline.atlas.controls import alternate, sectors, xyz
from pipeline.atlas.report_points import NAD83, evaluate_point
from pipeline.atlas.strict import platforms
from pipeline.atlas.strict_release import average_axis, one_per_world, preview


def test_band_families_do_not_mix():
    assert platforms(2002) == platforms(2012) == ("LT05_", "LE07_")
    assert platforms(2013) == ("LE07_",)
    assert platforms(2014) == platforms(2025) == ("LC08_", "LC09_")


def test_sector_halves_fixed_before_coverage_mask():
    ring = np.ones((9, 9), dtype=bool)
    delta = np.ones(ring.shape)
    ab = sectors(ring, delta, 2006, 817, 30, 30)
    assert ab["contrast"] == 0
    assert [ab[k]["total"] for k in "ab"] == [40, 41]
    delta[3:] = np.nan
    cloudy = sectors(ring, delta, 2006, 817, 30, 30)
    assert [cloudy[k]["total"] for k in "ab"] == [40, 41]
    assert sum(cloudy[k]["valid"] for k in "ab") == 27
    assert cloudy["contrast"] is None
    assert cloudy == sectors(ring, delta, 2006, 817, 30, 30)


def test_resampling_preserves_average_and_rejects_sparse_blocks():
    data = np.arange(35, dtype=float).reshape(5, 7)
    np.testing.assert_allclose(average_axis(data, 3).mean(axis=1), data.mean(axis=1))
    data = np.array([[0.0, np.nan, 0.8, np.nan], [0.6, np.nan, np.nan, np.nan]])
    raster = preview(data, np.ones_like(data, dtype=bool), limit=2)
    np.testing.assert_allclose(raster, [[0.3, np.nan]])
    assert np.isnan(preview(data, np.zeros_like(data, dtype=bool))).all()


def test_report_key_cannot_be_resolved_by_distance():
    x, y = NAD83.transform(-78, 39)
    a = sh.to_wkb(sh.box(x, y, x + 1, y + 1))
    b = sh.to_wkb(sh.box(x - 1, y - 1, x - 0.1, y))
    point = ("p", "2021-05-04", -78, 39)
    missing = ("q", None, None, None)

    def run(keys, reports):
        return evaluate_point(keys, {"a": reports}, "2021-05-02", "2021-05-04", a, b)

    assert run([], [point])["status"] == "no_key"
    assert run(["a", "b"], [point])["status"] == "ambiguous_key"
    assert run(["a"], [])["status"] == "no_match"
    assert run(["a"], [missing])["status"] == "no_point"
    ambiguous = run(["a"], [point, missing])
    assert ambiguous["status"] == "multiple" and "lon" not in ambiguous
    located = run(["a"], [point])
    assert located["days"] == 2 and located["in_window"]
    assert located["location"] == "world" and located["world_m"] == 0
    assert 8500 < located["regional_m"] < 8900
    assert not run(["a"], [("p", "2021-05-05", -78, 39)])["in_window"]


def test_negative_control_checks_time_size_country_and_dateline_before_ranking():
    day = date(2019, 8, 7)
    year = timedelta(days=365)
    rows = [
        ("q", "US", 10, 179.95, 52, day, day),
        ("recent", "US", 10, 179.95, 52, day - year, day - year + timedelta(days=1)),
        ("elsewhere", "CA", 10, 179.95, 52, day + year, None),
        ("tiny", "US", 4, 179.95, 52, day + year, None),
        ("large", "US", 21, 179.95, 52, day + year, None),
        ("reversed", "US", 10, 179.95, 52, day + year, day),
        ("far", "US", 10, -177.0, 52, day - year, None),
        ("future", "US", 20, -179.95, 52, day + year, None),
        ("old", "US", 5, 179.5, 52, day - year, day - year),
    ]

    def find(index):
        coords = xyz([r[3] for r in index], [r[4] for r in index])
        return alternate(index, 0, day, day, cKDTree(coords), coords)

    assert find(rows[:-2]) is None
    assert find(rows)["record"] == "future"
    assert find(rows)["choices"] == 2


def test_published_strict_cases_have_auditable_denominators():
    path = Path(__file__).resolve().parents[2] / "frontend/public/evidence/strict.csv"
    with path.open(encoding="utf-8") as stream:
        rows = list(csv.DictReader(stream))
    assert len(rows) == len({r["record"] for r in rows}) == 2776
    assert len({(r["year"], r["event"]) for r in rows}) == 2552
    chosen = [r for r in rows if r["one_per_world"] == "True"]
    assert len(chosen) == len({(r["year"], r["event"]) for r in chosen}) == 2552
    assert one_per_world(reversed(rows)) == {r["record"] for r in chosen}
    assert sum(r["pilot"] == "True" for r in rows) == 100
    assert sum(int(r["year"]) < 2014 for r in rows) == 904
    assert Counter(r["status"] for r in rows) == {
        "measured": 2357,
        "poor_coverage": 352,
        "date_extent": 35,
        "grid_extent": 23,
        "no_scenes": 9,
    }
    assert sum(int(r["failed_requests"]) for r in rows) == 11
    assert sum(r["contrast"] != "" and float(r["contrast"]) > 0 for r in chosen) == 2161
    reports = [r for r in rows if r["report_status"] == "located"]
    assert len({(r["report_source"], r["report_id"]) for r in reports}) == 1148
    assert Counter(r["report_location"] for r in reports) == {
        "both": 730,
        "world": 61,
        "regional": 204,
        "neither": 320,
    }
    assert sum(bool(r["alternate_record"]) for r in rows) == 2647
    assert sum(float(r["alternate_iou"] or 0) >= 0.7 for r in rows) == 50
    for row in rows:
        assert bool(row["alternate_query"]) == (float(row["alternate_iou"] or 0) > 0)
        q = parse_qs(row["viewer_query"].removeprefix("?"))
        assert q["case"] == [row["event"]] and q["reference"] == [row["record"]]
        assert q["gy"] == [row["year"]]
        assert (
            bool(row["report_lon"])
            == bool(row["report_lat"])
            == (row["report_status"] == "located")
        )
        if row["status"] == "poor_coverage":
            assert row["before"] and row["after"]
            assert any(
                int(row[z + "_valid"]) < max(20, int(row[z + "_total"]) * 0.5)
                for z in ("common", "control")
            )
        if row["status"] == "measured":
            assert q["contrast"] == ["optical"]
            assert row["before"].startswith(platforms(int(row["year"])))
            assert row["after"].startswith(platforms(int(row["year"])))
            assert (
                abs(
                    float(row["common_median"])
                    - float(row["control_median"])
                    - float(row["contrast"])
                )
                < 0.000002
            )
        else:
            assert q["contrast"] == ["areas"]
            assert not any(
                row[k] for k in ("contrast", "sector_difference", "common_median")
            )
