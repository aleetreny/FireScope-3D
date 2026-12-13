"""Public-file parity and synthetic checks, no network or private crop cache."""

from __future__ import annotations

import csv
import hashlib
import json
from collections import Counter, defaultdict
from datetime import date
from pathlib import Path
from urllib.parse import parse_qs

import numpy as np
import pytest
import shapely as sh
from rasterio.io import MemoryFile
from rasterio.transform import from_origin

from pipeline.atlas import composite as c
from pipeline.atlas import composite_bundle as bundle
from pipeline.atlas import composite_release as release
from pipeline.atlas.scene_classes import windows

PUBLIC = Path("frontend/public/evidence")


def test_science_export_checks_pixel_statistics_and_provenance():
    # Each half has just enough coverage to publish a median.
    zone = np.repeat([1, 2], 20).reshape(4, 10)
    slot = np.ones_like(zone, dtype="uint8")
    row = {
        "record": "example",
        "year": "2021",
        "event": "1",
        "family": "OLI",
    }
    with MemoryFile() as mem:
        with mem.open(
            driver="GTiff",
            count=4,
            width=10,
            height=4,
            dtype="float32",
            crs="EPSG:4326",
            transform=from_origin(-2, 45, 0.001, 0.001),
        ) as src:
            src.update_tags(**row)
            src.update_tags(2, slot_1="scene-A")
            src.update_tags(3, slot_1="scene-B")
            src.write(np.stack((zone * 0.1, slot, slot, zone)).astype("float32"))
        raw = mem.read()
    row.update(width="10", height="4", contrast="-0.1")
    counts = {"common": 20, "control": 20, "only_world": 0, "only_regional": 0}
    for z, count in counts.items():
        row[z + "_total"] = row[z + "_valid"] = str(count)
        row[z + "_median"] = {"common": "0.1", "control": "0.2"}.get(z, "")
    file = {"index_sha256": c.provenance_hash(slot, slot)}
    shots = [
        dict(side="before", slot="1", id="scene-A", **counts),
        dict(side="after", slot="1", id="scene-B", **counts),
    ]
    bundle.check_grid(raw, row, file, shots)
    with pytest.raises(ValueError, match="statistics"):
        bundle.check_grid(raw, dict(row, common_median="0.05"), file, shots)
    with pytest.raises(ValueError, match="attribution"):
        bundle.check_grid(raw, row, file, [shots[0], dict(shots[1], id="scene-A")])
    with pytest.raises(ValueError, match="missing or duplicate"):
        bundle.check_grid(raw, row, file, shots[:-1])


def read(name):
    with (PUBLIC / (name + ".csv")).open() as fp:
        return list(csv.DictReader(fp))


def test_first_clear_is_independent_of_brightness():
    values = np.full((2, 2), np.nan)
    slots = np.zeros((2, 2), dtype=np.uint8)
    c.append_clear(values, slots, np.array([[-0.2, np.nan], [0, np.nan]]), 1)
    c.append_clear(values, slots, np.array([[0.7, np.nan], [1, -0.4]]), 2)
    np.testing.assert_equal(values, [[-0.2, np.nan], [0, -0.4]])
    np.testing.assert_equal(slots, [[1, 0], [1, 2]])


def test_family_and_dates_rejected_before_io():
    trial = {"family": "OLI", "before": [{"id": "LC08_test", "day": "2014-08-15"}]}
    task = {"first": "2014-08-15"}
    with pytest.raises(ValueError, match="Out-of-window"):
        release.restore(task, trial, "before", (2, 2))
    trial["before"] = [{"id": "LE07_test", "day": "2014-08-14"}]
    with pytest.raises(ValueError, match="mixed family"):
        release.restore(task, trial, "before", (2, 2))
    assert c.eligible_families(2013) == ["TM", "OLI"]


def test_large_rectangle_retains_control_ring():
    area = sh.to_wkb(sh.box(-121, 40, -120, 41))
    spec, masks = c.grid((area, area))
    assert spec["spacing_m"] <= 250 and spec["height"] > 256
    assert masks["common"].any() and masks["control"].any()
    assert not (masks["common"] & masks["control"]).any()
    # The outermost pixel centre may still lie inside the ring.
    west, south, east, north = spec["box"]
    assert min(40 - south, north - 41) * 111132 >= 1500
    assert min(-121 - west, east + 120) * 111320 * np.cos(np.deg2rad(40.5)) >= 1500
    assert not masks["common"][[0, -1]].any()


