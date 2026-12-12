"""Check every cell date, daily FIRMS observation and version pin in a staged Pages site."""

import json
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
    assert (SITE / "days/index.json").read_bytes() == INDEX.read_bytes()
    assert [r["year"] for r in index["years"]] == list(range(2002, 2026))
    summaries = []
    for r in index["years"]:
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
        assert stats == r["coverage"], r["year"]
        summaries.append(stats)
    assert aggregate(summaries) == index["coverage"]
    print("Verified Chronicle", index["coverage"])
    dist = ROOT / "frontend/dist"
    if dist.exists():
        size = sum(f.stat().st_size for f in dist.rglob("*") if f.is_file())
        print("Pages bytes", size)
        if size >= 1_000_000_000:
            raise ValueError("Pages size budget exceeded")


if __name__ == "__main__":
    main()
