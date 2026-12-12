"""Check every cell date, daily FIRMS observation and version pin in the prepared data tree."""

import gzip
import json
from hashlib import sha256
from pathlib import Path

import numpy as np

from .codec import checked, date_grid, points, thermal_days

ROOT = Path(__file__).resolve().parents[2]
SITE = ROOT / "frontend/public/atlas"
INDEX = ROOT / "data/processed/chronicle/index.json"


def verify(rows, counts, dates, n, thermal):
    durations = rows["end"] - rows["start"]
    assert np.all(rows["end"] >= rows["start"]) and durations.max() < 254
    ok = dates < 254
    assert (ok & (dates > np.repeat(durations, counts))).sum() == 0
    offsets = counts.cumsum() - counts
    minimum = np.minimum.reduceat(np.where(ok, dates, 255), offsets)
    maximum = np.maximum.reduceat(np.where(ok, dates, 0), offsets)
    resolved = np.logical_and.reduceat(ok, offsets)
    multi = maximum > minimum
    days = thermal["day"]
    assert (days <= np.repeat(durations, n)).all()
    assert ((thermal["first"] <= thermal["last"]) & (thermal["last"] < 1440)).all()
    assert ((thermal["platforms"] > 0) & (thermal["platforms"] < 16) & (thermal["count"] > 0)).all()
    ordered = days[1:] > days[:-1]
    starts = n.cumsum()[n > 0][:-1]
    ordered[starts.astype(int) - 1] = True
    assert ordered.all()
    return dict(
        events=len(rows),
        cells=len(dates),
        datedCells=int(ok.sum()),
        missingCells=int((dates == 255).sum()),
        ambiguousCells=int((dates == 254).sum()),
        anyDate=int((minimum != 255).sum()),
        complete=int(resolved.sum()),
        multipleDates=int(multi.sum()),
        bothEndpoints=int(((minimum == 0) & (maximum == durations)).sum()),
        singleDaySource=int((durations == 0).sum()),
        thermalMatches=int(thermal["count"].sum()),
        thermalEvents=int((n > 0).sum()),
        thermalDays=len(days),
        multipleWithHeat=int((multi & (n > 0)).sum()),
        multipleComplete=int((multi & resolved).sum()),
        thermalOnly=int(((n > 0) & (minimum == 255)).sum()),
        neither=int(((n == 0) & (minimum == 255)).sum()),
    )


def aggregate(rows):
    return {k: sum(r[k] for r in rows) for k in rows[0]}


def main():
    index = json.loads(INDEX.read_bytes())
    qa = json.loads((SITE / "event-quality/index.json").read_bytes())
    assert qa["sourceIndexSHA256"] == sha256(INDEX.read_bytes()).hexdigest()
    assert (SITE / "days/index.json").read_bytes() == INDEX.read_bytes()
    assert [r["year"] for r in index["years"]] == list(range(2002, 2026))
    summaries = []
    for r, q in zip(index["years"], qa["years"], strict=True):
        file = str(r["year"]) + ".bin"
        registry = points((SITE / "points" / file).read_bytes())
        checked(registry.tobytes(), r["pointsSHA256"])
        checked((SITE / "shapes" / file).read_bytes(), r["shapesSHA256"])
        cells = date_grid(
            checked((SITE / "days" / file).read_bytes(), r["days"]["sha256"]), len(registry)
        )
        daily = thermal_days(
            checked((SITE / "signals" / file).read_bytes(), r["signals"]["sha256"]), len(registry)
        )
        stats = verify(registry, *cells, *daily)
        assert r["year"] == q["year"] and q["pointsSHA256"] == r["pointsSHA256"]
        assert (q["daysSHA256"], q["flagsSHA256"]) == (r["days"]["sha256"], r["flags"]["sha256"])
        raw = gzip.decompress(checked((SITE / "event-quality" / file).read_bytes(), q["sha256"]))
        n = len(registry)
        assert raw[:8] == b"FEQ1" + n.to_bytes(4, "little") and len(raw) == 8 + n * 7
        median, p95, maximum = np.frombuffer(raw, "u1", count=3 * n, offset=8).reshape(3, n)
        relabeled, short = np.frombuffer(raw, "<u2", offset=8 + 3 * n).reshape(2, n)
        counts, offsets = cells
        dated = np.add.reduceat(offsets < 254, counts.cumsum() - counts)
        assert np.array_equal(median == 255, dated == 0)
        ok = dated > 0
        assert np.all(median[ok] <= p95[ok] * 2) and np.all(p95[ok] <= maximum[ok])
        assert (
            np.all(maximum[ok] <= 60)
            and np.all(relabeled[ok] <= dated[ok])
            and np.all(short[ok] <= dated[ok])
        )
        assert int(relabeled[ok].sum()) == q["coverage"]["relabeledCells"]
        assert int(short[ok].sum()) == q["coverage"]["shortenedCells"]
        assert stats == r["coverage"], r["year"]
        summaries.append(stats)
    assert aggregate(summaries) == index["coverage"]
    print("Verified Chronicle", index["coverage"])
    dist = ROOT / "frontend/dist"
    if dist.exists():
        # Full local builds include the external research archive. The release
        # gate independently rechecks the final artifact including the public pin.
        from infra.release import MAX_BYTES, files, remote

        size = sum(f.stat().st_size for path, f in files(dist) if not remote(path))
        print("Pages client bytes", size)
        if size >= MAX_BYTES:
            raise ValueError("Pages size budget exceeded")


if __name__ == "__main__":
    main()
