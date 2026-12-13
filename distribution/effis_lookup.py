"""Derive an optional, read-only EFFIS ID lookup from two public, pinned indexes."""

import argparse
import gzip
import hashlib
import json
from pathlib import Path

from distribution import edition

ROOT = Path(__file__).resolve().parents[1]
OUT = ROOT / "data/cache/effis-lookup"
GROUPS = 128


def read_index(name, index=None):
    path = f"atlas/{name}/index.json"
    data = (ROOT / "frontend/public" / path).read_bytes()
    if index is not None and hashlib.sha256(data).hexdigest() != index[path][3]:
        raise ValueError(f"Edition mismatch in {path}")
    return json.loads(gzip.decompress(data) if data.startswith(b"\x1f\x8b") else data)


def build(rows, europe, dest, groups=GROUPS):
    # Last sequence wins, like the original JS Map in corpus.worker.
    links = {int(r["effisId"]): r["id"] for r in europe if r.get("effisId")}
    parts = [[] for _ in range(groups)]
    expected = {}
    for row in rows:
        key = row[0]
        if len(row) != 13 or key != str(int(key)) or key in expected or int(key) <= 0:
            raise ValueError(f"Bad or duplicate EFFIS record {key}")
        expected[key] = [row, links.get(int(key))]
        parts[int(key) % groups].append(expected[key])
    dest.mkdir(exist_ok=True, parents=True)
    hashes = []
    seen = set()
    for i, part in enumerate(parts):
        target = dest / f"{i}.json.gz"
        payload = json.dumps(part, ensure_ascii=False, separators=(",", ":"), allow_nan=False).encode()
        target.write_bytes(gzip.compress(payload, compresslevel=9, mtime=0))
        decoded = gzip.decompress(target.read_bytes())
        for row, link in json.loads(decoded):
            key = row[0]
            if int(key) % groups != i or key in seen or expected[key] != [row, link]:
                raise ValueError(f"Invalid EFFIS lookup for {key}")
            seen.add(key)
        hashes.append(hashlib.sha256(decoded).hexdigest())
    if expected.keys() != seen or len(list(dest.iterdir())) != groups:
        raise ValueError("Incomplete lookup or stale files in output")
    return hashes


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--check", action="store_true", help="Recreate offline test blocks and check every row against the client pin")
    args = parser.parse_args()
    base = json.loads((ROOT / "infra/data-base.json").read_bytes())["base"]
    parent = base.rstrip("/").split("/")[-1]
    if args.check:
        pin = json.loads((ROOT / "frontend/src/atlas/effisLookup.json").read_bytes())
        rows = read_index("effis")
        hashes = build(rows, read_index("euro-atlas"), OUT / "test")
        if parent != pin["parent"] or hashes != pin["hashes"]:
            raise ValueError("Lookup differs from the pinned atlas")
        print(len(rows), "EFFIS rows and sequence links verified across", len(hashes), "blocks")
        return
    index = json.loads((edition.CACHE / (parent + ".json")).read_bytes())
    if hashlib.sha256(edition.encode(index)).hexdigest() != parent:
        raise ValueError("Invalid source edition")
    rows = read_index("effis", index)
    europe = read_index("euro-atlas", index)
    directory = OUT / parent
    dest = directory / "atlas/effis-lookup"
    hashes = build(rows, europe, dest)
    # The public pack must never include anything outside the freshly derived data.
    files = {dest / f"{i}.json.gz" for i in range(GROUPS)}
    if {p for p in directory.rglob("*") if p.is_file()} != files:
        raise ValueError("Unexpected lookup files")
    version = edition.pack(directory)
    pin = {"parent": parent, "edition": version, "hashes": hashes}
    (OUT / "effisLookup.json").write_text(json.dumps(pin, indent=2) + "\n")
    print(len(rows), "rows checked, largest response", max(p.stat().st_size for p in files))


if __name__ == "__main__":
    main()
