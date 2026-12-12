"""Release checks that also run without local HDF, shapefiles or thermal archives."""

import csv
import json
from collections import Counter
from hashlib import sha256
from pathlib import Path

import pytest

from pipeline.atlas.effis_profiles import daily
from pipeline.atlas.validate_profiles import verify
from pipeline.chronicle.world_report import validate_item

ROOT = Path(__file__).resolve().parents[2]


def test_firms_source_clocks_and_platforms():
    groups = daily(
        [
            ("2025-09-08", 943, "N", 7.5, "n"),
            ("2025-09-08", 738, "Terra", 6, "70"),
            ("2025-09-08", 1900, "N20", 9, "h"),
            ("2025-09-10", 0, "Aqua", 0, "41"),
        ]
    )
    assert groups == [["2025-09-08", 3, 738, 1900, "1NT", 9], ["2025-09-10", 1, 0, 0, "A", 0]]
    p = dict(
        id="281119",
        first="2025-09-10 12:27:00",
        last="2025-09-10 12:27:00",
        firms=groups,
        areaHa=1.5127,
        perimeterM=606.9,
        cover=[0] * 5 + [100] + [0] * 3,
    )
    base = ["281119", "ES", "Carolina, La", "Jaén", "2025-09-10", "2025-09-10", 2]
    t = verify(p, base)
    assert t["detectionsPrior"] == 3 and t["detectionsInterval"] == 1
    with pytest.raises(AssertionError):
        verify(dict(p, firms=None), base)
    assert verify(dict(p, firms=[]), base)["linkedInterval"] == 0
    with pytest.raises(AssertionError):
        verify(dict(p, firms=groups[::-1]), base)


def test_dated_scenes_cover_the_footprint():
    folder = ROOT / "data/processed/effis-scenes/281119"
    m = json.loads((folder / "index.json").read_bytes())
    assert m["before"]["time"][:10] == "2025-09-06" and m["after"]["time"][:10] == "2025-09-14"
    assert m["weather"]["start"] == "2025-09-10T00:00Z" and len(m["weather"]["rows"]) == 24
    for side in ("before", "after"):
        scene = m[side]
        assert scene["usableShare"] == 1
        assert sha256((folder / scene["image"]).read_bytes()).hexdigest() == scene["sha256"]


def test_monthly_ledger_closes():
    audit = json.loads((ROOT / "data/processed/modis-audit/index.json").read_bytes())
    totals = audit["totals"]
    assert set(map(int, audit["years"])) == set(range(2002, 2026))
    for y in audit["years"].values():
        assert y["files"] == 268 * 12 == y["azure"] + y["umd"]
        assert y["burned"] == y["linked"] + y["outside"]
    assert sum(audit["uncertaintyByDay"]) == totals["burned"] == 445483242
    assert totals["outside"] == 21332437
    for field, n in totals.items():
        assert sum(y[field] for y in audit["years"].values()) == n


def test_one_granule_fails_closed():
    name = "MCD64A1.A2002001.h00v08.061.2021307181309.hdf"
    ref = dict(size=500, bytes=200, sha256="a" * 64)
    row = dict(
        name=name,
        bytes=500,
        prefixBytes=200,
        prefixSHA256="a" * 64,
        sha256="b" * 64,
        eventSource=True,
        burned=5,
        uncertainty=[0, 4, 1],
        relabeled=2,
        shortened=1,
        invalidQA=0,
    )
    args = (name, 2002, 1, "h00v08", 500, ref, 5)
    validate_item(row, *args)
    for change in [
        dict(uncertainty=[0, 1]),
        dict(prefixSHA256="c" * 64),
        dict(burned=4, uncertainty=[4]),
        dict(eventSource=False),
        dict(sha256=""),
        dict(shortened=6),
    ]:
        with pytest.raises(ValueError):
            validate_item(dict(row, **change), *args)


def test_primary_source_reconciliation():
    with (ROOT / "docs/lab/source_reconciliation.csv").open() as stream:
        review = list(csv.DictReader(stream))
    assert len(review) == 48 and len({r["record_id"] for r in review}) == 33
    assert Counter(r["verdict"] for r in review) == dict(
        present_in_source=37,
        spectral_context=3,
        undocumented_source_code=4,
        vector_change_amplified_on_grid=4,
    )
    assert all(r["primary_source"] and r["primary_measurement"] for r in review)


def test_prepared_scenes_are_ordered_georeferenced_and_complete():
    folder = ROOT / "data/processed/effis-scenes"
    files = sorted(folder.glob("*/index.json"))
    assert len(files) == 9
    for path in files:
        meta = json.loads(path.read_bytes())
        assert path.parent.name == meta["id"]
        w, s, e, n = meta["bbox"]
        assert -180 <= w < e <= 180 and -90 <= s < n <= 90
        weather = meta["weather"]
        assert len(weather["rows"]) == 24 and all(len(r) == 5 for r in weather["rows"])
        assert meta["before"]["time"][:10] < weather["start"][:10] < meta["after"]["time"][:10]
        for phase in ("before", "after"):
            scene = meta[phase]
            assert 0.95 <= scene["usableShare"] <= 1
            assert sha256((path.parent / scene["image"]).read_bytes()).hexdigest() == scene["sha256"]


def test_no_thermal_observation_is_not_evidence_for_one_candidate():
    import duckdb

    from pipeline.chronicle.world_conflicts import classify

    with duckdb.connect() as con:
        con.execute("""
          CREATE TABLE observations AS SELECT * FROM (VALUES
            (2025,1,1,0,0), (2025,1,1,0,0),
            (2025,1,2,0,0), (2025,1,2,1,1),
            (2025,1,3,1,1), (2025,1,3,2,1),
            (2025,2,3,1,0), (2025,2,3,0,0)
          ) t(start_year,event,ordinal,same_day,viirs_nh)
        """)
        classify(con)
        got = con.execute("""SELECT DISTINCT event, ordinal, dates_with_heat,viirs_support
            FROM classified ORDER BY event,ordinal""").fetchall()
        assert got == [
            (1, 1, 0, "none"),
            (1, 2, 1, "one_date"),
            (1, 3, 2, "multiple_dates"),
            (2, 3, 1, "none"),
        ]
