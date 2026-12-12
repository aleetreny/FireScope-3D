"""Small, row-aligned event summaries from the frozen Chronicle v2 FLC1 and FLQ1 files."""

import argparse
import gzip
import json
from hashlib import file_digest, sha256
from pathlib import Path
from zipfile import ZIP_STORED, ZipFile, ZipInfo

import numpy as np

from .codec import checked, date_grid, quality_grid

ROOT = Path(__file__).resolve().parents[2]
CACHE = ROOT / "data/cache/chronicle"
OUT = CACHE / "event-quality"
INDEX = ROOT / "data/processed/chronicle/index.json"
YEARS = range(2002, 2026)
FORMAT = b"FEQ1"
README = """Fireline Atlas | MCD64A1.061 event date uncertainty | FEQ1
Aligned to the annual GlobFire and Chronicle v2 registers by zero-based row.
Each YYYY.bin is gzip compressed. Check the hashes in SHA256SUMS before reading.
After decompression, read FEQ1 followed by uint32 little-endian row count n.
At 8+i read median x 2, at 8+n+i read nearest-rank p95 and at 8+2*n+i
read maximum (all uint8, days). At 8+3*n+2*i read contextual relabel count
and at 8+5*n+2*i read shortened mapping period count (both uint16 LE).
255 for a day statistic or 65535 for a count means no uniquely dated cell.
Use uniquely dated cells (FLC1 value below 254) as the denominator.
Both QA flags may apply to the same cell. The estimates describe observation
gaps in a satellite product, not calibrated event or forecast intervals.
Sources and reproducible method:
https://doi.org/10.5067/MODIS/MCD64A1.061
https://doi.org/10.1038/s41597-019-0312-2
https://github.com/aleetreny/fireline-atlas/releases/tag/atlas-chronicle-v2
https://github.com/aleetreny/fireline-atlas/blob/main/docs/EVENT_QUALITY.md
"""


