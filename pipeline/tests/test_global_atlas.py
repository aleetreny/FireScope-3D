"""Offline release and geometry checks for the static atlas."""
from collections import Counter
from datetime import date
import json
from math import floor

import pytest
import shapely as shp

from pipeline.global_atlas.build import BASE, OUT, URL, YEARS, geometry, select, split_dateline


# Independent SELECT count(*) FROM ba on the pinned GeoPackages, in start-year order.
COUNTS = (
    541815, 581780, 582090, 603385, 551005, 588687, 578342, 530956,
    550723, 530716, 534952, 512761, 510063, 527324, 520385, 492905,
    463004, 500788, 512287, 469956, 474424, 475558, 511921, 421184,
)


def test_selection_ties_and_negative_coordinates():
    # Global leaders can share a cell. Other cells contribute only their largest event.
    rows = [(2000, 5, 5, 0.1, 0.1), (2000, 4, 4, 0.2, 0.1),
            (1000, 1, 1, 0.5, 0.5), (1200, 2, 2, -0.1, 0.1),
            (1300, 3, 3, -3.0, 0.2), (1100, 6, 6, 3.0, 0.2)]
    assert [r[1] for r in select(rows, limit=2)] == [4, 5, 3, 6]


def test_reject_unknown_geometry_header():
    with pytest.raises(ValueError):
        geometry(b"GP\x00\x01" + bytes(50))


def test_antimeridian():
    shape = shp.MultiPolygon([shp.box(-179.9, 66, 179.8, 67)])
    cut = split_dateline(shape)
    assert len(cut.geoms) == 2
    assert cut.area == pytest.approx(0.3)
    assert cut.representative_point().x == pytest.approx(179.9)


def test_atlas_release():
    index = json.loads((OUT / "index.json").read_text())
    assert index["url"] == URL and "GlobFire" in index["source"] and index["notes"]
    assert [r["year"] for r in index["years"]] == list(range(2002, 2026))
    assert tuple(r["count"] for r in index["years"]) == COUNTS
    assert sum(p.stat().st_size for p in OUT.rglob("*") if p.is_file()) <= 60_000_000
    assert {p.name for p in OUT.glob("*.json")} == {"index.json", *(f"{y}.json" for y in YEARS)}

    ids = set()
    for row in index["years"]:
        year = row["year"]
        assert row["file"] == f"{year}.json"
        assert row["download"] == BASE + f"globfire_{year}.gpkg.gz"
        data = json.loads((OUT / row["file"]).read_text())
        cells = {}
        for x, y, n in data["grid"]:
            assert -180 < x < 180 and -90 < y < 90
            assert x % 1 == y % 1 == 0.5 and type(n) is int and n > 0
            assert (x, y) not in cells
            cells[x, y] = n
        assert sum(cells.values()) == row["count"]

        events = data["events"]
        assert len(events) == row["shown"] >= 250
        assert row["minHa"] == min(e["ha"] for e in events) >= 1000
        assert events == sorted(events, key=lambda e: (-e["ha"], int(e["id"])))
        sampled = Counter()
        regions = set()
        for rank, e in enumerate(events):
            assert e["id"].isdigit() and e["id"] not in ids
            ids.add(e["id"])
            start = date.fromisoformat(e["start"])
            assert start.year == year and start <= date.fromisoformat(e["end"])
            x, y = e["lon"], e["lat"]
            sampled[floor(x) + 0.5, floor(y) + 0.5] += 1
            region = floor(x / 3), floor(y / 3)
            assert rank < 250 or region not in regions
            regions.add(region)
            assert e["rings"]
            for ring in e["rings"]:
                assert len(ring) >= 4 and ring[0] == ring[-1]
                assert all(-180 <= a <= 180 and -90 <= b <= 90 for a, b in ring)
                assert all(abs(a[0] - b[0]) < 180 for a, b in zip(ring, ring[1:]))
            polygons = [shp.Polygon(ring) for ring in e["rings"]]
            assert shp.is_valid(polygons).all()
            assert shp.covers(polygons, shp.Point(x, y)).any()
        assert all(cells[key] >= value for key, value in sampled.items())
