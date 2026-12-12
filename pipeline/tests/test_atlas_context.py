"""Verify published context against source times and bounds without web access."""
from datetime import datetime
from pathlib import Path
import json

import numpy as np
from PIL import Image

DATA = Path(__file__).resolve().parents[2] / "data/processed"
CTX = DATA / "context"


def read(file):
    return json.loads(file.read_bytes())


def check_terrain(rid, c):
    with Image.open(CTX/f"{rid}.png") as image:
        assert image.size == (257,257)
        px = np.asarray(image, dtype=np.int32)
        z = px[:,:,0]*256 + px[:,:,1] - 32768
        assert int(z.min()) == c["terrain"]["minM"]
        assert int(z.max()) == c["terrain"]["maxM"]


def test_research_context():
    base = DATA / "euro-atlas"
    rows = read(base/"index.json")
    extras = read(CTX/"index.json")
    assert set(extras) == {r["id"] for r in rows}
    paired = 0
    for row in rows:
        rid = row["id"]
        c = read(CTX/f"{rid}.json")
        check_terrain(rid, c)
        study = read(base/row["file"])
        w, s, e, n = c["bbox"]
        for step in study["steps"] + ([study["undated"]] if study.get("undated") else []):
            assert all(w <= x <= e and s <= y <= n for r in step["rings"] for x, y in r)
        weather = c["weather"]
        assert weather["start"][:10] == row["start"][:10]
        assert "models=era5" in weather["url"]
        assert all(len(h)==5 for h in weather["rows"])
        for step in study["steps"]:
            t = datetime.fromisoformat(step["time"]) - datetime.fromisoformat(weather["start"])
            assert 0 <= t.total_seconds()/3600 < len(weather["rows"])
        if "before" in c or "after" in c:
            assert c["before"]["date"] < row["start"][:10] <= row["end"][:10] < c["after"]["date"]
            for key in ("before","after"):
                assert extras[rid][key] and c[key]["products"] and .9 <= c[key]["coverage"] <= 1
                with Image.open(CTX/f"{rid}-{key}.jpg") as image:
                    assert image.size == (960,960)
                    image.verify()
            paired += 1
    assert paired == 18


def test_ourense_clocks():
    check_terrain("ourense", read(CTX/"ourense.json"))
    steps = read(CTX/"ourense-maps.json")["steps"]
    assert len(steps) == 10
    assert all(s["time"] <= s["delivered"] and 0 < s["seen"] <= 1 and s["rings"] for s in steps)
    assert steps == sorted(steps,key=lambda s:s["time"])
    assert steps != sorted(steps,key=lambda s:s["delivered"])
    assert steps[-1]["ha"] == 37565.5
