"""Keep the downloadable per-case evidence synchronized with published records."""

import json
from collections import Counter

from pipeline.case_evidence import RECORDS, ROOT, build, read

EVIDENCE = RECORDS / "case-evidence"


def test_evidence_matches_both_registers_and_review():
    index = json.loads((EVIDENCE / "catalogue.json").read_bytes())
    rows = read(RECORDS / "portugal-links/pt_firesprd_icnf_summary.csv")
    assert len(rows) == 155
    for row in rows:
        record = index[row["pt_id"]]["icnf"]
        assert row["is_identity_claim"] == "False"
        assert record["id"] == row["best_icnf_record_id"]
        assert record["status"] == row["link_class"]
        assert record["iou"] == float(row["best_iou_epsg3035"])
    expected = Counter(
        (r["record_id"], r["signal_code"], r["verdict"], r["primary_measurement"])
        for r in read(ROOT / "docs/lab/source_reconciliation.csv")
    )
    actual = Counter(
        (key, r["code"], r["verdict"], r["evidence"])
        for key, record in index.items()
        for r in record.get("review", [])
    )
    assert expected == actual
    assert sum(expected.values()) == 48


def test_every_published_report_is_linked_once():
    index = json.loads((EVIDENCE / "catalogue.json").read_bytes())
    sources = read(RECORDS / "us-reports/gofer.csv")
    keys = [row["gofer"] for row in sources if row["status"] != "outside_edition"]
    assert len(keys) == 17
    assert {p.stem for p in EVIDENCE.glob("gofer-*.json")} == set(keys)
    ids = []
    for key in keys:
        series = json.loads((EVIDENCE / (key + ".json")).read_bytes())
        assert len(series) == index[key]["reports"]["count"]
        report = index[key]["reports"]
        source = next(row for row in sources if row["gofer"] == key)
        assert report["id"] == source["incident"]
        assert report["status"] == source["status"] in ("candidate", "review")
        ids.extend(row["row"] for row in series)
    assert len(set(ids)) == len(ids) == 1364


def test_source_checksum_fails_closed(tmp_path):
    source = tmp_path / "unverified.zip"
    source.write_bytes(b"unpublished")
    import pytest

    with pytest.raises(ValueError, match="ICS-209"):
        build(source, tmp_path / "out")
    assert not (tmp_path / "out").exists()


def test_footprint_sampling_and_limits():
    import math

    import numpy as np
    from shapely.geometry import box

    from pipeline.atlas.footprint_terrain import HALF, summarize

    stats = json.loads((EVIDENCE / "terrain.json").read_bytes())
    assert len(stats) == 5306
    for key, row in stats.items():
        assert key.startswith("effis-")
        assert row["zoom"] in (12, 13, 14)
        assert row["centres"] >= 16
        assert row["minM"] <= row["meanM"] <= row["maxM"]
    sample = stats["effis-281119"]
    assert sample["meanM"] == 587.6 and sample["centres"] == 265
    assert math.isclose(
        sample["centres"] * sample["pitchM"] ** 2 / 1e4, 1.51270, rel_tol=0.03
    )

    def terrain(z, x, y):
        if x < 2048:
            raise KeyError(x)
        return np.full((256, 256), 17.25)

    delta = 2 * HALF / 4096 / 256
    assert summarize(box(delta, delta, delta * 2, delta * 2), 12, terrain) is None
    assert summarize(box(-delta, delta, 6 * delta, 6 * delta), 12, terrain) is None
    assert (
        summarize(box(delta, delta, 6 * delta, 6 * delta), 12, terrain)["centres"] == 25
    )
