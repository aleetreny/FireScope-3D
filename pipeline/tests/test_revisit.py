"""Independent checks of the optical re-read and date controls, without private archives."""

import csv
import hashlib
from datetime import date
from pathlib import Path
from urllib.parse import parse_qs

import numpy as np
import pytest

from pipeline.atlas.revisit import choose, config, sentinel_nbr
from pipeline.atlas.revisit_thermal import offsets

PUBLIC = Path("frontend/public/evidence")


def test_read_calibration_by_band_and_exclude_invalid_and_non_land():
    raw = """<root xmlns="urn:safe"><PROCESSING_BASELINE>05.11</PROCESSING_BASELINE>
    <BOA_QUANTIFICATION_VALUE>10000</BOA_QUANTIFICATION_VALUE>
    <BOA_ADD_OFFSET band_id="12">-900</BOA_ADD_OFFSET>
    <BOA_ADD_OFFSET band_id="7">-250</BOA_ADD_OFFSET>
    <BOA_ADD_OFFSET band_id="8">-1000</BOA_ADD_OFFSET></root>"""
    cal = config(raw)
    assert cal["offsets"] == [-1000, -900]
    x = np.array(
        [
            [4000, 4000, 4000, 0, 1000, 12000, 999, 4000, 4000],
            [1900, 1900, 1900, 1900, 900, 1900, 1900, 0, 1900],
            [4, 5, 6, 4, 5, 4, 4, 4, 9],
        ],
        dtype="uint16",
    )
    result = sentinel_nbr(x, cal)
    np.testing.assert_allclose(result[:2], [0.5, 0.5])
    assert np.isnan(result[2:]).all()
    missing = raw.replace('band_id="8"', 'band_id="3"')
    with pytest.raises(ValueError):
        config(missing)
    with pytest.raises(ValueError):
        config(raw.replace("10000", "0"))
    old = raw.split("<BOA_ADD_OFFSET")[0].replace("05.11", "03.00") + "</root>"
    assert config(old)["offsets"] == [0, 0]


def test_pair_choice_maximises_the_weaker_common_mask_and_is_sign_blind():
    mask = np.array([True, True, False, False, False, False])
    a = np.array([1, np.nan, 1, 1, 1, 1])
    b = np.array([-1, -1, 0, 0, 0, np.nan])
    c = np.zeros(6)
    for sign in (-1, 1):
        pair = choose(
            [[(a * sign, "first"), (b * sign, "second")], [(c, "end")]], mask, ~mask
        )
        assert [p[1] for p in pair] == ["second", "end"]
    tie = choose([[(c, "ranked"), (c, "other")], [(c, "end")]], mask, ~mask)
    assert tie[0][1] == "ranked"


def test_full_calendar_window_or_unavailable():
    assert not offsets(date(2002, 1, 7))
    assert not offsets(date(2025, 12, 25))
    assert offsets(date(2002, 1, 8))[0] == (date(2002, 1, 1), -7)
    assert offsets(date(2025, 12, 24))[-1] == (date(2025, 12, 31), 7)
    assert offsets(date(2024, 3, 1))[6] == (date(2024, 2, 29), -1)
    assert offsets(date(2017, 1, 2))[0] == (date(2016, 12, 26), -7)


def table(name):
    with (PUBLIC / f"{name}.csv").open(encoding="utf-8", newline="") as f:
        return list(csv.DictReader(f))


def test_public_revisit_membership_preserves_baseline_and_absent_values():
    assert (
        hashlib.sha256((PUBLIC / "strict.csv").read_bytes()).hexdigest()
        == "eb769d89ca8e88d6275e04f261ea4e5b6d71cbb039435e9f1c70b50fad45b28a"
    )
    base = {r["record"]: r for r in table("strict")}
    assert len(base) == 2776
    rows = table("revisit")
    assert len(rows) == len({(r["record"], r["reference"]) for r in rows}) == 581
    main = {r["record"]: r for r in rows if r["reference"] == r["record"]}
    assert len(main) == 531
    assert {k for k, r in main.items() if "missing" in r["reason"]} == {
        k for k, r in base.items() if not r["contrast"]
    }
    assert {k for k, r in main.items() if "negative" in r["reason"]} == {
        k for k, r in base.items() if float(r["contrast"] or 0) < 0
    }
    assert sum("pilot" in r["reason"] for r in rows) == 100
    for r in rows:
        original = base[r["record"]]
        other = r["record"] != r["reference"]
        assert r["baseline_contrast"] == ("" if other else original["contrast"])
        if other:
            assert r["reference"] == original["alternate_record"]
            assert float(original["alternate_iou"]) >= 0.7
            assert r["first"] == original["alternate_start"]
        mode = parse_qs(r["viewer_query"][1:])
        assert mode["reference"] == [r["record"]] and mode["case"] == [
            original["event"]
        ]
        assert mode["gy"] == [original["year"]]
        if r["status"] == "measured":
            assert mode["contrast"] == ["other-image" if other else "revisit"]
            assert r["before"] != r["after"]
            assert (
                abs(
                    float(r["contrast"])
                    - float(r["common_median"])
                    + float(r["control_median"])
                )
                < 1e-6
            )
            for area in ("common", "control"):
                n = int(r[area + "_valid"])
                assert n >= 20 and 2 * n >= int(r[area + "_total"])
        else:
            assert mode["contrast"] == ["control" if other else "areas"]
            assert not r["contrast"]
    assert float(main["au-v4-63505"]["contrast"]) > 0
    assert float(main["effis-182803"]["contrast"]) < 0
    assert float(main["mtbs-21849"]["contrast"]) < 0
    assert main["effis-18688"]["status"] == "poor_coverage"


