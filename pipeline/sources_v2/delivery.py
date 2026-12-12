"""Small GIS lookup, content receipts, source catalogue and worked dossier examples."""

import argparse
import gzip
import json
from collections import Counter
from pathlib import Path

import orjson as js
import pyarrow as pa
import pyarrow.parquet as pq
import shapely as sh

from pipeline.dossier import extract
from pipeline.dossier.export import WEB
from pipeline.dossier.resolve import GIS, SOURCES
from pipeline.dossier.world import inputs

from .catalog import REFS
from .fetch import FILES, RAW, ROOT, SERVICES, fingerprint
from .records import META, read


def lookup():
    rows = []
    for src in SOURCES:
        registers = pq.read_table(
            GIS / f"{src}.parquet",
            columns=["id", "source", "name", "cc", "year", "start", "end", "lon", "lat", "ha"],
        )
        context = pq.read_table(GIS / f"exposure-{src}.parquet")
        if not registers["id"].equals(context["id"]):
            raise ValueError(f"{src} id order")
        pts = sh.points(registers["lon"].to_numpy(), registers["lat"].to_numpy(), handle_nan="skip")
        wkb = sh.to_wkb(pts)
        wkb[sh.is_empty(pts)] = None
        for k in ("ghsl", "worldpop"):
            registers = registers.append_column(k, context[k])
        rows.append(registers.append_column("geometry", pa.array(wkb, type=pa.binary())))
    all_rows = pa.concat_tables(rows).replace_schema_metadata(META)
    pq.write_table(all_rows, GIS / "index.parquet", compression="zstd", row_group_size=50000)


def receipts(root):
    w = root / "frontend/public/atlas"
    receipts = {}

    def note(p):
        if p.is_relative_to(ROOT):
            key = p.relative_to(ROOT).as_posix()
        else:
            key = "atlas-input/" + p.relative_to(root).as_posix()
        receipts[key] = fingerprint(p)
        if key.startswith("atlas-input/"):
            # Files in release bundles may have 1980 ZIP timestamps, not acquisition times.
            receipts[key].pop("acquiredAt")

    for name in ("index.json", "shards.json.gz", "aliases.json.gz", "qa.json", "coverage.json"):
        note(WEB / name)
    for name in FILES:
        note(RAW / name)
    for src in [
        *SERVICES,
        "worldpop",
        "stac",
        "era",
        "SPL3SMP_E",
        "GEDI02_A",
        "VNP64A1",
        "SPL4SMGP",
        "viirs-months",
        "recovery",
        "rtc",
    ]:
        for p in sorted((RAW / src).rglob("*")):
            if p.is_file() and p.suffix in (".json", ".tif", ".npz"):
                note(p)
    for path in sorted(RAW.glob("*.pbf")):
        note(path)
    for path in sorted((ROOT / "context").rglob("*")):
        if path.is_file():
            note(path)
    for path in sorted(GIS.glob("*.parquet")):
        note(path)
    for year in range(2002, 2026):
        for p in inputs(w, year):
            note(p)
        note(root / f"data/raw/global-atlas/globfire_{year}.gpkg.gz")
    for entry in (
        "data/cache/effis-export/effis-perimeters.parquet",
        "data/cache/portugal-official/*.parquet",
        "data/cache/us-reports/us-reports.zip",
        "data/processed/portugal-links/*.csv",
        "data/processed/us-reports/gofer.csv",
        "data/cache/larouco/*.json",
        "data/processed/larouco/incident.json",
        "data/processed/larouco/weather.json",
        "data/processed/drone_replay_01/incident.json",
        "data/raw/chronicle/firms/*_2025_all_countries.zip",
    ):
        for p in sorted(root.glob(entry)):
            note(p)
    for group in (
        "geography/countries.json",
        "effis-scenes/*/index.json",
        "euro-atlas/**/*.json",
        "spain-atlas/index.json",
        "spain-atlas/cases/es-bombers-*.json",
        "context/*.json",
        "lab/*/analysis.json",
        "lab/*/spectral.json",
        "lab/cems/*",
        "lab/gofer/**/*.json",
        "lab/gofer/*/thermal.json.gz",
        "lab/gofer/*/changes.bin",
    ):
        for p in sorted(w.glob(group)):
            note(p)
    return receipts


def deliver(root):
    lookup()
    files = receipts(root)
    doc = {
        "sources": REFS,
        "download": FILES,
        "services": SERVICES,
        "files": files,
        "timestampPolicy": "acquiredAt is local file completion for this run. Original source clocks are independent.",
    }
    (ROOT / "provenance.json.gz").write_bytes(
        gzip.compress(js.dumps(doc, option=js.OPT_SORT_KEYS), mtime=0)
    )
    (WEB / "sources.json").write_bytes(js.dumps(REFS, option=js.OPT_INDENT_2))
    folder = ROOT / "examples"
    folder.mkdir(exist_ok=True)
    for key, year in [
        ("ourense", None),
        ("pt-081", None),
        ("effis-281119", None),
        ("21391187", 2025),
        ("gofer-2020-august-complex", None),
        ("pt-icnf-ardida_2022-63850", None),
    ]:
        d = extract(key, year, WEB, True)
        name = f"{year}-{key}" if year else key
        (folder / (name + ".json")).write_text(json.dumps(d, ensure_ascii=False, indent=2) + "\n")
    counts = Counter()
    for path in sorted((ROOT / "context/stac").glob("*.json")):
        item = read(path)
        counts.update({f["collection"] for f in item["items"]})
        counts["truncated"] += item["truncated"]
    print(len(files), "receipts", counts)


if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    parser.add_argument("root", type=Path)
    deliver(parser.parse_args().root)
