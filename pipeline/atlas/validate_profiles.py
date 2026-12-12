"""Check each displayed EFFIS row against its register, including absence semantics."""

import gzip
import json
from collections import Counter
from datetime import date, timedelta
from pathlib import Path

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


def main():
    registry = read(SITE / "effis/index.json")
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
