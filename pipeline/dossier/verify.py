"""Read back every public shard and reconcile the GIS denominators and link endpoints."""

import gzip
import hashlib
import math
from collections import Counter
from concurrent.futures import ProcessPoolExecutor

import orjson as js
import pyarrow.parquet as pq

from pipeline.contracts_v2 import ATLAS_VERSION, SECTIONS
from pipeline.sources_v2.qa import public
from pipeline.sources_v2.records import read

from . import extract, shard
from .export import WEB
from .resolve import GIS, SOURCES


def validate(obj):
    if obj["schema"] != ATLAS_VERSION or tuple(obj["sections"]) != SECTIONS:
        raise ValueError("incompatible sections")
    refs = {s["id"] for s in obj["sources"] if s["url"].startswith("https://") and s["title"]}
    if len(refs) != len(obj["sources"]):
        raise ValueError("bad attribution")
    for section in obj["sections"].values():
        if section["status"] not in ("available", "partial", "unavailable", "not_applicable"):
            raise ValueError("availability")
        if not section["facts"] and not section.get("reason"):
            raise ValueError("absence with no reason")
        for fact in section["facts"]:
            v = fact["value"]
            if not isinstance(v, (float, int, str, bool)) or (
                isinstance(v, float) and not math.isfinite(v)
            ):
                raise ValueError("invalid fact")
            if fact["source"] not in refs or fact["kind"] not in (
                "reported",
                "derived",
                "estimated",
                "simulated",
            ):
                raise ValueError("unattributed fact")
    for link in obj["links"]:
        if (
            link["source"] not in refs
            or not link["basis"]
            or link["relation"] not in ("candidate", "same_id", "part", "conflict")
            or not 0 <= link.get("iou", 0) <= 1
        ):
            raise ValueError("invalid link")


def verify_pack(pack):
    counts = Counter()
    edges = set()
    for name, (n, size, sha) in pack:
        data = (WEB / name).read_bytes()
        if len(data) != size or hashlib.sha256(data).hexdigest() != sha:
            raise ValueError(name)
        unpacked = gzip.decompress(data)
        if name.startswith("records/"):
            public(unpacked, WEB / name)
        docs = js.loads(unpacked)
        if len(docs) != n:
            raise ValueError(name)
        world = name.startswith("world/")
        year = int(name.split("/")[1]) if world else None
        for key, doc in docs.items():
            if key != doc["id"] or shard(key, year) != name:
                raise ValueError(key)
            validate(doc)
            counts["globfire" if world else "local"] += 1
            if not world:
                counts.update(k for k, v in doc["sections"].items() if v["facts"])
            if doc["links"]:
                counts["linkedRows"] += 1
                if not key.startswith("es-effis-"):
                    endpoint = f"{year}/{key}" if world else key
                    for link in doc["links"]:
                        edge = (endpoint, link["id"], link["relation"], link["basis"], link.get("iou"))
                        if edge in edges:
                            raise ValueError("duplicate edge")
                        edges.add(edge)
            if key.startswith("feds-RussiaEast|") and any(
                doc["sections"][s]["facts"] for s in ("exposure", "weather")
            ):
                raise ValueError("context for quarantined geometry")
    return counts, edges


def verify(*, write=True):
    items = list(read(WEB / "shards.json.gz").items())
    total = Counter()
    observed = set()
    with ProcessPoolExecutor(max_workers=6) as pool:
        for i, (counts, edges) in enumerate(
            pool.map(verify_pack, [items[j : j + 100] for j in range(0, len(items), 100)])
        ):
            total.update(counts)
            observed.update(edges)
            if i % 50 == 0:
                print(i * 100, total["globfire"], total["local"], flush=True)
    all_ids = set()
    for src in SOURCES:
        ids = pq.read_table(GIS / f"{src}.parquet", columns=["id"])["id"].to_pylist()
        if len(set(ids)) != len(ids) or all_ids.intersection(ids):
            raise ValueError("duplicate register ID")
        all_ids.update(ids)
    aliases = read(WEB / "aliases.json.gz")
    if len(all_ids) + len(aliases) != total["local"] or set(aliases.values()) - all_ids:
        raise ValueError("local coverage")
    links = pq.read_table(GIS / "links.parquet").to_pylist()
    expected = {
        (r[a], r[b], r["relation"], r["basis"], r["iou"])
        for r in links
        for a, b in (("a", "b"), ("b", "a"))
    }
    if observed != expected or len(expected) != 2 * len(links):
        raise ValueError("web and GIS graph differ")
    required = {r[k] for r in links for k in ("a", "b")} - all_ids
    from pyarrow import compute as pc

    for year in range(2002, 2026):
        t = pq.read_table(
            GIS / f"globfire-{year}.parquet",
            columns=["id", "cells", "dates", "detections", "conflicts", "unknown", "ghsl", "worldpop"],
        )
        total["worldGIS"] += len(t)
        for k in ("cells", "detections", "conflicts", "unknown"):
            total[k] += pc.sum(t[k]).as_py()
        for k in ("ghsl", "worldpop"):
            total[k] += len(t) - t[k].null_count
        ids = set(t["id"].to_pylist())
        required = {v for v in required if not v.startswith(f"{year}/") or int(v.split("/")[1]) not in ids}
    if required or total["worldGIS"] != total["globfire"]:
        raise ValueError("unresolved endpoints")
    for k, v in [
        ("globfire", 12567011),
        ("cells", 424565217),
        ("detections", 143384347),
        ("conflicts", 109339),
        ("unknown", 0),
    ]:
        if total[k] != v:
            raise ValueError(f"{k} mismatch")
    for key in ("pt-081", "ourense", "effis-281119", "21391187"):
        doc = extract(key, 2025 if key.isnumeric() else None, WEB, True)
        if not doc["sections"]["thermal"]["facts"]:
            raise ValueError("missing reference evidence")
    result = {"counts": total, "shards": len(items), "links": Counter(r["relation"] for r in links)}
    if write:
        (WEB / "qa.json").write_bytes(js.dumps(result, option=js.OPT_INDENT_2))
    elif result != read(WEB / "qa.json"):
        raise ValueError("QA report does not match the source dossiers")
    print(result)


if __name__ == "__main__":
    verify()
