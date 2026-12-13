"""Reconcile VNP64A1 day-of-year histograms against each dossier's own calendar dates.

Run python -m pipeline.sources_v2.burn_window from the repository root.
Only the terrain-independent monthly summary is shipped with the dossier UI.
"""

import calendar
import hashlib
import json
from collections import Counter, defaultdict
from datetime import date, timedelta
from pathlib import Path


def partition(month, start, end, parts):
    """Return all centres, valid centres, before, within, after. Never pool months."""
    if not start <= end or not start.isoformat()[:7] <= month <= end.isoformat()[:7]:
        raise ValueError("VIIRS acquisition outside record months")
    centres = valid = 0
    split = [0, 0, 0]
    year = int(month[:4])
    for part in parts:
        qa = {int(k): n for k, n in part["qa"].items()}
        accepted = sum(n for k, n in qa.items() if k & 3 == 3)
        if (
            any(type(n) is not int or n < 0 for n in qa.values())
            or sum(qa.values()) != part["centres"]
            or accepted != part.get("landValid", part["centres"])
        ):
            raise ValueError("VIIRS QA denominator mismatch")
        hist = part["days"] if "days" in part else part["dates"]
        if sum(hist.values()) > accepted or (
            "days" not in part and accepted != part["centres"]
        ):
            raise ValueError("Unscreened VIIRS histogram")
        centres += part["centres"]
        valid += accepted
        for doy, n in hist.items():
            if (
                not 1 <= int(doy) <= 365 + calendar.isleap(year)
                or type(n) is not int
                or n <= 0
            ):
                raise ValueError("Bad VIIRS burn day or count")
            observed = date(year, 1, 1) + timedelta(days=int(doy) - 1)
            if observed.isoformat()[:7] != month:
                raise ValueError("Unexpected out-of-month product date")
            split[0 if observed < start else 2 if observed > end else 1] += n
    return [centres, valid, *split]


def build(root):
    import pyarrow.parquet as pq

    samples = defaultdict(dict)
    for path in sorted((root / "context/earth").glob("*.json")):
        if path.name.startswith("fwi-"):
            continue
        r = json.loads(path.read_bytes())
        if r["product"] != "VNP64A1":
            continue
        for identifier, part in r.get("summaries", {r["id"]: r}).items():
            grouped = samples[identifier, r["time"][:7]]
            if r["item"] in grouped:
                raise ValueError("Repeated granule")
            grouped[r["item"]] = part

    # Match the immutable monthly figures before emitting a single new value.
    published = Counter()
    for f in pq.read_table(
        root / "gis/earth.parquet", filters=[("source", "=", "VNP64A1")]
    ).to_pylist():
        published[f["id"], f["uncertainty"][:7], f["key"], f["value"]] += 1
    checked = Counter()
    ids = {key for key, _ in samples}
    dates = {}
    for batch in pq.ParquetFile(root / "gis/index.parquet").iter_batches(
        columns=["id", "start", "end"]
    ):
        for key, start, end in zip(*[column.to_pylist() for column in batch.columns]):
            if key in ids:
                if key in dates:
                    raise ValueError("Ambiguous record")
                dates[key] = (
                    date.fromisoformat(start[:10]),
                    date.fromisoformat(end[:10]),
                )
    result = {}
    for (key, month), parts in sorted(samples.items()):
        start, end = dates[key]
        counts = partition(month, start, end, parts.values())
        checked[key, month, "viirsCentres", counts[0]] += 1
        if counts[1]:
            checked[key, month, "viirsBurnCells", sum(counts[2:])] += 1
        result.setdefault(key, [str(start), str(end), []])[2].append([month, *counts])
    if not result or checked != published:
        raise ValueError("Missing or unmatched VIIRS observations")
    return result


if __name__ == "__main__":
    records = build(Path("data/cache/v2"))
    target = Path("frontend/src/modules/dossier/burn-window.json")
    payload = (json.dumps(records, separators=(",", ":")) + "\n").encode()
    target.write_bytes(payload)
    print(
        target,
        len(records),
        "records",
        len(payload),
        "bytes",
        hashlib.sha256(payload).hexdigest(),
    )