def test_fine_windows_keep_centres_when_split():
    spec = {"box": [-121.0, 40.0, -120.0, 41.0], "width": 425, "height": 479}
    hits = np.zeros((spec["height"], spec["width"]), dtype=int)
    for (ys, xs), bounds, w, h, f in windows(spec):
        hits[ys, xs] += 1
        assert f % 2 and max(w, h) <= 2048
        west, south, east, north = bounds
        x = west + (east - west) * (np.arange(f // 2, w, f) + 0.5) / w
        y = north - (north - south) * (np.arange(f // 2, h, f) + 0.5) / h
        np.testing.assert_allclose(
            x,
            -121 + (np.arange(xs.start, xs.stop) + 0.5) / spec["width"],
            atol=1e-12,
            rtol=0,
        )
        np.testing.assert_allclose(
            y,
            41 - (np.arange(ys.start, ys.stop) + 0.5) / spec["height"],
            atol=1e-12,
            rtol=0,
        )
    assert (hits == 1).all()


def test_same_day_fragments_share_a_date_but_different_dates_do_not():
    trial = {
        "before": [{"day": "a"}, {"day": "a"}, {"day": "b"}],
        "after": [{"day": "c"}],
    }
    slots = (np.array([1, 1, 3, 2, 0]), np.ones(5, dtype=int))
    masks = {
        "common": np.array([True, True, False, False, False]),
        "control": np.array([False, False, True, True, True]),
    }
    overlap, pairs = release.matched_dates(trial, slots, masks)
    assert overlap == 0.5 and len(pairs) == 2


def test_full_frame_and_lineage():
    for name, pin in [
        ("strict", "eb769d89ca8e88d6275e04f261ea4e5b6d71cbb039435e9f1c70b50fad45b28a"),
        ("revisit", "95879c3c98a09435a1496e651c729084558d4152ebba7d561ad487f0288f06f4"),
        ("timing", "d5d8f8deac8df3f0a9aa747405b27df16f12671770dc60627e751c3fafc3e760"),
    ]:
        assert (
            hashlib.sha256((PUBLIC / (name + ".csv")).read_bytes()).hexdigest() == pin
        )
    index = json.loads(Path("frontend/src/atlas/evidence-index.json").read_text())
    for name, digest in index["reviewFiles"].items():
        assert hashlib.sha256((PUBLIC / name).read_bytes()).hexdigest() == digest
    strict = {r["record"]: r for r in read("strict")}
    prior = {r["record"]: r for r in read("revisit") if r["record"] == r["reference"]}
    expected = {
        k
        for k, v in strict.items()
        if v["status"] != "measured" and prior[k]["status"] != "measured"
    }
    rows = read("composite")
    assert {r["record"] for r in rows} == expected and len(rows) == len(expected) == 258
    assert Counter(r["status"] for r in rows) == {
        "measured": 149,
        "poor_coverage": 74,
        "date_extent": 35,
    }
    shots = defaultdict(list)
    dates = defaultdict(list)
    for shot in read("acquisitions"):
        shots[shot["record"], shot["side"]].append(shot)
    for pair in read("dates"):
        dates[pair["record"]].append(pair)
    for row in rows:
        key = row["record"]
        query = parse_qs(row["viewer_query"][1:])
        assert (
            query["case"] == [strict[key]["event"]]
            and query["gy"] == [strict[key]["year"]]
            and query["reference"] == [key]
        )
        assert (
            row["initial"] == strict[key]["status"]
            and row["revisit"] == prior[key]["status"]
        )
        if row["status"] != "measured":
            assert (
                not row["contrast"]
                and not row["common_median"]
                and not row["control_median"]
            )
            assert query["contrast"] == ["areas"]
            continue
        assert query["contrast"] == ["composite"]
        assert float(row["spacing_m"]) <= 250
        assert float(row["contrast"]) == pytest.approx(
            float(row["common_median"]) - float(row["control_median"]), abs=1e-6
        )
        for side in ("before", "after"):
            scenes = shots.pop((key, side))
            assert 0 < len(scenes) == int(row[side + "_n"]) <= 8
            for scene in scenes:
                day = date.fromisoformat(scene["day"])
                gap = (
                    date.fromisoformat(row["first"]) - day
                    if side == "before"
                    else day - date.fromisoformat(row["last"])
                )
                assert 1 <= gap.days <= 56 and scene["id"].startswith(
                    c.FAMILIES[row["family"]]
                )
                assert len(bytes.fromhex(scene["sha256"])) == 32
            for z in release.ZONES:
                assert sum(int(s[z]) for s in scenes) == int(row[z + "_valid"])
        a, b = [int(row[z + "_valid"]) for z in ("common", "control")]
        pairs = dates.pop(key)
        assert (
            sum(int(p["common"]) for p in pairs) == a
            and sum(int(p["control"]) for p in pairs) == b
        )
        overlap = sum(min(int(p["common"]) / a, int(p["control"]) / b) for p in pairs)
        assert float(row["date_overlap"]) == pytest.approx(overlap, abs=1e-6)
    assert not shots and not dates


def test_fine_scl_audit():
    rows = read("masks")
    assert len(rows) == len({(r["record"], r["other_year"]) for r in rows}) == 210
    for r in rows:
        passes = all(
            int(r[z + "_valid"]) >= max(20, int(r[z + "_total"]) / 2)
            for z in ("common", "control")
        )
        assert (
            bool(r["fine_contrast"]) == passes
            and len(bytes.fromhex(r["mask_sha256"])) == 32
        )
