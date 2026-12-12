"""Concatenate verified gzip members by year. Load a case with one directory and one HTTP range."""

from __future__ import annotations

import argparse
import gzip
import hashlib
import json
import re
import shutil
from collections import defaultdict
from pathlib import Path


def pack(source: Path, target: Path):
    groups = defaultdict(dict)
    with gzip.open(source / "shards.json.gz") as f:
        shards = json.load(f)
    expected = json.loads((source / "index.json").read_bytes())
    for name, spec in shards.items():
        match = re.fullmatch(r"(records|world/20[0-9]{2})/([0-9a-f]+)\.json\.gz", name)
        if not match:
            raise ValueError(name)
        collection, key = match.groups()
        groups[collection.split("/")[-1]][key] = (source / name, spec)
    records = 0
    target.mkdir(parents=True, exist_ok=True)
    for group, entries in sorted(groups.items()):
        offsets = {}
        path = target / (group + ".bin")
        with path.with_suffix(".partial").open("wb") as stream:
            for key, (file, (n, size, digest)) in sorted(entries.items()):
                data = file.read_bytes()
                if (
                    len(data) != size
                    or hashlib.sha256(data).hexdigest() != digest
                    or data[:2] != b"\x1f\x8b"
                ):
                    raise ValueError(f"Unverified source: {file.name}")
                offsets[key] = (stream.tell(), size, digest)
                stream.write(data)
                records += n
            if stream.tell() >= 480 * 1024**2:
                raise ValueError(f"Split large package {group}")
        path.with_suffix(".partial").replace(path)
        raw = json.dumps(offsets, separators=(",", ":"), sort_keys=True).encode()
        (target / (group + ".json.gz")).write_bytes(gzip.compress(raw, mtime=0))
    if records != sum(expected["recordsBySource"].values()) + expected["aliases"]:
        raise ValueError(f"Missing dossiers, got {records}")
    shutil.copyfile(source / "index.json", target / "source-index.json")
    for output in ("coverage.json", "sources.json", "qa.json", "aliases.json.gz"):
        shutil.copyfile(source / output, target / output)
    print(
        f"Verified {len(shards)} members, {records} entries (including aliases), {len(groups)} groups"
    )


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("source", type=Path)
    parser.add_argument("target", type=Path)
    args = parser.parse_args()
    pack(args.source, args.target)
