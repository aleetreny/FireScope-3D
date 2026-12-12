"""Release checks run offline, with no cached downloads or GIS driver required."""
from collections import Counter
from datetime import date
import json
import re
from zipfile import ZipFile

import shapely as sh
from pyproj import Geod

from pipeline.spain_atlas.sources import BOMBERS, EFFIS, EGIF, OUT, reports

INDEX = OUT / "index.json"
GEOD = Geod(ellps="WGS84")


def test_inventory_and_dates():
    data = json.loads(INDEX.read_bytes())
    assert Counter(row["url"] for row in data) == {BOMBERS: 1097, EFFIS: 9557, EGIF: 302}
    ids = {r["id"] for r in data}
    assert len(data) == len(ids)
    for r in data:
        assert re.fullmatch(r"es-(?:bombers|effis|egif)-[0-9]+", r["id"])
        assert r["country"] == "ES" and r["name"].strip() and r["source"]
        assert r["tags"] and all(isinstance(tag, str) and tag for tag in r["tags"])
        assert 27 < r["lat"] < 44 and -19 < r["lon"] < 5 and r["ha"] > 0
        if r["url"] == BOMBERS:
            assert r["start"] == r["end"] and 1800 <= int(r["start"]) <= 2015
            assert len(r["start"]) == 4 and "year only" in r["quality"]
        else:
            assert date.fromisoformat(r["start"]) <= date.fromisoformat(r["end"])
        if r["url"] == EGIF:
            assert r["steps"] == 0 and r["file"] == "" and r["ha"] >= 500
            assert "1998" <= r["start"] < "2016" and "Cataluña" not in r["tags"]
            assert "datum unspecified" in r["quality"]
        else:
            assert r["steps"] == 1 and r["file"] == f"cases/{r['id']}.json"
        if r["url"] == EFFIS:
            assert r["start"] >= "2016" and "Satellite" in r["quality"]
        assert set(r.get("related", [])) <= ids - {r["id"]}
    assert sum(r["ha"] > 500 for r in data if r["url"] == EFFIS) == 358
    assert sum("possible duplicate" in r["quality"] for r in data) == 14
    assert INDEX.stat().st_size < 10_000_000
    with ZipFile(OUT/"cases.zip") as z:
        files = {p.filename:p.file_size for p in z.infolist()}
    files["index.json"] = INDEX.stat().st_size
    assert set(files) == {"index.json"} | {r["file"] for r in data if r["steps"]}
    assert sum(files.values()) < 30_000_000


def test_reports_and_montgri():
    data = {r["id"]: r for r in json.loads(INDEX.read_bytes())}
    catalog = reports()
    assert {k: v["url"] for k, v in catalog.items()} == {
        k: r["report"] for k, r in data.items() if "report" in r}
    assert len(catalog) == 151 and len({v["sha256"] for v in catalog.values()}) == 148
    for key, year, filename in [
        ("20130222161", "2013", "20131111_REG_VILOPRIU.pdf"),
        ("20120215818", "2012", "20120722_REG_LA-JONQUERA.pdf"),
        ("99999902200", "2006", "20060804_REG_Ventallo.pdf"),
    ]:
        row = data["es-bombers-" + key]
        assert row["report"].endswith("/" + filename) and row["start"] == year
        assert row["tags"] == ["Catalonia", "Wind-driven · complex terrain", "Northerly wind"]
    pair = [r for r in data.values() if r["name"] == "Montgrí" and r["start"] == "2004"]
    assert len(pair) == 2
    for i, r in enumerate(pair):
        assert "IoU 0.899" in r["notes"] and r["related"] == [pair[1-i]["id"]]


def test_all_display_geometries():
    with ZipFile(OUT/"cases.zip") as z:
        check_geometry(z)


def check_geometry(z):
    for r in json.loads(INDEX.read_bytes()):
        if not r["steps"]:
            continue
        step, = json.loads(z.read(r["file"]))["steps"]
        assert step["time"] == r["end"] and step["ha"] == r["ha"]
        parts = []
        for ring in step["rings"]:
            assert len(ring) >= 4 and ring[0] == ring[-1]
            assert all(-19 < lon < 5 and 27 < lat < 44 for lon, lat in ring)
            if sh.LinearRing(ring).is_ccw:
                parts.append((ring, []))
            else:
                parts[-1][1].append(ring)
        geom = sh.MultiPolygon([sh.Polygon(*part) for part in parts])
        assert geom.is_valid and geom.covers(sh.Point(r["lon"], r["lat"])), r["id"]
        ha = GEOD.geometry_area_perimeter(geom)[0] / 10000
        # EFFIS reports whole hectares. KML figures include UTM scale distortion.
        rounding = .52 if r["url"] == EFFIS and r["ha"] >= 1 else .001
        assert abs(ha - r["ha"]) <= r["ha"] * .023 + rounding, r["id"]
