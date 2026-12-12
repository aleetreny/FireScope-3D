"""Offline coverage audit of public evidence, per register and per measurement."""

from collections import Counter, defaultdict
from pathlib import Path

import orjson as js
import pyarrow.parquet as pq

from pipeline.dossier.resolve import GIS, SOURCES

from .fetch import ROOT
from .records import read


def public(data: bytes, path: Path):
    # Protect reports as well as data files. Include ephemeral Azure and AWS URLs.
    if any(
        mark in data
        for mark in (
            b"/Users/",
            b"Bearer ",
            b"X-Amz-Signature=",
            b"sig=",
            b"EARTHDATA_TOKEN",
            b"EWDS_API_KEY",
            b"CDSAPI_KEY",
        )
    ):
        raise ValueError(f"private material in {path}")


def audit():
    by_source = defaultdict(Counter)
    index = {}
    unlocated = set()
    excluded = set()
    for batch in pq.ParquetFile(GIS / "index.parquet").iter_batches(10000):
        for r in batch.to_pylist():
            k = r["id"]
            if k in index:
                raise ValueError("duplicate key")
            if bool(r["geometry"]) != (r["lon"] is not None and r["lat"] is not None):
                raise ValueError(f"point mismatch {k}")
            if not r["geometry"]:
                unlocated.add(k)
                if r["worldpop"] is not None or r["ghsl"] is not None:
                    raise ValueError("exposure for missing location")
            source = r["source"]
            index[k] = source, r["start"]
            counts = by_source[source]
            counts["records"] += 1
            for field in ("geometry", "start", "end", "ha", "ghsl", "worldpop"):
                counts[field] += int(r[field] is not None)
    for layer in SOURCES:
        path = GIS / (layer + ".parquet")
        for b in pq.ParquetFile(path).iter_batches(
            5000, columns=["id", "lon", "lat", "geometry", "properties", "source"]
        ):
            for row in b.to_pylist():
                k = row["id"]
                extra = row["properties"]
                public(extra.encode(), path)
                if k not in index:
                    raise ValueError(k)
                if "locationExcluded" in extra or k.startswith("feds-RussiaEast|"):
                    if k not in unlocated or any(row[f] is not None for f in ("lon", "lat", "geometry")):
                        raise ValueError(f"quarantine failure {k}")
                    excluded.add(k)
                    by_source[row["source"]]["locationExcluded"] += 1
    for row in pq.read_table(GIS / "links.parquet", columns=["a", "b"]).to_pylist():
        if row["a"] in excluded or row["b"] in excluded:
            raise ValueError("link to excluded location")
    for path in (ROOT / "context").rglob("*.json"):
        public(path.read_bytes(), path)
    jobs = Counter()
    missing = []
    for file, folder in (
        ("earth-jobs", "earth"),
        ("tiles", "earth"),
        ("weather-jobs", "earth"),
        ("soil-jobs", "soil"),
    ):
        for j in read(ROOT / f"{file}.json"):
            path = ROOT / "context" / folder / (j["item"] + ".json")
            if not path.is_file():
                missing.append(j["item"])
                continue
            jobs[file] += 1
            if file == "weather-jobs":
                for k, t, x, y in j["locations"]:
                    src, start = index[k]
                    if start[:10] != t:
                        raise ValueError("FWI time mismatch")
                    by_source[src]["fwiRequested"] += 1
            if file == "soil-jobs":
                for point in j["points"]:
                    by_source[index[point["id"]][0]]["soilRequested"] += 1
    if missing:
        raise ValueError(f"Incomplete Earth batches: {len(missing)}")
    ids = defaultdict(set)
    for batch in pq.ParquetFile(GIS / "earth.parquet").iter_batches(10000):
        for r in batch.to_pylist():
            k = r["id"]
            src, t = index[k]
            if k in unlocated:
                raise ValueError("context on unlocated ID")
            fact = r["key"]
            if fact in ("sm_rootzone", "sm_surface", "fwiStart") and r["time"][:10] != t[:10]:
                raise ValueError("wrong observation date")
            if k in ids[fact] and not fact.startswith("viirs"):
                raise ValueError(f"duplicate {k} {fact}")
            if k not in ids[fact]:
                by_source[src][fact] += 1
                ids[fact].add(k)
    for name in ("era", "stac", "osm", "recovery", "rtc"):
        for path in (ROOT / "context" / name).glob("*.json"):
            k = path.stem
            by_source[index[k][0]][name] += 1
    if (ids["wcValid"] | ids["wcTileMissing"]) != {k for k in index if index[k][0] == "cems"} | {
        p.stem for p in (ROOT / "context/stac").glob("*.json")
    }:
        raise ValueError("missing WorldCover windows")
    geos = [read(p) for p in (ROOT / "context/goes").glob("*.json")]
    stats = {
        "jobs": jobs,
        "sourceCoverage": dict(by_source),
        "measurementCoverage": {k: len(v) for k, v in ids.items()},
        "abiScans": sum(len(r["scans"]) for r in geos),
        "abiPixels": sum(len(s["pixels"]) for r in geos for s in r["scans"]),
    }
    path = ROOT / "web/coverage.json"
    path.write_bytes(js.dumps(stats, option=js.OPT_SORT_KEYS | js.OPT_INDENT_2))
    print(stats["jobs"], stats["measurementCoverage"])


if __name__ == "__main__":
    audit()