def summarize(counts, dates, uncertainty, qa):
    """Exact ranks from a packed (row, uncertainty) integer sort, with nulls last."""
    n = len(counts)
    if (
        not 0 < n <= 2**24
        or np.any(counts <= 0)
        or not (counts.sum() == len(dates) == len(uncertainty) == len(qa))
    ):
        raise ValueError("Invalid event counts")
    valid = dates < 254
    if not (
        np.array_equal(valid, uncertainty != 255)
        and np.array_equal(valid, qa != 255)
        and np.all((qa[valid] & 3) == 3)
        and np.all(uncertainty[valid] <= 60)
    ):
        raise ValueError("Invalid date and QA alignment")
    starts = counts.cumsum(dtype="i8") - counts
    dated = np.add.reduceat(valid, starts)
    missing = dated == 0
    m = np.maximum(dated, 1)
    packed = np.repeat(np.arange(n, dtype="u4") << 8, counts)
    packed |= uncertainty
    packed.sort()
    days = packed.astype("u1")
    lo = days[starts + (m - 1) // 2]
    hi = days[starts + m // 2]
    med2 = np.where(missing, 255, lo + hi)
    p95 = days[starts + (95 * m - 1) // 100]
    maximum = days[starts + m - 1]

    def flag(bit):
        nums = np.add.reduceat(valid & ((qa & bit) != 0), starts)
        if nums.max() >= 65535:
            raise ValueError("FEQ1 QA count overflow")
        return np.where(missing, 65535, nums).astype("<u2")

    return dated, (med2, p95, maximum, flag(8), flag(4))


def encode(columns):
    n = len(columns[0])
    if len(columns) != 5 or any(len(x) != n for x in columns):
        raise ValueError("Unaligned columns")
    raw = FORMAT + n.to_bytes(4, "little") + b"".join(x.tobytes() for x in columns)
    return gzip.compress(raw, compresslevel=6, mtime=0)


def decode(data, n):
    raw = gzip.decompress(data)
    if raw[:8] != FORMAT + n.to_bytes(4, "little") or len(raw) != 8 + 7 * n:
        raise ValueError("Unexpected FEQ1 register")
    day_stats = np.frombuffer(raw, "u1", count=3 * n, offset=8).reshape(3, n)
    flags = np.frombuffer(raw, "<u2", offset=8 + 3 * n).reshape(2, n)
    null = day_stats[0] == 255
    if not (
        np.all((day_stats == 255) == null)
        and np.all((flags == 65535) == null)
        and np.all(day_stats[2, ~null] <= 60)
        and np.all(day_stats[0, ~null] <= day_stats[1, ~null] * 2)
        and np.all(day_stats[1] <= day_stats[2])
    ):
        raise ValueError("Invalid FEQ1 quantiles or nulls")
    return (*day_stats, *flags)


def year_summary(entry, day_file, flag_file):
    y = entry["year"]
    c = entry["coverage"]
    n = c["events"]
    counts, dates = date_grid(checked(day_file, entry["days"]["sha256"]), n)
    sizes, u, qa = quality_grid(checked(flag_file, entry["flags"]["sha256"]), n)
    if not np.array_equal(sizes, counts):
        raise ValueError(f"Run lengths differ in {y}")
    dated, cols = summarize(counts, dates, u, qa)
    data = encode(cols)
    restored = decode(data, n)
    if any(not np.array_equal(a, b) for a, b in zip(cols, restored, strict=True)):
        raise ValueError(f"Roundtrip failed for {y}")
    ok = dated > 0
    med2, p95, maximum, relabeled, shortened = (x[ok] for x in restored)
    stats = dict(
        events=n,
        anyDate=int(ok.sum()),
        datedCells=int(dated.sum()),
        cells=len(dates),
        ambiguousCells=int((dates == 254).sum()),
        missingCells=int((dates == 255).sum()),
    )
    native = entry["native"]
    if not (
        all(c[k] == v for k, v in stats.items())
        and int(relabeled.sum()) == native["relabeled"]
        and int(shortened.sum()) == native["shortened"]
        and np.array_equal(np.bincount(u[u != 255]), native["uncertaintyCounts"])
        and np.array_equal(
            np.maximum.reduceat(np.where(dates < 254, u, 0), counts.cumsum() - counts)[ok], maximum
        )
    ):
        raise ValueError(f"Source totals disagree for {y}")
    stats.update(
        eventsWithoutDate=n - stats["anyDate"],
        relabeledCells=int(relabeled.sum()),
        shortenedCells=int(shortened.sum()),
        eventsRelabeled=int((relabeled > 0).sum()),
        eventsShortened=int((shortened > 0).sum()),
        eventsMedianAtMostOneDay=int((med2 <= 2).sum()),
        eventsP95OverSevenDays=int((p95 > 7).sum()),
        eventsMaximumOverSevenDays=int((maximum > 7).sum()),
    )
    return data, dict(
        year=y,
        bytes=len(data),
        sha256=sha256(data).hexdigest(),
        pointsSHA256=entry["pointsSHA256"],
        daysSHA256=entry["days"]["sha256"],
        flagsSHA256=entry["flags"]["sha256"],
        coverage=stats,
    )


def verify_ranks(counts, u, dated, med2, p95):
    """Prove both quantiles directly against the unsorted cells of every row."""
    off = counts.cumsum() - counts
    valid = dated > 0
    if not (
        np.array_equal(valid, med2 != 255)
        and np.array_equal(valid, p95 != 255)
        and np.array_equal(np.add.reduceat(u != 255, off), dated)
    ):
        raise ValueError("Dated counts or nulls disagree")
    pivot = np.repeat(p95, counts)
    lt = np.add.reduceat(u < pivot, off)
    le = np.add.reduceat(u <= pivot, off)
    if np.any(valid & ((100 * lt >= 95 * dated) | (100 * le < 95 * dated))):
        raise ValueError("Incorrect p95")
    doubled = np.minimum(u, 120) * 2  # a missing value remains strictly above any non-null median
    pivot = np.repeat(med2, counts)
    lt = np.add.reduceat(doubled < pivot, off)
    le = np.add.reduceat(doubled <= pivot, off)
    centered = (2 * lt < dated) & (2 * le > dated)
    between = (2 * lt == dated) & (lt == le)
    if np.any(valid & ~(centered | between)):
        raise ValueError("Incorrect median")
    lo = np.maximum.reduceat(np.where(doubled < pivot, doubled, 0), off)
    hi = np.minimum.reduceat(np.where(doubled > pivot, doubled, 255), off)
    if np.any(valid & between & (lo.astype("i4") + hi != 2 * med2.astype("i4"))):
        raise ValueError("Incorrect midpoint")


def verify_catalogue(source, points_dir, index):
    """Optional independent, full-register check against the released Parquet and point IDs."""
    import pyarrow.parquet as pq

    from .codec import POINT

    path = source / "catalogue.parquet"
    with path.open("rb") as f:
        if file_digest(f, "sha256").hexdigest() != index["catalogue"]["sha256"]:
            raise ValueError("Wrong catalogue")
    names = ["max_uncertainty_days", "relabeled_cells", "shortened_cells"]
    table = pq.read_table(path, columns=["year", "event", "dated_cells", *names])
    start = 0
    with ZipFile(OUT / "event-quality.zip") as bundle:
        report = json.loads(bundle.read("index.json"))
        for r, output in zip(index["years"], report["years"], strict=True):
            y = r["year"]
            n = r["coverage"]["events"]
            tbl = table.slice(start, n)
            start += n
            rows = np.frombuffer(
                checked((points_dir / f"{y}.bin").read_bytes(), r["pointsSHA256"]), dtype=POINT
            )
            if not np.all(tbl["year"].to_numpy() == y) or not np.array_equal(
                rows["id"], tbl["event"].to_numpy()
            ):
                raise ValueError(f"Wrong register order in {y}")
            fields = decode(checked(bundle.read(f"{y}.bin"), output["sha256"]), n)
            for k, x, null in zip(names, fields[2:], [255, 65535, 65535], strict=True):
                a = tbl[k].to_numpy()
                if not np.array_equal(np.where(np.isnan(a), null, a), x):
                    raise ValueError(f"Wrong {k} in {y}")
            counts, u, _ = quality_grid(checked(flag_file(source, y), r["flags"]["sha256"]), n)
            verify_ranks(counts, u, tbl["dated_cells"].to_numpy().astype("i8"), *fields[:2])
    if start != table.num_rows:
        raise ValueError("Trailing rows in catalogue")
    print("All event IDs, ranks, maxima and QA counts verified", start)


def flag_file(source, y):
    path = source / "flags" / f"{y}.bin"
    return (path if path.exists() else source / f"qa-{y}.bin").read_bytes()


def main():
    ap = argparse.ArgumentParser(description=__doc__)
    ap.add_argument(
        "--source",
        type=Path,
        default=CACHE / "native",
        help="Native build directory or downloaded v2 assets",
    )
    ap.add_argument(
        "--verify",
        action="store_true",
        help="Check an existing bundle against catalogue.parquet and raw points",
    )
    ap.add_argument(
        "--points",
        type=Path,
        default=CACHE.parent / "global-atlas/points",
        help="Uncompressed annual point files",
    )
    args = ap.parse_args()
    raw = INDEX.read_bytes()
    index = json.loads(raw)
    if index["release"] != "atlas-chronicle-v2" or [r["year"] for r in index["years"]] != list(YEARS):
        raise ValueError("Expected the 24 years of Chronicle v2")
    if args.verify:
        return verify_catalogue(args.source, args.points, index)
    OUT.mkdir(parents=True, exist_ok=True)
    years = []
    files = []
    with ZipFile(args.source / "days.zip") as z:
        if z.read("index.json") != raw:
            raise ValueError("Wrong daily release")
        for r in index["years"]:
            y = r["year"]
            name = f"{y}.bin"
            data, meta = year_summary(r, z.read(name), flag_file(args.source, y))
            years.append(meta)
            files.append(name)
            (OUT / name).write_bytes(data)
            print(y, len(data), meta["coverage"]["events"], flush=True)
    summary = {k: sum(r["coverage"][k] for r in years) for k in years[0]["coverage"]}
    if any(summary[k] != v for k, v in index["coverage"].items() if k in summary):
        raise ValueError("Coverage mismatch")
    obj = dict(
        format=FORMAT.decode(),
        sourceRelease=index["release"],
        sourceIndexSHA256=sha256(raw).hexdigest(),
        coverage=summary,
        years=years,
    )
    (OUT / "index.json").write_text(json.dumps(obj, sort_keys=True, separators=(",", ":")) + "\n")
    (OUT / "README.txt").write_text(README)
    files.extend(["index.json", "README.txt"])
    manifest = "".join(f"{sha256((OUT / f).read_bytes()).hexdigest()}  {f}\n" for f in files)
    (OUT / "SHA256SUMS").write_text(manifest)
    archive = OUT / "event-quality.zip"
    with ZipFile(archive, "w") as z:
        for name in files + ["SHA256SUMS"]:
            item = ZipInfo(name)
            item.external_attr = 0o100644 << 16
            z.writestr(item, (OUT / name).read_bytes(), compress_type=ZIP_STORED)
    if archive.stat().st_size >= 21_000_000:
        raise ValueError("Archive exceeds the Pages allowance")
    print(summary)
    print(archive, archive.stat().st_size, sha256(archive.read_bytes()).hexdigest())


if __name__ == "__main__":
    main()
