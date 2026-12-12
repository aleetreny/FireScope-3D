"""Account for every land granule and count distinct dated observations across events."""

import csv
import json
import re
from collections import Counter, defaultdict
from datetime import date
from io import StringIO, TextIOWrapper
from pathlib import Path
from zipfile import ZIP_DEFLATED, ZipFile, ZipInfo

import numpy as np

from .codec import date_grid
from .grid import GRID, ROOT, YEARS, registry
from .native import RESULT, tile

PUBLIC = ROOT / "data/processed/modis-audit"
SLOTS = 268 * 12 * 24


def matched():
    """Count a given location-day once, including every unresolved alternative."""
    alternatives = defaultdict(list)
    with ZipFile(RESULT / "date-review.zip") as z, z.open("date-review.csv") as f:
        for row in csv.DictReader(TextIOWrapper(f)):
            if row["v2"] == "conflict":
                d = date.fromisoformat(row["candidate_date"])
                alternatives[d.year].append(
                    ((d - date(d.year, 1, 1)).days << 32) | int(row["grid_key"])
                )
    if sum(map(len, alternatives.values())) != 218684:
        raise ValueError("Missing alternatives")
    counts = {}
    spill = np.empty(0, dtype="uint64")
    for y in YEARS:
        reg = registry(y)
        sizes, offsets = date_grid((RESULT / "days" / f"{y}.bin").read_bytes(), len(reg))
        keys = np.fromfile(GRID / f"{y}.keys", dtype="<u4")
        if len(keys) != len(offsets) or np.any(offsets == 255):
            raise ValueError(y)
        good = offsets < 254
        days = np.repeat(reg["start"], sizes) + offsets
        packed = (days[good].astype("uint64") << 32) | keys[good]
        boundary = (date(y + 1, 1, 1) - date(y, 1, 1)).days << 32
        events = np.concatenate(
            (packed[packed < boundary], spill, np.array(alternatives.pop(y, []), dtype="uint64"))
        )
        spill = packed[packed >= boundary] - boundary
        distinct = np.unique(events)
        doy = (distinct >> 32).astype("uint16")
        by_tile = tile(distinct.astype("<u4"))[0]
        start = [(date(y, m, 1) - date(y, 1, 1)).days for m in range(2, 13)]
        month = np.searchsorted(start, doy, side="right")
        bins = np.bincount(month * 648 + by_tile, minlength=12 * 648)
        for slot in np.flatnonzero(bins):
            m, t = divmod(int(slot), 648)
            counts[y, m + 1, f"h{t % 36:02d}v{t // 36:02d}"] = int(bins[slot])
        print(y, len(events), len(distinct), flush=True)
    if alternatives or len(spill):
        raise ValueError("Unexpected calendar spill")
    return counts


def validate_item(row, remote, y, m, t, size, prefix, linked):
    name = Path(remote).name
    if not re.fullmatch(rf"MCD64A1\.A{date(y, m, 1):%Y%j}\.{t}\.061\.\d{{13}}\.hdf", name):
        raise ValueError(name)
    if row["name"] != name or row["bytes"] != size or not 0 < row["prefixBytes"] <= size:
        raise ValueError("Source metadata " + name)
    for field in ("sha256", "prefixSHA256"):
        if not re.fullmatch(r"[0-9a-f]{64}", row[field]):
            raise ValueError("Invalid hash " + name)
    if row["eventSource"] != bool(prefix) or (linked and not prefix):
        raise ValueError("Wrong demand " + name)
    if prefix and (prefix["size"], prefix["bytes"], prefix["sha256"]) != (
        size,
        row["prefixBytes"],
        row["prefixSHA256"],
    ):
        raise ValueError("Inconsistent published prefix " + name)
    n = row["burned"]
    if not 0 <= linked <= n <= 2400**2 or sum(row["uncertainty"]) != n:
        raise ValueError((name, n, linked))
    if any(not 0 <= row[k] <= n for k in ("relabeled", "shortened", "invalidQA")) or any(
        v < 0 for v in row["uncertainty"]
    ):
        raise ValueError("Invalid flag count " + name)


def summarize(links):
    inventory = json.loads((RESULT / "world.json").read_bytes())
    if len(inventory) != SLOTS:
        raise ValueError("Partial archive")
    with ZipFile(RESULT / "native-sources.zip") as z:
        refs = {p["remote"]: p for p in json.loads(z.read("prefixes.json"))}
    if len(refs) != 31453:
        raise ValueError("Incomplete event manifest")
    years = defaultdict(Counter)
    seen = defaultdict(set)
    hist = Counter()
    out = StringIO()
    for y, m, t, remote, size in inventory:
        if t in seen[y, m]:
            raise ValueError("Duplicate granule")
        seen[y, m].add(t)
        file = Path(remote).name + ".json"
        primary = json.loads((RESULT / "world" / file).read_bytes())
        local = RESULT / "world-umd" / file
        both = False
        if "unavailable" in primary:
            row = json.loads(local.read_bytes())
            src = "UMD"
        else:
            row = primary
            src = "Planetary Computer"
            if local.exists():
                if json.loads(local.read_bytes()) != primary:
                    raise ValueError("Mirror disagreement " + file)
                both = True
        linked = links.pop((y, m, t), 0)
        validate_item(row, remote, y, m, t, size, refs.pop(remote, None), linked)
        hist.update(dict(enumerate(row["uncertainty"])))
        years[y].update(
            dict(
                files=1,
                bytes=size,
                azure=int(src != "UMD"),
                umd=int(src == "UMD"),
                both=int(both),
                eventFiles=int(row["eventSource"]),
                burned=row["burned"],
                linked=linked,
                outside=row["burned"] - linked,
                relabeled=row["relabeled"],
                shortened=row["shortened"],
                invalidQA=row["invalidQA"],
            )
        )
        entry = dict(
            **row,
            source=src,
            remote=remote,
            matchedLocationDays=linked,
            mirrorChecked=both,
            primaryFailure=primary.get("unavailable"),
        )
        out.write(json.dumps(entry, separators=(",", ":")) + "\n")
    tiles = seen[2002, 1]
    if (
        len(tiles) != 268
        or any(seen[y, m] != tiles for y in YEARS for m in range(1, 13))
        or refs
        or links
    ):
        raise ValueError("Incomplete grid or missing event source")
    total = Counter()
    for y in YEARS:
        total.update(years[y])
    public = dict(
        edition="MCD64A1.061",
        start=2002,
        end=2025,
        totals=dict(total),
        uncertaintyByDay=[hist[i] for i in range(max(hist) + 1)],
        years=years,
    )
    PUBLIC.mkdir(exist_ok=True, parents=True)
    report = PUBLIC / "index.json"
    report.write_text(json.dumps(public, indent=2) + "\n")
    with ZipFile(RESULT / "world-audit.zip", "w") as z:
        for name, data in [
            ("index.json", report.read_bytes()),
            ("granules.jsonl", out.getvalue().encode()),
        ]:
            z.writestr(ZipInfo(name, (2026, 12, 12, 0, 0, 0)), data, compress_type=ZIP_DEFLATED)
    print(total)


if __name__ == "__main__":
    summarize(matched())