def test_public_thermal_archive_missing_is_not_zero():
    rows = table("timing")
    assert len(rows) == len({(r["record"], r["reference"]) for r in rows}) == 2826
    assert sum(not r["modis"] for r in rows) == 20
    assert sum(r["modis"] == r["viirs"] == "0" for r in rows) == 9
    for r in rows:
        daily = [r[f"day_{i:+d}"] for i in range(-7, 8)]
        if offsets(date.fromisoformat(r["regional_date"])):
            total = int(r["modis"]) + int(r["viirs"])
            assert sum(map(int, daily)) == total
            assert 0 <= int(r["low_confidence"]) <= total
        else:
            assert not any([*daily, r["modis"], r["viirs"], r["low_confidence"]])
    fl = {
        r["regional_date"]: (r["category"], r["modis"], r["viirs"])
        for r in rows
        if r["record"] == "mtbs-10010348"
    }
    assert fl == {
        "2017-03-18": ("Wildfire", "9", "69"),
        "2023-02-01": ("Prescribed Fire", "5", "38"),
    }


def test_rank_only_after_last_catalogue_page(tmp_path):
    import json

    from pipeline.atlas.revisit import HOST, sentinel_scenes

    link = {"method": "GET", "rel": "next", "href": HOST + "stac/v1/search?token=page2"}
    first = {"links": [link], "features": []}
    (tmp_path / "items.json").write_text(json.dumps(first))
    scene = {
        "id": "S2B_MSIL2A_20230612T202849_R114_T08WPS_20240812T142431",
        "properties": {"datetime": "2023-06-12T20:28:49Z", "eo:cloud_cover": 0},
        "geometry": {
            "type": "Polygon",
            "coordinates": [[[0, 0], [1, 0], [1, 1], [0, 1], [0, 0]]],
        },
        "assets": {"product-metadata": {"href": "unused"}},
    }
    last = tmp_path / "items-2.json"
    last.write_text(json.dumps({"links": [], "features": [scene]}))

    def query():
        return sentinel_scenes(
            tmp_path, [0, 0, 1, 1], date(2023, 6, 13), date(2023, 6, 14), True
        )

    rows, meta = query()
    assert len(rows) == 1 and rows[0][1] == scene["id"]
    assert meta["additional_pages_sha256"] == [
        hashlib.sha256(last.read_bytes()).hexdigest()
    ]
    last.write_text(json.dumps(first))
    with pytest.raises(ValueError, match="continuation"):
        query()


def test_coverage_by_pair_and_by_world_id_are_not_interchangeable():
    baseline = table("strict")
    primary = {
        r["record"]: r for r in table("revisit") if r["reference"] == r["record"]
    }
    repeat = {r["record"]: r for r in table("revisit") if r["reference"] != r["record"]}
    covered = [r for r in baseline if r["contrast"] or primary[r["record"]]["contrast"]]
    previous = [r for r in baseline if r["contrast"]]

    def distinct(rows):
        return len({(r["year"], r["event"]) for r in rows})

    assert (len(previous), len(covered)) == (2357, 2518)
    assert (distinct(baseline), distinct(previous), distinct(covered)) == (
        2552,
        2183,
        2333,
    )
    by_source = {}
    for r in covered:
        if not r["contrast"]:
            by_source[r["source"]] = by_source.get(r["source"], 0) + 1
    assert by_source == {
        "au": 39,
        "ca": 19,
        "effis": 21,
        "icnf": 1,
        "mtbs": 67,
        "nbac": 2,
        "nifc": 12,
    }
    both = [
        (float(primary[k]["contrast"]), float(r["contrast"]))
        for k, r in repeat.items()
        if primary[k]["contrast"] and r["contrast"]
    ]
    assert len(both) == 19
    assert sum(other > 0 for _, other in both) == 17
    assert sum(other > main for main, other in both) == 3
