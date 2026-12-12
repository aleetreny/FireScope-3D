"""Check each displayed EFFIS row against its register, including absence semantics."""

import gzip
import hashlib
import json
import math
from collections import Counter
from datetime import date, timedelta
from pathlib import Path

from PIL import Image

ROOT = Path(__file__).resolve().parents[2]
SITE = ROOT / "frontend/public/atlas"


def read(p):
    return json.loads(gzip.decompress(p.read_bytes()))


def verify(profile, entry):
    key, _, _, _, first, last, ha, *_ = entry
    assert profile["id"] == key
    assert profile["first"][:10] == first and profile["last"][:10] == last
    assert bool(profile["areaHa"]) == bool(profile["perimeterM"]) == bool(ha)
    assert len(profile["cover"]) == 9 and profile["cover"].count(None) in (0, 9)
    assert (profile["firms"] is None) == (last > "2025-12-31" or not ha)
    dates = profile["firms"] or []
    start = (date.fromisoformat(first) - timedelta(days=7)).isoformat()
    prior = inside = 0
    previous = ""
    for day, count, t0, t1, sats, peak in dates:
        assert previous < day and start <= day <= last
        assert count >= 1 and peak >= 0 and 0 <= t0 <= t1 < 2400 and max(t0 % 100, t1 % 100) < 60
        assert sats and set(sats) <= set("N1AT") and sats == "".join(sorted(set(sats)))
        if day < first:
            prior += count
        else:
            inside += count
        previous = day
    return Counter(
        records=1,
        completeInterval=int(profile["firms"] is not None),
        linkedInterval=int(inside > 0),
        linkedPrior=int(prior > 0),
        detectionsInterval=inside,
        detectionsPrior=prior,
        missingCover=int(profile["cover"][0] is None),
    )


def check_scenes(registry):
    """Check every served pair, including its crop, weather and locator in the register."""
    folder = SITE / "effis-scenes"
    ids = json.loads((folder / "index.json").read_bytes())
    records = {r[0]: r for r in registry}
    assert len(ids) == len(set(ids))
    assert set(ids) == {p.name for p in folder.iterdir() if p.is_dir()}
    # The first public set covers every municipal record, including smaller scars.
    assert {r[0] for r in registry if r[1:4] == ["ES", "Carolina, La", "Jaén"]} <= set(ids)
    for key in ids:
        directory = folder / key
        entry = records[key]
        pair = json.loads((directory / "index.json").read_bytes())
        assert pair["id"] == key
        w, s, e, n = pair["bbox"]
        assert w <= entry[7] <= e and s <= entry[8] <= n
        assert pair["before"]["time"][:10] < entry[4] <= entry[5] < pair["after"]["time"][:10]
        sizes = set()
        for role in ("before", "after"):
            scene = pair[role]
            assert scene["image"] == role + ".png" and 0.95 <= scene["usableShare"] <= 1
            image = directory / scene["image"]
            assert hashlib.sha256(image.read_bytes()).hexdigest() == scene["sha256"]
            with Image.open(image) as im:
                assert im.format == "PNG" and im.mode == "RGB"
                sizes.add(im.size)
                im.verify()
        assert len(sizes) == 1
        wx = pair["weather"]
        assert wx["start"] == entry[4] + "T00:00Z"
        assert len(wx["fields"]) == 5 and len(wx["rows"]) == 24
        for row in wx["rows"]:
            assert len(row) == 5 and all(math.isfinite(value) for value in row)
            assert 0 <= row[1] <= 100 and row[2] >= 0 and 0 <= row[3] <= 360 and row[4] >= 0
    print(f"Verified {len(ids)} EFFIS pairs and {24 * len(ids)} hourly weather rows")


def main():
    registry = read(SITE / "effis/index.json")
    check_scenes(registry)
    totals = Counter()
    for i in range(0, len(registry), 300):
        batch = read(SITE / "effis-profiles" / f"{i // 300}.json")
        for entry in registry[i : i + 300]:
            assert entry[-1] == i // 300
            totals.update(verify(batch.pop(entry[0]), entry))
        assert not batch
    frozen = json.loads((ROOT / "data/processed/effis-profiles/summary.json").read_bytes())
    assert all(frozen[k] == v for k, v in totals.items()) and totals["records"] == 109675
    print("EFFIS evidence validated", totals)


if __name__ == "__main__":
    main()
