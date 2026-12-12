"""Check every exported timestamp against the unmodified study sources."""

import csv
import json
from collections import Counter
from datetime import datetime
from pathlib import Path

BASE = Path(__file__).resolve().parents[2] / "data/processed"
TABLE = BASE / "portugal-evidence"


def test_original_clocks_and_official_candidates():
    profiles = json.loads((BASE / "euro-atlas/index.json").read_bytes())
    profiles = {r["id"]: r for r in profiles if r["id"].startswith("pt-")}
    with (BASE / "portugal-links/pt_firesprd_icnf_summary.csv").open() as f:
        official = {r["pt_id"]: r for r in csv.DictReader(f)}
    with (TABLE / "steps.csv").open() as f:
        rows = list(csv.DictReader(f))
    notes = json.loads((TABLE / "notes.json").read_bytes())
    assert set(profiles) == set(official) == {s["id"] for s in rows}
    assert len(profiles) == 155 and len(rows) == 1028 and profiles.keys() <= notes.keys()
    assert Counter(r["link_class"] for r in official.values())["id_and_geometry_1to1"] == 130
    for rid, p in profiles.items():
        steps = json.loads((BASE / "euro-atlas" / p["file"]).read_bytes())["steps"]
        link = official[rid]
        last = None
        for k, (s, o) in enumerate(zip(steps, [v for v in rows if v["id"] == rid], strict=True), 1):
            now = datetime.fromisoformat(o["polygon_utc"])
            assert o["polygon_utc"] == s["time"] and int(o["step"]) == k
            assert float(o["mapped_ha"]) == s["ha"]
            assert o["link_class"] == link["link_class"]
            assert o["era5_hour_utc"] == now.strftime("%Y-%m-%dT%H:00Z")
            assert datetime.fromisoformat(o["viewport_thermal_window_start"]) == (
                last or now.replace(hour=0, minute=0, second=0)
            )
            assert o["icnf_candidate_start"] == (
                link["best_icnf_start_utc"] if o["link_class"] == "id_and_geometry_1to1" else ""
            )
            assert bool(o["alternate_era5_hour"]) == (rid == "pt-127")
            last = now


def test_pinhel_has_two_distinct_clocks():
    x = json.loads((TABLE / "pinhel.json").read_bytes())
    assert x["originalZone"] == "2024-06-08T14:55Z"
    assert x["candidateStart"] == "2024-08-06T14:55:00Z"
    assert x["recordedWeather"]["rows"][15][:2] == [20.9, 73]
    assert x["alternateWeather"]["rows"][15][:2] == [31.5, 35]
    assert len(x["alternateSources"]) == 3
    assert "Date conflict" in json.loads((TABLE / "notes.json").read_bytes())["pt-127"]
