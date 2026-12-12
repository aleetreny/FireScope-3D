"""Static, independently addressable gzip JSON shards. No database needed by clients."""

import argparse
import gzip
import hashlib
from collections import Counter, defaultdict
from concurrent.futures import ProcessPoolExecutor
from pathlib import Path

import orjson as js
import pyarrow.parquet as pq

from pipeline.contracts_v2 import ATLAS_VERSION, SECTIONS
from pipeline.sources_v2.fetch import ROOT
from pipeline.sources_v2.records import read

from . import shard
from .model import regional, world
from .resolve import GIS, SOURCES

WEB = ROOT / "web"


def graph(year=None):
    index = defaultdict(list)
    for edge in pq.read_table(GIS / "links.parquet").to_pylist():
        for k, s, other, os in [("a", "sourceA", "b", "sourceB"), ("b", "sourceB", "a", "sourceA")]:
            if (edge[s] == "globfire") != (year is not None):
                continue
            key = edge[k]
            if year is not None:
                if not key.startswith(str(year) + "/"):
                    continue
                key = key.split("/")[1]
            link = {
                "id": edge[other],
                "source": edge[os],
                "relation": edge["relation"],
                "basis": edge["basis"],
            }
            if edge["iou"] is not None:
                link["iou"] = edge["iou"]
            index[key].append(link)
    for links in index.values():
        links.sort(key=lambda e: (e["relation"] != "same_id", -e.get("iou", 0), e["id"]))
    return index


def save(path, rows):
    path.parent.mkdir(parents=True, exist_ok=True)
    payload = b"{" + b",".join(js.dumps(key) + b":" + data for key, data in rows.items()) + b"}"
    b = gzip.compress(payload, compresslevel=4, mtime=0)
    temp = path.with_suffix(".part")
    temp.write_bytes(b)
    temp.replace(path)
    return [len(rows), len(b), hashlib.sha256(b).hexdigest()]


def export_year(y):
    graph_y = graph(y)
    manifest = {}
    rows = {}
    name = None
    n = 0
    pf = pq.ParquetFile(GIS / f"globfire-{y}.parquet")
    for batch in pf.iter_batches(10000, columns=[k for k in pf.schema_arrow.names if k != "geometry"]):
        for r in batch.to_pylist():
            key = str(r["id"])
            file = shard(key, y)
            if name != file and name:
                manifest[name] = save(WEB / name, rows)
                rows = {}
            name = file
            data = world(r, graph_y.get(key, []))
            rows[key] = js.dumps(data)
            n += 1
    manifest[name] = save(WEB / name, rows)
    if sum(m[0] for m in manifest.values()) != n:
        raise ValueError(f"duplicate id {y}")
    (ROOT / f"world/{y}.json").write_bytes(js.dumps(manifest))
    return y, n, sum(m[1] for m in manifest.values())


def export_local(root):
    from pipeline.sources_v2.measurements import attach, lookup

    from .research import enrich

    measurements = lookup()
    links = graph()
    aliases = read(ROOT / "aliases.json")
    alias_by_id = {v: k for k, v in aliases.items()}
    found = set()
    counts = Counter()
    # Append compressed fragments per source, then consolidate without retaining the full catalogue in memory.
    stage = ROOT / "stage"
    stage.mkdir(parents=True, exist_ok=True)
    files = set()
    for src in SOURCES:
        batches = defaultdict(dict)
        pf = pq.ParquetFile(GIS / f"{src}.parquet")
        exposure = pq.read_table(GIS / f"exposure-{src}.parquet").to_pydict()
        pos = 0
        for batch in pf.iter_batches(5000, columns=[k for k in pf.schema_arrow.names if k != "geometry"]):
            for r in batch.to_pylist():
                key = r["id"]
                if key != exposure["id"][pos]:
                    raise ValueError("population join")
                r.update(
                    ghsl=exposure["ghsl"][pos],
                    worldpop=exposure["worldpop"][pos],
                    properties=js.loads(r["properties"]),
                )
                pos += 1
                b = regional(r, links.get(key, []))
                if src == "atlas" or r["properties"].get("has_local_scene"):
                    enrich(b, root, r)
                attach(b, measurements.get(key, ()))
                data = b.finish()
                counts[r["source"]] += 1
                batches[shard(key)][key] = js.dumps(data)
                if key in alias_by_id:
                    alias = alias_by_id[key]
                    found.add(alias)
                    data["id"] = alias
                    data["links"] = [
                        {
                            "id": key,
                            "source": "effis",
                            "relation": "same_id",
                            "basis": "Spanish catalogue alias",
                        }
                    ] + data["links"]
                    batches[shard(alias)][alias] = js.dumps(data)
            if sum(map(len, batches.values())) >= 25000 or pos == pf.metadata.num_rows:
                for file, items in batches.items():
                    part = stage / Path(file).name
                    with part.open("ab" if file in files else "wb") as out:
                        out.write(
                            gzip.compress(b"\n".join(items.values()) + b"\n", compresslevel=1, mtime=0)
                        )
                    files.add(file)
                batches.clear()
        print(src, pos, flush=True)
    if found != set(aliases):
        raise ValueError(f"missing {len(aliases) - len(found)} aliases")
    manifest = {}
    for file in sorted(files):
        part = stage / Path(file).name
        lines = gzip.decompress(part.read_bytes()).splitlines()
        rows = {js.loads(line)["id"]: line for line in lines}
        if len(rows) != len(lines):
            raise ValueError("duplicate ids")
        manifest[file] = save(WEB / file, rows)
        part.unlink()
    (ROOT / "records.json").write_bytes(js.dumps(manifest))
    (ROOT / "counts.json").write_bytes(js.dumps(counts))


def index():
    manifest = read(ROOT / "records.json")
    for y in range(2002, 2026):
        manifest.update(read(ROOT / f"world/{y}.json"))
    (WEB / "shards.json.gz").write_bytes(gzip.compress(js.dumps(manifest), mtime=0))
    counts = read(ROOT / "counts.json")
    counts["globfire"] = sum(m[0] for k, m in manifest.items() if k.startswith("world/"))
    aliases = read(ROOT / "aliases.json")
    (WEB / "aliases.json.gz").write_bytes(gzip.compress(js.dumps(aliases), mtime=0))
    doc = {
        "schema": ATLAS_VERSION,
        "sections": SECTIONS,
        "recordsBySource": counts,
        "aliases": len(aliases),
        "world": "world/{year}/{floor(Number(id)/256)}.json.gz",
        "other": "records/{first three lowercase hex digits of SHA-256(UTF-8(id))}.json.gz",
        "shards": "shards.json.gz",
        "fields": ["rows", "bytes", "sha256"],
        "bytes": sum(v[1] for v in manifest.values()),
    }
    (WEB / "index.json").write_bytes(js.dumps(doc, option=js.OPT_INDENT_2))


if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    parser.add_argument("root", type=Path)
    parser.add_argument("mode", choices=["world", "local", "index", "all"])
    parser.add_argument("--workers", type=int, default=5)
    parser.add_argument("--resume", action="store_true")
    args = parser.parse_args()
    if args.mode in ("world", "all"):
        with ProcessPoolExecutor(max_workers=args.workers) as pool:
            for result in pool.map(
                export_year,
                [
                    y
                    for y in reversed(range(2002, 2026))
                    if not args.resume or not (ROOT / f"world/{y}.json").exists()
                ],
            ):
                print(result, flush=True)
    if args.mode in ("local", "all"):
        export_local(args.root)
    if args.mode in ("index", "all"):
        index()
