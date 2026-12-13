"""Prove byte identity of every range read by the web client, including all aliases."""

import gzip
import hashlib
import json
import os
from pathlib import Path

from pipeline.dossier.verify import WEB, verify


def main():
    root = Path(os.getenv("ATLAS_DATA", "data/cache/staged")) / "atlas/v2/dossier"

    def index(file):
        return json.loads(gzip.decompress(file.read_bytes()))

    expected = index(WEB / "shards.json.gz")
    if index(root / "aliases.json.gz") != index(WEB / "aliases.json.gz"):
        raise ValueError("Alias table mismatch")
    count = 0
    for stem in ("records", *map(str, range(2002, 2026))):
        ranges = index(root / f"{stem}.json.gz")
        with (root / f"{stem}.bin").open("rb") as f:
            for key, (start, size, digest) in sorted(
                ranges.items(), key=lambda r: r[1][0]
            ):
                folder = stem if stem == "records" else "world/" + stem
                name = f"{folder}/{key}.json.gz"
                n, length, original_hash = expected.pop(name)
                if start != f.tell() or size != length or digest != original_hash:
                    raise ValueError(f"Invalid directory entry {name}")
                if hashlib.sha256(f.read(size)).hexdigest() != digest:
                    raise ValueError(f"Invalid range {name}")
                count += n
            if f.read(1):
                raise ValueError(f"Unreferenced data in {stem}")
    if expected:
        raise ValueError(f"{len(expected)} shards missing")
    print(f"All published ranges verified for {count} keys", flush=True)
    verify(write=False)


if __name__ == "__main__":
    main()
