"""Build the native-grid edition. Reuse frozen thermal register and join files by digest."""

from zipfile import ZipFile

import numpy as np
import pyarrow as pa
import pyarrow.parquet as pq

from .acquire import OUT, digest
from .audit import coverage
from .codec import checked, date_grid, quality_grid, thermal_days
from .grid import YEARS, registry
from .native import RESULT, path
from .publish import asset, catalogue, encode, load, member
from .validate import INDEX, aggregate, verify

RELEASE = "atlas-chronicle-v2"
URL = f"https://github.com/aleetreny/fireline-atlas/releases/download/{RELEASE}/"


def make_sources():
    refs = load(RESULT / "reference.json")
    if [r["year"] for r in refs] != list(YEARS):
        raise ValueError("Incomplete full-file check")
    records = []
    inventory = load(RESULT / "inventory.json")
    seen = set()
    for y, m, t, remote, size in inventory:
        p = path(y, m, t)
        r = load(p.with_suffix(".json"))
        if remote in seen or r["remote"] != remote or r["size"] != size or digest(p) != r["sha256"]:
            raise ValueError("Changed or duplicate source " + remote)
        seen.add(remote)
        records.append(r)
    if len(records) != 31453:
        raise ValueError("Incomplete edition")
    with ZipFile(RESULT / "native-sources.zip", "w") as z:
        member(z, "prefixes.json", encode(records), True)
        member(z, "reference.json", encode(refs), True)
    return dict(
        **asset(RESULT / "native-sources.zip"),
        granules=len(records),
        bytesRead=sum(r["bytes"] for r in records),
        originalBytes=sum(r["size"] for r in records),
        mirrored=sum("mirror" in r for r in records),
        tiles=len({r[2] for r in inventory}),
    )


def year_table(r):
    y = r["year"]
    meta = load(RESULT / f"{y}.json")
    rows = registry(y)
    n = len(rows)
    counts, dates = date_grid(
        checked((RESULT / f"days/{y}.bin").read_bytes(), meta["days"]["sha256"]), n
    )
    sizes, u, qa = quality_grid(
        checked((RESULT / f"flags/{y}.bin").read_bytes(), meta["flags"]["sha256"]), n
    )
    valid = dates < 254
    if not (
        np.array_equal(sizes, counts)
        and np.array_equal(u != 255, valid)
        and np.array_equal(qa != 255, valid)
        and ((qa[valid] & 3) == 3).all()
        and np.bincount(u[valid]).tolist() == meta["uncertaintyCounts"]
    ):
        raise ValueError(f"Quality mismatch {y}")
    signals = thermal_days(checked((OUT / f"signals/{y}.bin").read_bytes(), r["signals"]["sha256"]), n)
    stats = verify(rows, counts, dates, *signals)
    for k in stats:
        if (
            k in meta
            and stats[k] != meta[k]
            or k.startswith("thermal")
            and k != "thermalOnly"
            and stats[k] != r["coverage"][k]
        ):
            raise ValueError(f"Mismatch {y} {k}")
    table = catalogue(y, rows, counts, dates, *signals)
    offsets = counts.cumsum() - counts
    dated = np.add.reduceat(valid, offsets)
    if not np.array_equal(dated, table["dated_cells"].to_numpy()):
        raise ValueError("Dated count mismatch")
    clean = np.where(valid, u, 0)
    for name, values in [
        ("mean_uncertainty_days", np.add.reduceat(clean, offsets) / np.maximum(dated, 1)),
        ("max_uncertainty_days", np.maximum.reduceat(clean, offsets)),
        ("shortened_cells", np.add.reduceat(valid & (qa & 4 != 0), offsets).astype("u4")),
        ("relabeled_cells", np.add.reduceat(valid & (qa & 8 != 0), offsets).astype("u4")),
    ]:
        table = table.append_column(name, pa.array(values, mask=dated == 0))
    return {
        **r,
        "coverage": stats,
        "days": meta.pop("days"),
        "flags": meta.pop("flags"),
        "native": {k: v for k, v in meta.items() if k not in stats and k != "year"},
    }, table


def main():
    old = load(INDEX.with_name("v1.json"))
    sources = make_sources()
    years = []
    for r in old["years"]:
        item, table = year_table(r)
        if not years:
            writer = pq.ParquetWriter(RESULT / "catalogue.parquet", table.schema, compression="zstd")
        writer.write_table(table, row_group_size=65536)
        years.append(item)
        print(item["year"], item["coverage"]["multipleDates"], flush=True)
    writer.close()
    stats = aggregate([r["coverage"] for r in years])
    if (
        coverage(RESULT) != stats["events"]
        or stats["events"] != 12567011
        or stats["cells"] != 424565217
    ):
        raise ValueError("Incomplete catalogue")
    index = {
        **old,
        "release": RELEASE,
        "download": URL,
        "thermalDownload": old["download"],
        "previousRelease": old["release"],
        "coverage": stats,
        "years": years,
        "catalogue": asset(RESULT / "catalogue.parquet"),
        "mcd64": sources,
    }
    INDEX.write_bytes(encode(index) + b"\n")
    (RESULT / "index.json").write_bytes(INDEX.read_bytes())
    with ZipFile(RESULT / "days.zip", "w") as z:
        for year in YEARS:
            member(z, f"{year}.bin", (RESULT / f"days/{year}.bin").read_bytes())
        member(z, "index.json", INDEX.read_bytes(), True)
    print(stats, sources, asset(RESULT / "days.zip"))


if __name__ == "__main__":
    main()
