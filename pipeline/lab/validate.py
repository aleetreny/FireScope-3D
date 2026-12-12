"""Validate derived static assets in release staging or on a clean Pages build."""

import gzip
import json
from hashlib import sha256
from pathlib import Path

import numpy as np
from PIL import Image


def load(path):
    data = path.read_bytes()
    return json.loads(gzip.decompress(data) if data.startswith(b"\x1f\x8b") else data)


def validate(site, base):
    flags = load(site / "index.json")
    dataset = load(base / "index.json")
    assert set(flags) == {r["id"] for r in dataset}
    assert len(flags) == 258
    steps = hot = change = 0
    for row in dataset:
        rid = row["id"]
        out = site / rid
        analysis = load(out / "analysis.json")
        s = analysis["steps"]
        steps += len(s)
        source = load(base / row["file"])["steps"]
        assert len(s) == len(source)
        for v, ref in zip(s, source):
            assert v["time"] == ref["time"] and v["ha"] == ref["ha"]
            assert v["totalSamples"] > 0 and v["perimeterKm"] > 0
            assert 0 <= v["meanSlopeDeg"] < 90
            assert 0 <= v["rhPct"] <= 100
            assert abs(sum(v["coverPct"].values()) - 100) < 0.1
        assert all(flags[rid][x] for x in ["imagery", "after", "land", "analysis"])
        assert bool(analysis["thermal"]) == flags[rid]["thermal"]
        assert analysis["thermalSources"] and analysis["thermal"] == sorted(analysis["thermal"])
        hot += len(analysis["thermal"])
        assert (
            analysis["image"]["date"] < row["start"][:10] <= row["end"][:10] < analysis["after"]["date"]
        )
        for side, file in [("image", "surface.jpg"), ("after", "after.jpg")]:
            assert analysis[side]["coverage"] >= 0.98
            with Image.open(out / file) as img:
                assert img.mode == "RGB" and img.width == img.height
                img.verify()
        cover = np.asarray(Image.open(out / "landcover.png"))
        assert cover.shape == (768, 768)
        assert set(np.unique(cover)) <= {0, 10, 20, 30, 40, 50, 60, 70, 80, 90, 95, 100}
        if (out / "spectral.json").exists():
            change += 1
            info = load(out / "spectral.json")
            assert analysis["image"]["source"] == analysis["after"]["source"]
            assert 0 < info["validFraction"] <= 1 and info["q10"] <= info["medianDNBR"] <= info["q90"]
            assert np.asarray(Image.open(out / "dnbr.png")).shape == (512, 512)
    assert steps == 1348 and hot == 80304 and change == 256
    print(len(flags), "paired records,", steps, "maps,", hot, "thermal rows,", change, "spectral pairs")
    paths = site / "cems"
    groups = load(paths / "index.json")
    count = 0
    for item in groups:
        records = load(paths / (item["id"] + ".json"))
        assert len(records) == item["products"]
        for record in records:
            assert record["version"] == 1 and not record["excluded"] and record["group"] == item["id"]
            assert record["acquiredStart"] <= record["acquiredEnd"] <= record["delivered"]
            path = paths / (record["id"] + ".png")
            assert sha256(path.read_bytes()).hexdigest() == record["gridSHA256"]
            a = np.asarray(Image.open(path))
            assert a.shape == (record["layout"]["rows"], record["layout"]["cols"])
            assert a.max() <= 2 and np.count_nonzero(a) == record["evaluatedCells"]
            assert (a == 2).sum() == record["mappedCells"]
            count += 1
    assert len(groups) == 152 and count == 480
    print(count, "dated CEMS maps in", len(groups), "study areas")
    paths = site / "gofer"
    hourly = load(paths / "index.json")["records"]
    frames = 0
    detections = 0
    for row in hourly:
        folder = paths / row["id"]
        assert row["weather"] and row["imagery"]
        before = load(folder / "before.json")
        assert max(before.get("dates") or [before["date"]]) < row["start"][:10]
        assert np.asarray(Image.open(folder / "height.png")).shape == (257, 257, 3)
        assert load(folder / "weather.json")["rows"]
        hot = folder / "thermal.json"
        obs = (
            load(hot)
            if hot.exists()
            else json.loads(gzip.decompress(hot.with_suffix(".json.gz").read_bytes()))
        )
        assert len(obs["sources"]) >= 3
        detections += len(obs["thermal"])
        series = load(folder / "steps.json")
        frames += len(series)
        assert len(series) == row["steps"]
        changes = np.fromfile(folder / "changes.bin", dtype="<u4")
        mask = np.zeros(row["width"] ** 2, dtype=bool)
        current = cursor = 0
        prev = ""
        for step in series:
            assert step["time"] > prev
            prev = step["time"]
            i = changes[cursor : cursor + step["count"]]
            assert len(i) == step["count"] and (i[1:] > i[:-1]).all()
            lost = int(mask[i].sum())
            assert lost == step["departed"]
            mask[i] ^= True
            current += len(i) - 2 * lost
            assert current == step["cells"]
            cursor += len(i)
        assert cursor == len(changes)
    assert len(hourly) == 28 and frames == 20302
    print(len(hourly), "California sequences,", frames, "hourly frames,", detections, "thermal rows")
    scores = load(site / "benchmark.json")
    manifest = Path(__file__).resolve().parents[2] / "docs/lab/issued.json"
    assert scores["manifestSHA256"] == sha256(manifest.read_bytes()).hexdigest()
    assert len(scores["records"]) == 126
    assert [s["testActivations"] for s in scores["summary"]] == [13, 9]
    assert {r["sha256"] for r in scores["records"] if "sha256" in r} == {
        r["sha256"] for r in load(manifest) if "sha256" in r
    }


if __name__ == "__main__":
    root = Path(__file__).resolve().parents[2]
    validate(root / "data/cache/lab/stage", root / "data/processed/euro-atlas")
